import { WORKER_COUNT_ENV, WORKER_HOST_ID_ENV, WORKER_INDEX_ENV } from '../../util/worker_index'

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
