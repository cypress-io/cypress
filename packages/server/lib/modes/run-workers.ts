import { spawn } from 'child_process'
import type { ChildProcess } from 'child_process'
import os from 'os'
import path from 'path'
import _ from 'lodash'
import Debug from 'debug'
import chalk from 'chalk'
import * as errors from '../errors'
import type { SpecWithRelativeRoot } from '@packages/types'
import { defaultStats } from '../util/graceful_crash_handling'
import type { RunResult } from './results'
import { WORKER_COUNT_ENV, WORKER_HOST_ID_ENV, WORKER_INDEX_ENV } from '../util/worker_index'
import type { SpecsChangedOptions } from '../plugins/dev-server'

const debug = Debug('cypress:server:workers')

// Workers write this on stdout after each spec so the coordinator can print
// each spec's output as one block instead of interleaving workers line by line.
export const SPEC_END_DELIMITER = '\u0000cypress:worker:spec-end\u0000\n'

export interface Claim {
  spec: string | null
  claimedInstances: number
  totalInstances: number
  estimated: number | null
  instanceId: string | null
}

type WorkerMessage =
  | { type: 'awaitRunStart' }
  | { type: 'claim' }
  | { type: 'started', spec: string }
  | { type: 'specResult', results: RunResult }
  | { type: 'bundle', id: number, filePath: string }
  | { type: 'devServerSpecs', id: number }
  | { type: 'finished' }

// the IPC channel's structured clone drops an Error's own properties, which the spec controller reads
type BundleError = { message: string, stack?: string, originalStack?: string, filePath?: string, annotated?: string }

type CoordinatorMessage =
  | { type: 'runStarted' }
  | { type: 'claimed', claim: Claim }
  | { type: 'bundled', id: number, outputPath: string }
  | { type: 'bundleError', id: number, error: BundleError }
  | { type: 'devServerSpecsUpdated', id: number }

const toBundleError = (err: any): BundleError => {
  return { message: String(err?.message ?? err), stack: err?.stack, originalStack: err?.originalStack, filePath: err?.filePath, annotated: err?.annotated }
}

export function resolveWorkerCount (requested: unknown): number {
  if (!(Number.isInteger(requested) && (requested as number) >= 1)) {
    errors.throwErr('INVALID_WORKERS', requested)
  }

  return requested as number
}

export interface Shard {
  index: number
  total: number
}

export function parseShard (value: unknown): Shard {
  const match = /^(\d+)\/(\d+)$/.exec(String(value).trim())
  const index = Number(match?.[1])
  const total = Number(match?.[2])

  if (!match || !Number.isSafeInteger(total) || total < 1 || index < 1 || index > total) {
    errors.throwErr('INVALID_SHARD', value)
  }

  return { index, total }
}

// Depends only on the spec list, so every machine computes the same split.
export function shardSpecs (specs: SpecWithRelativeRoot[], { index, total }: Shard): SpecWithRelativeRoot[] {
  // `/` keys sort the same on Windows as on macOS and Linux
  const key = (spec: SpecWithRelativeRoot) => spec.relative.replace(/\\/g, '/')
  const sorted = [...specs].sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)

  return sorted.filter((_, i) => i % total === index - 1)
}

export class SpecQueue {
  private pending: string[]
  private claimedCount = 0
  private inFlight = new Map<number, string>()
  private results = new Map<string, RunResult>()

  constructor (private specs: SpecWithRelativeRoot[]) {
    this.pending = specs.map((spec) => spec.relative)
  }

  claim (workerIndex: number): Claim {
    const spec = this.pending.shift() ?? null

    if (spec) {
      this.claimedCount++
      this.inFlight.set(workerIndex, spec)
    }

    return {
      spec,
      claimedInstances: this.claimedCount,
      totalInstances: this.specs.length,
      estimated: null,
      instanceId: String(workerIndex),
    }
  }

  /** Records a spec that a worker got from somewhere other than this queue, such as Cypress Cloud. */
  start (workerIndex: number, relative: string) {
    this.inFlight.set(workerIndex, relative)
  }

  complete (workerIndex: number, results: RunResult) {
    this.inFlight.delete(workerIndex)
    this.results.set(results.spec.relative, results)
  }

  abandon (workerIndex: number, error: Error): string | undefined {
    const relative = this.inFlight.get(workerIndex)

    if (!relative) {
      return undefined
    }

    this.inFlight.delete(workerIndex)

    const spec = this.specs.find((s) => s.relative === relative)

    if (spec) {
      this.results.set(relative, crashedSpecResult(spec, error))
    }

    return relative
  }

