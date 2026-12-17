import { spawn } from 'child_process'
import type { ChildProcess, StdioOptions } from 'child_process'
import path from 'path'
import Debug from 'debug'
import { WORKER_COUNT_ENV, WORKER_HOST_ID_ENV, WORKER_INDEX_ENV } from '../../util/worker_index'
import type { CoordinatorMessage, WorkerMessage } from './protocol'

const debug = Debug('cypress:server:workers')

export const SHARED_DEV_SERVER_PORT_ENV = 'CYPRESS_INTERNAL_SHARED_DEV_SERVER_PORT'

export const workerEnv = (base: NodeJS.ProcessEnv, workerIndex: number, colors: boolean, runAsNode = false, devServerPort?: number, cloudWorkers?: Omit<CloudWorkerDetails, 'index'>): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {
    ...base,
    FORCE_COLOR: colors && base.FORCE_COLOR == null ? '1' : base.FORCE_COLOR,
    [WORKER_INDEX_ENV]: String(workerIndex),
  }

  if (cloudWorkers) {
    env[WORKER_COUNT_ENV] = String(cloudWorkers.count)
    env[WORKER_HOST_ID_ENV] = cloudWorkers.hostId
  }

  if (devServerPort) {
    env[SHARED_DEV_SERVER_PORT_ENV] = String(devServerPort)
  }

  if (runAsNode) {
    env.ELECTRON_RUN_AS_NODE = '1'
  } else {
    delete env.ELECTRON_RUN_AS_NODE
  }

  // a fixed port is only free for one browser; it stays with the coordinator's
  delete env.CYPRESS_REMOTE_DEBUGGING_PORT

  return env
}

const flagsWithValue = new Set(['--workers', '--port', '-p', '--worker-index'])

export interface RecordSettings {
  /** Tells Cloud which machines ran on this host, since every worker records as a machine of its own. */
  hostId: string
}

/** Sent to Cloud when creating the run, so it can tell workers from machines. */
export interface CloudWorkerDetails {
  count: number
  index: number
  hostId: string
}

/** The details the coordinator handed a spawned worker, or undefined when it isn't recording. */
export const cloudWorkerFromEnv = (env: NodeJS.ProcessEnv = process.env): CloudWorkerDetails | undefined => {
  const count = Number(env[WORKER_COUNT_ENV])
  const index = Number(env[WORKER_INDEX_ENV])
  const hostId = env[WORKER_HOST_ID_ENV]

  if (!hostId || !Number.isInteger(count) || !Number.isInteger(index)) return undefined

  return { count, index, hostId }
}

export const workerArgv = (argv: string[], workerIndex: number) => {
  const args: string[] = []

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const [flag] = arg.split('=')

    if (flagsWithValue.has(flag)) {
      if (!arg.includes('=')) i++

      continue
    }

    // a second debugger on the same port would fail to bind
    if (flag.startsWith('--inspect')) continue

    args.push(arg)
  }

  return [...args, '--worker-index', String(workerIndex), '--port', '0']
}

/** Electron loads the app on its own, but as plain Node the worker needs the entry script first. */
export const workerSpawnArgs = (argv: string[], workerIndex: number, { entryScript }: { entryScript?: string } = {}) => {
  const args = workerArgv(argv, workerIndex)

  return entryScript ? [entryScript, ...args] : args
}

export interface WorkerExit {
  code: number | null
  signal: NodeJS.Signals | null
  /** Set when the process never started. */
  startError?: Error
}

/** A spawned worker as the coordinator sees it. */
export interface WorkerProcess {
  /** Drops the message once the worker's IPC channel has closed. */
  send: (message: CoordinatorMessage) => void
  onMessage: (listener: (message: WorkerMessage) => void) => void
  onOutput: (listener: (chunk: string) => void) => void
  exited: Promise<WorkerExit>
  /** A worker tears down on disconnect; on Windows, kill() would end it at once and leave its browser running. */
  disconnect: () => void
}

export interface LaunchSettings {
  /** Starts the worker as plain Node, which drops Electron's own processes, when the test browser isn't Electron. */
  runAsNode: boolean
  devServerPort?: number
  cloudWorkers?: Omit<CloudWorkerDetails, 'index'>
}

export function workerProcessFromChild (child: ChildProcess, index: number): WorkerProcess {
  child.stdout!.setEncoding('utf8')

  const exited = new Promise<WorkerExit>((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }))
    // without a listener, 'error' throws in the coordinator; a process that never started may not emit 'exit' at all
    child.on('error', (err) => {
      debug('worker %d error %o', index, err)

      if (child.pid === undefined) resolve({ code: null, signal: null, startError: err })
    })
  })

  return {
    // a worker whose channel has closed can't receive anything; child.send would only report that as an 'error'
    send: (message) => {
      if (child.connected) child.send(message)
    },
    onMessage: (listener) => child.on('message', listener),
    onOutput: (listener) => child.stdout!.on('data', listener),
    exited,
    disconnect: () => {
      if (child.connected) child.disconnect()
    },
  }
}

/** The command that re-runs this process's own command as worker `index`. */
export function workerSpawnCommand (
  index: number,
  { runAsNode, devServerPort, cloudWorkers }: LaunchSettings,
  host: { argv: string[], execPath: string, env: NodeJS.ProcessEnv, isTTY: boolean } = { argv: process.argv, execPath: process.execPath, env: process.env, isTTY: Boolean(process.stdout.isTTY) },
) {
  // the server's own entry; require.main is Electron's init module in some launches
  const entryScript = runAsNode ? path.join(__dirname, '..', '..', '..', 'index.js') : undefined

  return {
    command: host.execPath,
    args: workerSpawnArgs(host.argv.slice(1), index, { entryScript }),
    options: {
      stdio: ['ignore', 'pipe', 'inherit', 'ipc'] satisfies StdioOptions,
      // keeps Dates and other non-JSON values in per-spec results intact
      serialization: 'advanced' as const,
      env: workerEnv(host.env, index, host.isTTY, runAsNode, devServerPort, cloudWorkers),
    },
  }
}

/** Starts worker `index` by re-running this process's own command. */
export function spawnWorker (index: number, settings: LaunchSettings): WorkerProcess {
  const { command, args, options } = workerSpawnCommand(index, settings)

  debug('spawning worker %d: %s %o', index, command, args)

  return workerProcessFromChild(spawn(command, args, options), index)
}
