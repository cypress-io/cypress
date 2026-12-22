import os from 'os'
import _ from 'lodash'
import chalk from 'chalk'
import type { SpecWithRelativeRoot } from '@packages/types'
import type { RunResult } from '../../results'
import type { SpecRunHooks } from '../types'
import { SpecQueue } from '../spec-queue'
import type { CoordinatorStdout } from '../output'
import { processStdout } from '../output'
import type { CloudWorkerDetails, LaunchSettings, RecordSettings, WorkerProcess } from '../worker-launch'
import { spawnWorker } from '../worker-launch'
import { createCoordinatorOutput } from './output'
import { createMessageHandlers } from './dispatch'
import { createSharedDevServerCompile } from './shared-dev-server'
import type { SharedDevServer } from './shared-dev-server'
import { spawnWorkerPool } from './worker-pool'
import { localWorkerHooks } from './local-hooks'
import type { LocalWorkerHooks } from './local-hooks'

export interface Coordinator {
  /**
   * `beforeSpecRun`/`afterSpecRun` for worker 0, the coordinator itself. Specs come from the
   * local queue, or from the given hooks when recording, where Cypress Cloud hands them out.
   */
  hooks: (cloud?: SpecRunHooks) => LocalWorkerHooks
  /** Resolves once the shared component testing dev server has every spec in the run, so a spec loaded afterwards waits for the build that includes it. */
  compileDevServerSpecs: () => void | Promise<void>
  /** Lets spawned workers start running specs, which they hold off on until `before:run` has finished. */
  startRun: () => void
  /** The coordinator's own details for Cloud, set when recording. */
  cloudWorker?: CloudWorkerDetails
}

export interface CoordinatorOptions {
  specs: SpecWithRelativeRoot[]
  workers: number
  /** Set when recording: every worker gets its specs from Cloud, which decides how to group them from the host id. */
  record?: RecordSettings
  /** Bundles a spec or the support file for a worker and resolves with the output path. */
  bundle: (filePath: string) => PromiseLike<string>
  /** The coordinator's component testing dev server, which every worker uses instead of starting its own. */
  devServer?: SharedDevServer
  /** Starts workers as plain Node, which drops Electron's own processes, when the test browser isn't Electron. */
  runAsNode?: boolean
}

/** What the coordinator needs from the process it runs in. */
export interface CoordinatorDeps {
  launchWorker: (index: number, settings: LaunchSettings) => WorkerProcess
  stdout: CoordinatorStdout
  /** Runs `listener` when this process exits, and returns a function that stops that. */
  onProcessExit: (listener: () => void) => () => void
}

export const defaultCoordinatorDeps = (): CoordinatorDeps => {
  return {
    launchWorker: spawnWorker,
    stdout: processStdout(),
    onProcessExit: (listener) => {
      process.once('exit', listener)

      return () => process.removeListener('exit', listener)
    },
  }
}

const createRunGate = () => {
  let open!: () => void
  const opened = new Promise<void>((resolve) => open = resolve)

  return { open, opened }
}

export function startCoordinator (options: CoordinatorOptions, deps: CoordinatorDeps = defaultCoordinatorDeps()): Coordinator {
  const { specs, workers, record, bundle, devServer, runAsNode = false } = options
  const workerCount = Math.min(workers, specs.length)
  const cloudWorkers = record ? { count: workerCount, hostId: record.hostId } : undefined

  const queue = new SpecQueue(specs)
  const runGate = createRunGate()
  const compileDevServerSpecs = createSharedDevServerCompile(specs, devServer)
  const output = createCoordinatorOutput(deps.stdout)
  const handlers = createMessageHandlers({ queue, runStarted: runGate.opened, bundle, compileDevServerSpecs })
  const pool = spawnWorkerPool({
    count: Math.max(workerCount - 1, 0),
    launch: (index) => deps.launchWorker(index, { runAsNode, devServerPort: devServer?.port, cloudWorkers }),
    handlers,
    queue,
    print: output.print,
    recorded: record != null,
  })
  const stopExitCleanup = deps.onProcessExit(() => {
    output.flush()
    pool.disconnectAll()
  })
  const announce = _.once(() => {
    const what = record ? 'specs from Cypress Cloud' : `${specs.length} specs`

    output.print(chalk.gray(`${os.EOL}  Running ${what} on ${workerCount} workers. Each spec's output is printed when it finishes.${os.EOL}`))
  })

  return {
    startRun: runGate.open,
    compileDevServerSpecs,
    cloudWorker: cloudWorkers && { ...cloudWorkers, index: 0 },
    hooks: (cloud = {}) => {
      return localWorkerHooks({
        cloud,
        queue,
        output,
        announce,
        waitForWorkers: async (): Promise<RunResult[]> => {
          await pool.exited
          stopExitCleanup()

          return queue.runsInSpecOrder()
        },
      })
    },
  }
}