  runsInSpecOrder (): RunResult[] {
    return this.specs.flatMap((spec) => this.results.get(spec.relative) ?? [])
  }
}

export const crashedSpecResult = (spec: SpecWithRelativeRoot, error: Error): RunResult => {
  const { error: message, stats } = defaultStats(error)

  return {
    error: message,
    hooks: [],
    reporter: '',
    reporterStats: {},
    screenshots: [],
    skippedSpec: false,
    spec,
    stats: { ...stats, duration: 0 },
    tests: [],
    video: null,
  } as RunResult
}

/**
 * When the run started and ended, from its specs' earliest start and latest end. A crashed spec counts
 * as starting and ending when it crashed. Its duration is that span when specs ran side by side on
 * several workers, and otherwise the sum of the spec durations.
 */
export function runTimes (runs: any[], { concurrent }: { concurrent: boolean }) {
  const time = (date) => new Date(date).getTime()
  const startedTestsAt = _.minBy(runs.map((run) => run?.stats?.wallClockStartedAt).filter((date) => date != null), time)
  const endedTestsAt = _.maxBy(runs.map((run) => run?.stats?.wallClockEndedAt).filter((date) => date != null), time)
  const totalDuration = concurrent && startedTestsAt != null && endedTestsAt != null
    ? time(endedTestsAt) - time(startedTestsAt)
    : _.sumBy(runs, (run) => run?.stats?.wallClockDuration ?? 0)

  return { startedTestsAt, endedTestsAt, totalDuration }
}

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

/** Splits a worker's stdout into whole-spec blocks. */
export class SpecOutputBuffer {
  private pending = ''

  constructor (private onBlock: (block: string) => void) {}

  write (chunk: string) {
    this.pending += chunk

    let end: number

    while ((end = this.pending.indexOf(SPEC_END_DELIMITER)) !== -1) {
      this.onBlock(this.pending.slice(0, end))
      this.pending = this.pending.slice(end + SPEC_END_DELIMITER.length)
    }
  }

  flush () {
    if (this.pending) {
      this.onBlock(this.pending)
      this.pending = ''
    }
  }
}

/** Holds everything written to stdout until the returned function is called, which restores stdout and returns what was held. */
export function holdStdout (): () => string {
  const held: string[] = []
  const { write } = process.stdout
  const { log } = process

  process.stdout.write = ((chunk: string | Uint8Array, ...args: unknown[]) => {
    held.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString())

    const callback = args.find((arg): arg is () => void => typeof arg === 'function')

    callback?.()

    return true
    // Safe because the replacement accepts the arguments of every `write` overload and returns its boolean
  }) as typeof process.stdout.write

  // Electron writes through process.log instead of stdout on Windows
  if (log) {
    process.log = (str: string) => {
      held.push(str)
    }
  }

  return () => {
    process.stdout.write = write
    process.log = log

    return held.join('')
  }
}

/** Prints whole blocks as they arrive, except while paused, when they wait and print in order on resume. */
export class BlockPrinter {
  private paused: string[] | undefined

  constructor (private write: (block: string) => void) {}

  print (block: string) {
    if (this.paused) {
      this.paused.push(block)
    } else {
      this.write(block)
    }
  }

  pause () {
    this.paused ??= []
  }

  resume () {
    const blocks = this.paused ?? []

    this.paused = undefined
    blocks.forEach((block) => this.write(block))
  }
}

type BeforeSpecRun = () => Promise<Claim>
type AfterSpecRun = (spec: SpecWithRelativeRoot, results: RunResult, config?: unknown) => Promise<unknown> | unknown

export interface SpecRunHooks {
  beforeSpecRun?: BeforeSpecRun
  afterSpecRun?: AfterSpecRun
}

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
  const entryScript = runAsNode ? path.join(__dirname, '..', '..', 'index.js') : undefined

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

/**
 * `beforeSpecRun`/`afterSpecRun` for a spawned worker. Specs come from the coordinator over IPC,
 * or from the given hooks when recording; either way, results go back to the coordinator.
 */
