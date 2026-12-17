import { spawn } from 'child_process'
import type { ChildProcess } from 'child_process'
import os from 'os'
import path from 'path'
import Debug from 'debug'
import chalk from 'chalk'
import type { SpecWithRelativeRoot } from '@packages/types'
import type { RunResult } from '../results'
import type { SpecsChangedOptions } from '../../plugins/dev-server'
import type { SpecRunHooks } from './types'
import type { CoordinatorMessage, WorkerMessage } from './protocol'
import { toBundleError } from './protocol'
import { SpecQueue } from './spec-queue'
import { BlockPrinter, holdStdout, SpecOutputBuffer } from './output'
import type { CloudWorkerDetails, RecordSettings } from './worker-launch'
import { workerEnv, workerSpawnArgs } from './worker-launch'

const debug = Debug('cypress:server:workers')

export interface Coordinator {
  /**
   * `beforeSpecRun`/`afterSpecRun` for worker 0, the coordinator itself. Specs come from the
   * local queue, or from the given hooks when recording, where Cypress Cloud hands them out.
   */
  hooks: (cloud?: SpecRunHooks) => Required<SpecRunHooks> & {
    /** Resolves with every worker's runs, in spec order, once all workers have exited. */
    collectRuns: (ownRuns: RunResult[]) => Promise<RunResult[]>
    /** Prints the output held for the coordinator's current spec, for when that spec throws and `afterSpecRun` never runs. */
    releaseOutput: () => void
  }
  /** Resolves once the shared component testing dev server has every spec in the run, so a spec loaded afterwards waits for the build that includes it. */
  compileDevServerSpecs: () => void | Promise<void>
  /** Lets spawned workers start running specs, which they hold off on until `before:run` has finished. */
  startRun: () => void
  /** The coordinator's own details for Cloud, set when recording. */
  cloudWorker?: CloudWorkerDetails
}

/**
 * What to print when a spawned worker exits; a worker that fails to start would otherwise go unnoticed, its specs run by the others.
 * A worker's exit code is its failed test count, so only a worker that never reported finishing exited early.
 */
export const workerExitNotice = (index: number, { code, signal, abandoned, finished, recorded = false, startError }: { code: number | null, signal: NodeJS.Signals | null, abandoned?: string, finished: boolean, recorded?: boolean, startError?: Error }) => {
  if (startError) {
    return `${os.EOL}Worker ${index} could not start (${startError.message}); the other workers ran its share of the specs.${os.EOL}`
  }

  if (abandoned) {
    const cloud = recorded ? ` Cypress Cloud never got its results, so the recorded run stays open until Cloud times it out.` : ''

    return `${os.EOL}Worker ${index} exited while running ${abandoned}; the spec is marked as failed.${cloud}${os.EOL}`
  }

  if (!finished) {
    return `${os.EOL}Worker ${index} exited early (${signal ?? `code ${code}`}); the other workers ran its share of the specs.${os.EOL}`
  }

  return undefined
}

