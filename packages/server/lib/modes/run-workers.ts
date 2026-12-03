import { spawn } from 'child_process'
import type { ChildProcess } from 'child_process'
import os from 'os'
import path from 'path'
import fs from 'fs/promises'
import Debug from 'debug'
import chalk from 'chalk'
import * as errors from '../errors'
import type { SpecWithRelativeRoot } from '@packages/types'
import { defaultStats } from '../util/graceful_crash_handling'
import type { RunResult } from './results'
import { WORKER_INDEX_ENV } from '../util/worker_index'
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
  | { type: 'claim' }
  | { type: 'started', spec: string }
  | { type: 'specResult', results: RunResult }
  | { type: 'bundle', id: number, filePath: string }
  | { type: 'devServerSpecs', id: number }
  | { type: 'finished' }

// the IPC channel's structured clone drops an Error's own properties, which the spec controller reads
type BundleError = { message: string, stack?: string, originalStack?: string, filePath?: string, annotated?: string }

type CoordinatorMessage =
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

export type SpecDurations = Record<string, number>

export const specDurationsPath = (projectRoot: string) => path.join(projectRoot, 'cypress', 'spec-durations.json')

// keyed with `/` so a file committed on Windows matches on macOS and Linux
const durationKey = (spec: SpecWithRelativeRoot) => spec.relative.replace(/\\/g, '/')

const durationOf = (spec: SpecWithRelativeRoot, durations: SpecDurations): number | undefined => durations[durationKey(spec)]

// a small change in a spec's time isn't worth a change to a file people commit
const DURATION_CHANGE_THRESHOLD = 0.1

export async function readSpecDurations (file: string): Promise<SpecDurations> {
  let parsed: unknown

  try {
    parsed = JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    return {}
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}

  // a non-numeric time would make the split skip specs
  return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, number] => {
    return typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] >= 0
  }))
}

export async function writeSpecDurations (file: string, previous: SpecDurations, runs: RunResult[]) {
  const durations = { ...previous }
  let changed = false

  for (const run of runs) {
    const duration = run.stats.wallClockDuration
    const key = durationKey(run.spec)
    const known = previous[key]

    // a spec that never ran its tests has no useful duration
    if (!run.tests?.length || !duration) continue

    if (known == null || Math.abs(duration - known) > known * DURATION_CHANGE_THRESHOLD) {
      durations[key] = duration
      changed = true
    }
  }

  if (!changed) return

  const sorted = Object.fromEntries(Object.keys(durations).sort().map((key) => [key, durations[key]]))

  try {
    await fs.writeFile(file, `${JSON.stringify(sorted, null, 2)}\n`)
  } catch (err) {
    debug('could not save spec durations: %o', err)
  }
}