export function workerHooks (cloud: SpecRunHooks = {}, channel: Pick<NodeJS.Process, 'send' | 'on' | 'removeListener'> = process): Required<SpecRunHooks> {
  if (typeof channel.send !== 'function') {
    throw new Error('A Cypress worker must be started by a coordinator with an IPC channel.')
  }

  const send = channel.send.bind(channel)
  // bound before record mode starts teeing stdout, so the delimiter is never uploaded to Cloud
  const rawWrite = process.stdout.write.bind(process.stdout)

  const request = <T extends CoordinatorMessage['type']>(message: WorkerMessage, replyType: T) => {
    return new Promise<Extract<CoordinatorMessage, { type: T }>>((resolve) => {
      const isReply = (reply: CoordinatorMessage): reply is Extract<CoordinatorMessage, { type: T }> => reply?.type === replyType
      const onMessage = (reply: CoordinatorMessage) => {
        if (!isReply(reply)) return

        channel.removeListener('message', onMessage)
        resolve(reply)
      }

      channel.on('message', onMessage)
      send(message)
    })
  }

  let runStarted: Promise<unknown> | undefined

  return {
    async beforeSpecRun () {
      await (runStarted ??= request({ type: 'awaitRunStart' }, 'runStarted'))

      if (!cloud.beforeSpecRun) return (await request({ type: 'claim' }, 'claimed')).claim

      const claim = await cloud.beforeSpecRun()

      if (claim.spec) {
        const started: WorkerMessage = { type: 'started', spec: claim.spec }

        send(started)
      }

      return claim
    },
    async afterSpecRun (spec, results, config) {
      await cloud.afterSpecRun?.(spec, results, config)
      rawWrite(SPEC_END_DELIMITER)
      const message: WorkerMessage = { type: 'specResult', results }

      send(message)
    },
  }
}

/** Tells the coordinator this worker ran its share of the run, so a non-zero exit code from failed tests isn't taken for a crash. */
export function reportWorkerFinished (channel: Pick<NodeJS.Process, 'send'> = process): Promise<void> {
  return new Promise((resolve) => {
    const message: WorkerMessage = { type: 'finished' }

    // the callback runs once the message is sent, so it isn't lost when the worker exits right after
    channel.send?.(message, undefined, undefined, () => resolve()) ?? resolve()
  })
}

/** A bundle source for a spawned worker: the coordinator bundles each file, so the worker's plugins child never does. */
export function bundleFromCoordinator (channel: Pick<NodeJS.Process, 'send' | 'on'> = process): (filePath: string) => Promise<string> {
  if (typeof channel.send !== 'function') {
    throw new Error('A Cypress worker must be started by a coordinator with an IPC channel.')
  }

  const send = channel.send.bind(channel)
  const pending = new Map<number, { resolve: (outputPath: string) => void, reject: (err: Error) => void }>()
  let nextId = 0

  channel.on('message', (message: CoordinatorMessage) => {
    if (message?.type !== 'bundled' && message?.type !== 'bundleError') return

    const request = pending.get(message.id)

    pending.delete(message.id)

    if (message.type === 'bundled') {
      request?.resolve(message.outputPath)
    } else {
      request?.reject(Object.assign(new Error(message.error.message), message.error))
    }
  })

  return (filePath) => {
    return new Promise((resolve, reject) => {
      const id = nextId++
      const request: WorkerMessage = { type: 'bundle', id, filePath }

      pending.set(id, { resolve, reject })
      send(request)
    })
  }
}

/**
 * Spec updates for a spawned worker's dev server, which is the coordinator's: a just-in-time compile
 * request resolves once the coordinator's dev server has compiled every spec in the run.
 */
export function devServerSpecsToCoordinator (channel: Pick<NodeJS.Process, 'send' | 'on'> = process) {
  if (typeof channel.send !== 'function') {
    throw new Error('A Cypress worker must be started by a coordinator with an IPC channel.')
  }

  const send = channel.send.bind(channel)
  const pending = new Map<number, () => void>()
  let nextId = 0

  channel.on('message', (message: CoordinatorMessage) => {
    if (message?.type !== 'devServerSpecsUpdated') return

    pending.get(message.id)?.()
    pending.delete(message.id)
  })

  return (specs: SpecWithRelativeRoot[], options?: SpecsChangedOptions): Promise<void> => {
    if (!options?.neededForJustInTimeCompile) return Promise.resolve()

    return new Promise((resolve) => {
      const id = nextId++
      const request: WorkerMessage = { type: 'devServerSpecs', id }

      pending.set(id, resolve)
      send(request)
    })
  }
}