export function startCoordinator ({ specs, workers, record, bundle, devServer, runAsNode = false, write = process.stdout.write.bind(process.stdout) }: {
  specs: SpecWithRelativeRoot[]
  workers: number
  /** Set when recording: every worker gets its specs from Cloud, which decides how to group them from the host id. */
  record?: RecordSettings
  /** Bundles a spec or the support file for a worker and resolves with the output path. */
  bundle: (filePath: string) => PromiseLike<string>
  /** The coordinator's component testing dev server, which every worker uses instead of starting its own. */
  devServer?: { port: number, updateSpecs: (specs: SpecWithRelativeRoot[], options?: SpecsChangedOptions) => Promise<boolean> }
  /** Starts workers as plain Node, which drops Electron's own processes, when the test browser isn't Electron. */
  runAsNode?: boolean
  write?: (s: string) => void
}): Coordinator {
  const queue = new SpecQueue(specs)
  let startRun!: () => void
  const runStarted = new Promise<void>((resolve) => startRun = resolve)
  // webpack names chunks after the specs it compiles, so rebuilding for each worker's next spec would rename chunks other workers' pages are still loading
  let devServerCompile: Promise<void> | undefined
  const compileDevServerSpecs = () => {
    if (!devServer) return

    return devServerCompile ??= devServer.updateSpecs(specs, { neededForJustInTimeCompile: true }).then((confirmed) => {
      // an update the plugins child never confirmed may not have reached the dev server, so the next request sends it again
      if (!confirmed) devServerCompile = undefined
    })
  }
  const spawnCount = Math.min(workers, specs.length) - 1
  const exits: Promise<void>[] = []
  const children: ChildProcess[] = []

  const workerCount = spawnCount + 1
  const cloudWorkers = record ? { count: workerCount, hostId: record.hostId } : undefined
  let releaseOwnOutput: (() => string) | undefined
  let announced = false

  const printer = new BlockPrinter(write)
  const printBlock = (block: string) => printer.print(block)

  // goes through the current stdout.write, so record mode's capture of this spec's output sees it
  const printOwnOutput = () => {
    const held = releaseOwnOutput?.()

    releaseOwnOutput = undefined

    if (held) process.stdout.write(held)
  }

  const onExit = () => {
    printOwnOutput()
    printer.resume()
    // a worker tears down on disconnect; on Windows, kill() would end it at once and leave its browser running
    children.forEach((child) => {
      if (child.connected) child.disconnect()
    })
  }

  process.once('exit', onExit)

  // the server's own entry; require.main is Electron's init module in some launches
  const entryScript = runAsNode ? path.join(__dirname, '..', '..', '..', 'index.js') : undefined

  for (let index = 1; index <= spawnCount; index++) {
    const args = workerSpawnArgs(process.argv.slice(1), index, { entryScript })

    debug('spawning worker %d: %s %o', index, process.execPath, args)

    const child = spawn(process.execPath, args, {
      stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
      // keeps Dates and other non-JSON values in per-spec results intact
      serialization: 'advanced',
      env: workerEnv(process.env, index, Boolean(process.stdout.isTTY), Boolean(entryScript), devServer?.port, cloudWorkers),
    })

    children.push(child)

    const output = new SpecOutputBuffer(printBlock)
    let finished = false

    child.stdout!.setEncoding('utf8')
    child.stdout!.on('data', (chunk: string) => output.write(chunk))

    // Sending to a worker that has exited emits an unhandled 'error' that would crash the coordinator and every other worker's run
    const reply = (message: CoordinatorMessage) => {
      if (child.connected) child.send(message)
    }

    child.on('message', (message: WorkerMessage) => {
      if (message.type === 'awaitRunStart') {
        void runStarted.then(() => reply({ type: 'runStarted' }))
      } else if (message.type === 'claim') {
        reply({ type: 'claimed', claim: queue.claim(index) })
      } else if (message.type === 'started') {
        queue.start(index, message.spec)
      } else if (message.type === 'specResult') {
        queue.complete(index, message.results)
      } else if (message.type === 'bundle') {
        const { id, filePath } = message

        Promise.resolve(bundle(filePath)).then((outputPath) => {
          reply({ type: 'bundled', id, outputPath })
        }, (err) => {
          reply({ type: 'bundleError', id, error: toBundleError(err) })
        })
      } else if (message.type === 'finished') {
        finished = true
      } else if (message.type === 'devServerSpecs') {
        const { id } = message

        const onCompiled = (err?: Error) => {
          if (err) debug('could not update the dev server specs for worker %d: %o', index, err)

          reply({ type: 'devServerSpecsUpdated', id })
        }

        Promise.resolve(compileDevServerSpecs()).then(() => onCompiled(), onCompiled)
      }
    })

    exits.push(new Promise((resolve) => {
      let exited = false

      const onWorkerExit = (code: number | null, signal: NodeJS.Signals | null, startError?: Error) => {
        if (exited) return

        exited = true
        output.flush()
        debug('worker %d exited %o', index, { code, signal, startError })

        const abandoned = queue.abandon(index, new Error(`The Cypress worker process running this spec exited unexpectedly (${signal ?? `code ${code}`}).`))
        const notice = workerExitNotice(index, { code, signal, abandoned, finished, recorded: record != null, startError })

        if (notice) printBlock(notice)

        resolve()
      }

      child.once('exit', (code, signal) => onWorkerExit(code, signal))
      // without a listener, 'error' throws in the coordinator; a process that never started may not emit 'exit' at all
      child.on('error', (err) => {
        debug('worker %d error %o', index, err)

        if (child.pid === undefined) onWorkerExit(null, null, err)
      })
    }))
  }

  return {
    compileDevServerSpecs,
    startRun,
    cloudWorker: cloudWorkers && { ...cloudWorkers, index: 0 },
    hooks (cloud = {}) {
      return {
        async beforeSpecRun () {
          if (!announced) {
            announced = true
            const what = record ? 'specs from Cypress Cloud' : `${specs.length} specs`

            printBlock(chalk.gray(`${os.EOL}  Running ${what} on ${workerCount} workers. Each spec's output is printed when it finishes.${os.EOL}`))
          }

          const claim = cloud.beforeSpecRun ? await cloud.beforeSpecRun() : queue.claim(0)

          if (claim.spec) {
            if (cloud.beforeSpecRun) queue.start(0, claim.spec)

            releaseOwnOutput = holdStdout()
          }

          return claim
        },
        async afterSpecRun (spec, results, config) {
          // keeps other workers' blocks out of the artifact upload log Cloud's afterSpecRun prints
          printer.pause()

          try {
            printOwnOutput()
            queue.complete(0, results)
            await cloud.afterSpecRun?.(spec, results, config)
          } finally {
            printer.resume()
          }
        },
        async collectRuns () {
          printOwnOutput()
          await Promise.all(exits)
          process.removeListener('exit', onExit)

          return queue.runsInSpecOrder()
        },
        releaseOutput: printOwnOutput,
      }
    },
  }
}