/** Longest specs first so a slow spec doesn't start last; specs with no recorded duration go first. */
export const orderByDuration = (specs: SpecWithRelativeRoot[], durations: SpecDurations) => {
  const duration = (spec: SpecWithRelativeRoot) => durationOf(spec, durations) ?? Infinity

  return [...specs].sort((a, b) => duration(b) - duration(a))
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

// Depends only on the spec list and durations file, so every machine computes the same split.
export function shardSpecs (specs: SpecWithRelativeRoot[], { index, total }: Shard, durations: SpecDurations): SpecWithRelativeRoot[] {
  const known = specs.map((spec) => durationOf(spec, durations)).filter((duration): duration is number => duration != null)
  const fallback = known.length ? known.reduce((sum, duration) => sum + duration, 0) / known.length : 1
  const weight = (spec: SpecWithRelativeRoot) => durationOf(spec, durations) ?? fallback

  // shards past the spec count always come out empty
  if (index > specs.length) return []

  const sorted = [...specs].sort((a, b) => weight(b) - weight(a) || (durationKey(a) < durationKey(b) ? -1 : 1))
  const totals = new Array(Math.min(total, specs.length)).fill(0)
  const mine: SpecWithRelativeRoot[] = []

  for (const spec of sorted) {
    const shard = totals.reduce((least, sum, i) => sum < totals[least] ? i : least, 0)

    totals[shard] += weight(spec)

    if (shard === index - 1) mine.push(spec)
  }

  return mine
}

export class SpecQueue {
  private pending: string[]
  private claimedCount = 0
  private inFlight = new Map<number, string>()
  private results = new Map<string, RunResult>()

  constructor (private specs: SpecWithRelativeRoot[], durations: SpecDurations = {}) {
    this.pending = orderByDuration(specs, durations).map((spec) => spec.relative)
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

export const SHARED_DEV_SERVER_PORT_ENV = 'CYPRESS_INTERNAL_SHARED_DEV_SERVER_PORT'

export const workerEnv = (base: NodeJS.ProcessEnv, workerIndex: number, colors: boolean, runAsNode = false, devServerPort?: number): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {
    ...base,
    FORCE_COLOR: colors ? '1' : base.FORCE_COLOR,
    [WORKER_INDEX_ENV]: String(workerIndex),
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

const flagsWithValue = new Set(['--workers', '--port', '-p', '--worker-index', '--ci-build-id'])

export interface RecordSettings {
  ciBuildId?: string
}

export const workerArgv = (argv: string[], workerIndex: number, record?: RecordSettings) => {
  const args: string[] = []

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const [flag] = arg.split('=')

    if (flagsWithValue.has(flag)) {
      if (!arg.includes('=')) i++

      continue
    }

    // a second debugger on the same port would fail to bind
    if (flag.startsWith('--inspect') || flag === '--parallel') continue

    args.push(arg)
  }

  const recordArgs = record ? ['--parallel', ...(record.ciBuildId ? ['--ci-build-id', record.ciBuildId] : [])] : []

  return [...args, ...recordArgs, '--worker-index', String(workerIndex), '--port', '0']
}

/** Electron loads the app on its own, but as plain Node the worker needs the entry script first. */
export const workerSpawnArgs = (argv: string[], workerIndex: number, { record, entryScript }: { record?: RecordSettings, entryScript?: string } = {}) => {
  const args = workerArgv(argv, workerIndex, record)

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
  }
  /** Resolves once the shared component testing dev server has compiled every spec in the run. */
  compileDevServerSpecs: () => void | Promise<void>
}

/**
 * What to print when a spawned worker exits; a worker that fails to start would otherwise go unnoticed, its specs run by the others.
 * A worker's exit code is its failed test count, so only a worker that never reported finishing exited early.
 */
export const workerExitNotice = (index: number, { code, signal, abandoned, finished }: { code: number | null, signal: NodeJS.Signals | null, abandoned?: string, finished: boolean }) => {
  if (abandoned) {
    return `${os.EOL}Worker ${index} exited while running ${abandoned}; the spec is marked as failed.${os.EOL}`
  }

  if (!finished) {
    return `${os.EOL}Worker ${index} exited early (${signal ?? `code ${code}`}); the other workers ran its share of the specs.${os.EOL}`
  }

  return undefined
}

export function startCoordinator ({ specs, workers, durations, record, bundle, devServer, runAsNode = false, write = process.stdout.write.bind(process.stdout) }: {
  specs: SpecWithRelativeRoot[]
  workers: number
  durations?: SpecDurations
  /** Set when recording: every worker joins the same Cloud run and gets its specs from Cloud. */
  record?: RecordSettings
  /** Bundles a spec or the support file for a worker and resolves with the output path. */
  bundle: (filePath: string) => PromiseLike<string>
  /** The coordinator's component testing dev server, which every worker uses instead of starting its own. */
  devServer?: { port: number, updateSpecs: (specs: SpecWithRelativeRoot[], options?: SpecsChangedOptions) => void | Promise<void> }
  /** Starts workers as plain Node, which drops Electron's own processes, when the test browser isn't Electron. */
  runAsNode?: boolean
  write?: (s: string) => void
}): Coordinator {
  const queue = new SpecQueue(specs, durations)
  // webpack names chunks after the specs it compiles, so rebuilding for each worker's next spec would rename chunks other workers' pages are still loading
  let devServerCompile: Promise<void> | undefined
  const compileDevServerSpecs = () => {
    if (!devServer) return

    return devServerCompile ??= Promise.resolve(devServer.updateSpecs(specs, { neededForJustInTimeCompile: true }))
  }
  const spawnCount = Math.min(workers, specs.length) - 1
  const exits: Promise<void>[] = []
  const children: ChildProcess[] = []

  const workerCount = spawnCount + 1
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
    children.forEach((child) => {
      if (child.exitCode === null) child.kill()
    })
  }

  process.once('exit', onExit)

  // the server's own entry; require.main is Electron's init module in some launches
  const entryScript = runAsNode ? path.join(__dirname, '..', '..', 'index.js') : undefined

  for (let index = 1; index <= spawnCount; index++) {
    const args = workerSpawnArgs(process.argv.slice(1), index, { record, entryScript })

    debug('spawning worker %d: %s %o', index, process.execPath, args)

    const child = spawn(process.execPath, args, {
      stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
      // keeps Dates and other non-JSON values in per-spec results intact
      serialization: 'advanced',
      env: workerEnv(process.env, index, Boolean(process.stdout.isTTY), Boolean(entryScript), devServer?.port),
    })

    children.push(child)

    const output = new SpecOutputBuffer(printBlock)
    let finished = false

    child.stdout!.setEncoding('utf8')
    child.stdout!.on('data', (chunk: string) => output.write(chunk))

    child.on('message', (message: WorkerMessage) => {
      if (message.type === 'claim') {
        const reply: CoordinatorMessage = { type: 'claimed', claim: queue.claim(index) }

        child.send(reply)
      } else if (message.type === 'started') {
        queue.start(index, message.spec)
      } else if (message.type === 'specResult') {
        queue.complete(index, message.results)
      } else if (message.type === 'bundle') {
        const { id, filePath } = message

        Promise.resolve(bundle(filePath)).then((outputPath) => {
          const reply: CoordinatorMessage = { type: 'bundled', id, outputPath }

          child.send(reply)
        }, (err) => {
          const reply: CoordinatorMessage = { type: 'bundleError', id, error: toBundleError(err) }

          child.send(reply)
        })
      } else if (message.type === 'finished') {
        finished = true
      } else if (message.type === 'devServerSpecs') {
        const { id } = message

        const reply = (err?: Error) => {
          if (err) debug('could not update the dev server specs for worker %d: %o', index, err)

          const updated: CoordinatorMessage = { type: 'devServerSpecsUpdated', id }

          if (child.connected) child.send(updated)
        }

        Promise.resolve(compileDevServerSpecs()).then(() => reply(), reply)
      }
    })

    exits.push(new Promise((resolve) => {
      child.once('exit', (code, signal) => {
        output.flush()
        debug('worker %d exited %o', index, { code, signal })

        const abandoned = queue.abandon(index, new Error(`The Cypress worker process running this spec exited unexpectedly (${signal ?? `code ${code}`}).`))
        const notice = workerExitNotice(index, { code, signal, abandoned, finished })

        if (notice) printBlock(notice)

        resolve()
      })
    }))
  }

  return {
    compileDevServerSpecs,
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
      }
    },
  }
}

/**
 * `beforeSpecRun`/`afterSpecRun` for a spawned worker. Specs come from the coordinator over IPC,
 * or from the given hooks when recording; either way, results go back to the coordinator.
 */
export function workerHooks (cloud: SpecRunHooks = {}): Required<SpecRunHooks> {
  if (typeof process.send !== 'function') {
    throw new Error('A Cypress worker must be started by a coordinator with an IPC channel.')
  }

  const send = process.send.bind(process)
  // bound before record mode starts teeing stdout, so the delimiter is never uploaded to Cloud
  const rawWrite = process.stdout.write.bind(process.stdout)

  const claimFromCoordinator = () => {
    return new Promise<Claim>((resolve) => {
      const onMessage = (message: CoordinatorMessage) => {
        if (message?.type !== 'claimed') return

        process.removeListener('message', onMessage)
        resolve(message.claim)
      }

      process.on('message', onMessage)
      const claim: WorkerMessage = { type: 'claim' }

      send(claim)
    })
  }

  return {
    async beforeSpecRun () {
      if (!cloud.beforeSpecRun) return claimFromCoordinator()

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
