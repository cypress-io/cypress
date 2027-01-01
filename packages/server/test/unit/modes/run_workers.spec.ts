import { EventEmitter } from 'events'
import fs from 'fs'
import path from 'path'
import type { ChildProcess } from 'child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { BlockPrinter, holdStdout, processStdout, SpecOutputBuffer } from '../../../lib/modes/run-workers/output'
import type { CoordinatorStdout } from '../../../lib/modes/run-workers/output'
import { SPEC_END_DELIMITER } from '../../../lib/modes/run-workers/protocol'
import type { CoordinatorMessage, WorkerMessage } from '../../../lib/modes/run-workers/protocol'
import { parseShard, resolveWorkerCount, shardSpecs } from '../../../lib/modes/run-workers/sharding'
import { runTimes } from '../../../lib/modes/run-workers/run-times'
import { SpecQueue } from '../../../lib/modes/run-workers/spec-queue'
import { cloudWorkerFromEnv, workerArgv, workerEnv, workerProcessFromChild, workerSpawnArgs, workerSpawnCommand } from '../../../lib/modes/run-workers/worker-launch'
import type { WorkerExit, WorkerProcess } from '../../../lib/modes/run-workers/worker-launch'
import { startCoordinator } from '../../../lib/modes/run-workers/coordinator'
import type { CoordinatorDeps } from '../../../lib/modes/run-workers/coordinator'
import { workerExitNotice } from '../../../lib/modes/run-workers/coordinator/worker-pool'
import { connectToCoordinator } from '../../../lib/modes/run-workers/worker/channel'
import type { IpcEndpoint } from '../../../lib/modes/run-workers/worker/channel'
import { bundleFromCoordinator, devServerSpecsToCoordinator, reportWorkerFinished, workerHooks } from '../../../lib/modes/run-workers/worker/clients'
import type { RunResult } from '../../../lib/modes/results'
import * as capture from '../../../lib/capture'

const spec = (relative: string) => ({ relative, absolute: `/project/${relative}`, name: relative }) as any

const resultFor = (relative: string, failures = 0) => ({ spec: spec(relative), stats: { failures } }) as unknown as RunResult

const HOST_ID = '8c1f4b2e-6d3a-4f7e-9b25-0e4a7d9c3f61'

const nextTick = () => new Promise((resolve) => setImmediate(resolve))

/** A spawned worker the test drives: it emits messages and output, and exits when told to. */
const fakeWorker = () => {
  const events = new EventEmitter()
  let exit!: (exit: WorkerExit) => void
  const worker = {
    send: vi.fn<(message: CoordinatorMessage) => void>(),
    onMessage: (listener: (message: WorkerMessage) => void) => events.on('message', listener),
    onOutput: (listener: (chunk: string) => void) => events.on('output', listener),
    exited: new Promise<WorkerExit>((resolve) => exit = resolve),
    disconnect: vi.fn(),
  } satisfies WorkerProcess

  return Object.assign(worker, {
    emit: (message: WorkerMessage) => events.emit('message', message),
    write: (chunk: string) => events.emit('output', chunk),
    exit: (result: WorkerExit) => exit(result),
  })
}

const fakeStdout = (overrides: Partial<CoordinatorStdout> = {}): CoordinatorStdout => ({ print: vi.fn(), hold: () => () => '', writeLive: vi.fn(), ...overrides })

const fakeDeps = (overrides: Partial<CoordinatorDeps> = {}) => {
  const workers: ReturnType<typeof fakeWorker>[] = []
  const deps = {
    launchWorker: vi.fn<CoordinatorDeps['launchWorker']>(() => {
      const worker = fakeWorker()

      workers.push(worker)

      return worker
    }),
    stdout: fakeStdout(),
    onProcessExit: vi.fn<CoordinatorDeps['onProcessExit']>(() => () => {}),
    ...overrides,
  }

  return { deps, workers }
}

/** The worker side of an IPC channel: what the worker sends, and a way to deliver the coordinator's replies. */
const fakeChannel = () => {
  const sent: WorkerMessage[] = []
  const channel = Object.assign(new EventEmitter(), {
    send: vi.fn((message: WorkerMessage, _handle?: unknown, _options?: unknown, callback?: () => void) => {
      sent.push(message)
      callback?.()

      return true
    }),
  })

  return { sent, channel, reply: (message: CoordinatorMessage) => channel.emit('message', message) }
}

describe('lib/modes/run-workers', () => {
  describe('SpecQueue', () => {
    it('hands each spec out once, in order, then signals the end with a null spec', () => {
      const queue = new SpecQueue([spec('a.cy.ts'), spec('b.cy.ts')])

      expect(queue.claim(0)).toEqual({ spec: 'a.cy.ts', claimedInstances: 1, totalInstances: 2, estimated: null, instanceId: '0' })
      expect(queue.claim(1)).toMatchObject({ spec: 'b.cy.ts', claimedInstances: 2 })
      expect(queue.claim(0)).toMatchObject({ spec: null, claimedInstances: 2, totalInstances: 2 })
    })

    it('returns runs in spec order regardless of finish order', () => {
      const queue = new SpecQueue([spec('a.cy.ts'), spec('b.cy.ts'), spec('c.cy.ts')])

      queue.claim(0)
      queue.claim(1)
      queue.claim(2)
      queue.complete(2, resultFor('c.cy.ts'))
      queue.complete(0, resultFor('a.cy.ts'))
      queue.complete(1, resultFor('b.cy.ts'))

      expect(queue.runsInSpecOrder().map((run) => run.spec.relative)).toEqual(['a.cy.ts', 'b.cy.ts', 'c.cy.ts'])
    })

    it('marks the in-flight spec of an exited worker as failed and leaves unclaimed specs for others', () => {
      const queue = new SpecQueue([spec('a.cy.ts'), spec('b.cy.ts')])

      queue.claim(1)

      expect(queue.abandon(1, new Error('worker died'))).toBe('a.cy.ts')
      expect(queue.claim(0)).toMatchObject({ spec: 'b.cy.ts' })

      const [crashed] = queue.runsInSpecOrder()

      expect(crashed).toMatchObject({ error: 'worker died', stats: { failures: 1, tests: 0 }, spec: { relative: 'a.cy.ts' } })
    })

    it('has nothing to abandon for a worker that finished its spec', () => {
      const queue = new SpecQueue([spec('a.cy.ts')])

      queue.claim(1)
      queue.complete(1, resultFor('a.cy.ts'))

      expect(queue.abandon(1, new Error('exit'))).toBeUndefined()
      expect(queue.runsInSpecOrder()).toHaveLength(1)
    })

    it('remembers which workers reported finishing the run', () => {
      const queue = new SpecQueue([spec('a.cy.ts')])

      queue.finish(2)

      expect(queue.hasFinished(2)).toBe(true)
      expect(queue.hasFinished(1)).toBe(false)
    })
  })

  describe('workerExitNotice', () => {
    it('names the spec a worker was running when it exited', () => {
      expect(workerExitNotice(2, { code: null, signal: 'SIGKILL', abandoned: 'a.cy.ts', finished: false })).toContain('Worker 2 exited while running a.cy.ts; the spec is marked as failed.')
    })

    it('says a recorded run stays open in Cypress Cloud when a worker exits mid-spec', () => {
      expect(workerExitNotice(2, { code: null, signal: 'SIGKILL', abandoned: 'a.cy.ts', finished: false, recorded: true })).toContain('the recorded run stays open until Cloud times it out')
      expect(workerExitNotice(2, { code: null, signal: 'SIGKILL', abandoned: 'a.cy.ts', finished: false })).not.toContain('Cloud')
    })

    it('reports a worker whose process could not start', () => {
      expect(workerExitNotice(3, { code: null, signal: null, finished: false, startError: new Error('spawn EAGAIN') })).toContain('Worker 3 could not start (spawn EAGAIN); the other workers ran its share of the specs.')
    })

    it('reports a worker that exited early between specs, such as one whose dev server could not start', () => {
      expect(workerExitNotice(1, { code: 1, signal: null, finished: false })).toContain('Worker 1 exited early (code 1); the other workers ran its share of the specs.')
    })

    it('says nothing when a worker finishes, including with failed tests as its exit code', () => {
      expect(workerExitNotice(1, { code: 0, signal: null, finished: true })).toBeUndefined()
      expect(workerExitNotice(1, { code: 3, signal: null, finished: true })).toBeUndefined()
    })
  })

  describe('workerArgv', () => {
    it('drops coordinator-only flags and pins the worker index and a random port', () => {
      expect(workerArgv(['--run-project', '/p', '--workers', '3', '--port=8080', '--inspect-brk=9229', '--browser', 'chrome'], 2))
      .toEqual(['--run-project', '/p', '--browser', 'chrome', '--worker-index', '2', '--port', '0'])
    })

    it('passes the recording flags through as given, so Cloud decides how to treat the workers', () => {
      expect(workerArgv(['--run-project', '/p', '--record', '--key', 'f858a2bc-b469-4e48-be67-0876339ee7e1', '--parallel', '--ci-build-id', 'build-2041', '--workers=2'], 1))
      .toEqual(['--run-project', '/p', '--record', '--key', 'f858a2bc-b469-4e48-be67-0876339ee7e1', '--parallel', '--ci-build-id', 'build-2041', '--worker-index', '1', '--port', '0'])
    })

    it('does not add --parallel to a recorded worker', () => {
      expect(workerArgv(['--record'], 1)).toEqual(['--record', '--worker-index', '1', '--port', '0'])
    })
  })

  describe('workerSpawnArgs', () => {
    it('starts a plain Node worker with the entry script', () => {
      expect(workerSpawnArgs(['--run-project', '/p'], 1, { entryScript: '/app/index.js' }))
      .toEqual(['/app/index.js', '--run-project', '/p', '--worker-index', '1', '--port', '0'])
    })

    it('lets Electron load the app itself', () => {
      expect(workerSpawnArgs(['--run-project', '/p'], 1)).toEqual(['--run-project', '/p', '--worker-index', '1', '--port', '0'])
    })
  })

  describe('workerEnv', () => {
    it('gives each worker its index and leaves the fixed debugging port to the coordinator', () => {
      const env = workerEnv({ PATH: '/bin', ELECTRON_RUN_AS_NODE: '1', CYPRESS_REMOTE_DEBUGGING_PORT: '9222' }, 2, true)

      expect(env).toEqual({
        PATH: '/bin',
        FORCE_COLOR: '1',
        CYPRESS_WORKER_INDEX: '2',
      })
    })

    it('points a worker at the coordinator\'s component testing dev server', () => {
      expect(workerEnv({}, 1, false, false, 61234)).toMatchObject({ CYPRESS_INTERNAL_SHARED_DEV_SERVER_PORT: '61234' })
      expect(workerEnv({}, 1, false)).not.toHaveProperty('CYPRESS_INTERNAL_SHARED_DEV_SERVER_PORT')
    })

    it('runs Electron as plain Node for a worker that does not need Electron', () => {
      expect(workerEnv({}, 1, false, true).ELECTRON_RUN_AS_NODE).toBe('1')
    })

    it('keeps the inherited FORCE_COLOR when stdout is not a terminal', () => {
      expect(workerEnv({ FORCE_COLOR: '0' }, 1, false).FORCE_COLOR).toBe('0')
    })

    it('keeps a FORCE_COLOR the user set, even when stdout is a terminal', () => {
      expect(workerEnv({ FORCE_COLOR: '0' }, 1, true).FORCE_COLOR).toBe('0')
    })

    it('tells a recorded worker how many workers its host runs and which host that is', () => {
      expect(workerEnv({}, 1, false, false, undefined, { count: 3, hostId: 'host-1' })).toMatchObject({
        CYPRESS_INTERNAL_WORKER_COUNT: '3',
        CYPRESS_INTERNAL_WORKER_HOST_ID: 'host-1',
      })

      expect(workerEnv({}, 1, false)).not.toHaveProperty('CYPRESS_INTERNAL_WORKER_HOST_ID')
    })
  })

  describe('cloudWorkerFromEnv', () => {
    it('reads the details the coordinator handed a recorded worker', () => {
      expect(cloudWorkerFromEnv({ CYPRESS_WORKER_INDEX: '2', CYPRESS_INTERNAL_WORKER_COUNT: '3', CYPRESS_INTERNAL_WORKER_HOST_ID: 'host-1' }))
      .toEqual({ count: 3, index: 2, hostId: 'host-1' })
    })

    it('is undefined for a worker that is not recording', () => {
      expect(cloudWorkerFromEnv({ CYPRESS_WORKER_INDEX: '2' })).toBeUndefined()
    })
  })

  describe('workerSpawnCommand', () => {
    const host = { argv: ['/Applications/Cypress.app/Contents/MacOS/Cypress', '--run-project', '/projects/storefront', '--workers', '3'], execPath: '/Applications/Cypress.app/Contents/MacOS/Cypress', env: { PATH: '/usr/bin' }, isTTY: false }

    it('starts a plain Node worker with the server\'s own entry script', () => {
      const { command, args } = workerSpawnCommand(2, { runAsNode: true }, host)

      expect(command).toBe(host.execPath)
      expect(args[0]).toBe(path.resolve(__dirname, '../../../index.js'))
      expect(fs.existsSync(args[0])).toBe(true)
      expect(args.slice(1)).toEqual(['--run-project', '/projects/storefront', '--worker-index', '2', '--port', '0'])
    })

    it('lets an Electron worker load the app itself', () => {
      expect(workerSpawnCommand(2, { runAsNode: false }, host).args).toEqual(['--run-project', '/projects/storefront', '--worker-index', '2', '--port', '0'])
    })

    it('opens an IPC channel with advanced serialization and gives the worker its env', () => {
      const { options } = workerSpawnCommand(1, { runAsNode: false, devServerPort: 61234, cloudWorkers: { count: 2, hostId: HOST_ID } }, host)

      expect(options.stdio).toEqual(['ignore', 'pipe', 'inherit', 'ipc'])
      expect(options.serialization).toBe('advanced')
      expect(options.env).toMatchObject({
        PATH: '/usr/bin',
        CYPRESS_WORKER_INDEX: '1',
        CYPRESS_INTERNAL_SHARED_DEV_SERVER_PORT: '61234',
        CYPRESS_INTERNAL_WORKER_COUNT: '2',
        CYPRESS_INTERNAL_WORKER_HOST_ID: HOST_ID,
      })
    })
  })

  describe('workerProcessFromChild', () => {
    const fakeChild = (props: { connected: boolean, pid?: number }) => {
      return Object.assign(new EventEmitter(), {
        ...props,
        send: vi.fn(),
        disconnect: vi.fn(),
        kill: vi.fn(),
        stdout: Object.assign(new EventEmitter(), { setEncoding: vi.fn() }),
      })
    }

    // Safe because workerProcessFromChild only uses the members fakeChild has
    const asChild = (child: ReturnType<typeof fakeChild>) => child as unknown as ChildProcess

    it('does not send to a worker whose IPC channel has closed', () => {
      const child = fakeChild({ connected: true, pid: 4120 })
      const worker = workerProcessFromChild(asChild(child), 1)

      child.connected = false
      worker.send({ type: 'reply', id: 0, result: '/tmp/cypress/bundles/a.cy.ts.js' })

      expect(child.send).not.toHaveBeenCalled()
    })

    it('disconnects instead of killing, so the worker tears down its browser', () => {
      const child = fakeChild({ connected: true, pid: 4120 })

      workerProcessFromChild(asChild(child), 1).disconnect()

      expect(child.disconnect).toHaveBeenCalledOnce()
      expect(child.kill).not.toHaveBeenCalled()
    })

    it('exits with the start error of a process that never started', async () => {
      const child = fakeChild({ connected: false })
      const worker = workerProcessFromChild(asChild(child), 1)
      const error = Object.assign(new Error('spawn EAGAIN'), { code: 'EAGAIN' })

      child.emit('error', error)

      await expect(worker.exited).resolves.toEqual({ code: null, signal: null, startError: error })
    })

    it('stays running after an error from a process that started', async () => {
      const child = fakeChild({ connected: true, pid: 4120 })
      const worker = workerProcessFromChild(asChild(child), 1)
      const exited = vi.fn()

      void worker.exited.then(exited)
      child.emit('error', new Error('channel closed'))
      await nextTick()
      expect(exited).not.toHaveBeenCalled()

      child.emit('exit', 0, null)
      await nextTick()
      expect(exited).toHaveBeenCalledWith({ code: 0, signal: null })
    })
  })

  describe('SpecOutputBuffer', () => {
    it('emits whole spec blocks across chunk boundaries and flushes the remainder', () => {
      const blocks: string[] = []
      const buffer = new SpecOutputBuffer((block) => blocks.push(block))
      const [head, tail] = [SPEC_END_DELIMITER.slice(0, 5), SPEC_END_DELIMITER.slice(5)]

      buffer.write(`spec a line 1\nspec a line 2\n${head}`)
      expect(blocks).toEqual([])

      buffer.write(`${tail}spec b${SPEC_END_DELIMITER}trailing`)
      expect(blocks).toEqual(['spec a line 1\nspec a line 2\n', 'spec b'])

      buffer.flush()
      expect(blocks).toEqual(['spec a line 1\nspec a line 2\n', 'spec b', 'trailing'])
    })
  })

  describe('resolveWorkerCount', () => {
    it('returns a positive integer count', () => {
      expect(resolveWorkerCount(1)).toBe(1)
      expect(resolveWorkerCount(6)).toBe(6)
    })

    it('throws for anything other than a positive integer', () => {
      for (const value of [0, -1, 1.5, 'three', 'auto', true]) {
        expect(() => resolveWorkerCount(value)).toThrow(expect.objectContaining({ type: 'INVALID_WORKERS' }))
      }
    })
  })

  describe('runTimes', () => {
    const run = (startedAt: string | undefined, endedAt: string | undefined, duration: number) => ({ stats: { wallClockStartedAt: startedAt, wallClockEndedAt: endedAt, wallClockDuration: duration } })

    it('spans the earliest start to the latest end when workers ran specs side by side', () => {
      const runs = [
        run('2026-12-06T10:00:05.000Z', '2026-12-06T10:00:35.000Z', 30_000),
        run('2026-12-06T10:00:00.000Z', '2026-12-06T10:00:30.000Z', 30_000),
        run('2026-12-06T10:00:02.000Z', '2026-12-06T10:00:40.000Z', 38_000),
      ]

      expect(runTimes(runs, { concurrent: true })).toEqual({
        startedTestsAt: '2026-12-06T10:00:00.000Z',
        endedTestsAt: '2026-12-06T10:00:40.000Z',
        totalDuration: 40_000,
      })
    })

    it('sums the spec durations when specs ran one after another', () => {
      const runs = [run('2026-12-06T10:00:00.000Z', '2026-12-06T10:00:30.000Z', 30_000), run('2026-12-06T10:00:31.000Z', '2026-12-06T10:00:41.000Z', 10_000)]

      expect(runTimes(runs, { concurrent: false }).totalDuration).toBe(40_000)
    })

    it('skips a crashed spec that never started', () => {
      const runs = [run(undefined, undefined, 0), run('2026-12-06T10:00:01.000Z', '2026-12-06T10:00:09.000Z', 8_000)]

      expect(runTimes(runs, { concurrent: true })).toEqual({
        startedTestsAt: '2026-12-06T10:00:01.000Z',
        endedTestsAt: '2026-12-06T10:00:09.000Z',
        totalDuration: 8_000,
      })
    })
  })

  describe('parseShard', () => {
    it('reads <index>/<total>', () => {
      expect(parseShard('2/4')).toEqual({ index: 2, total: 4 })
      expect(parseShard('1/1')).toEqual({ index: 1, total: 1 })
    })

    it('throws for an index outside 1 to the total, or any other shape', () => {
      for (const value of ['0/4', '5/4', '1/0', 'a/b', '2', '2/4/6', '-1/4', '1.5/4', '1/99999999999999999999', true]) {
        expect(() => parseShard(value)).toThrow(expect.objectContaining({ type: 'INVALID_SHARD' }))
      }
    })
  })

  describe('shardSpecs', () => {
    const names = (specs) => specs.map((s) => s.relative)
    const allShards = (specs, total: number) => {
      return Array.from({ length: total }, (_, i) => names(shardSpecs(specs, { index: i + 1, total })))
    }

    it('puts every spec in exactly one shard', () => {
      const specs = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => spec(`${name}.cy.ts`))

      expect(allShards(specs, 3).flat().sort()).toEqual(names(specs))
    })

    it('splits evenly by count, in path order', () => {
      const specs = ['d', 'b', 'a', 'c', 'e'].map((name) => spec(`${name}.cy.ts`))

      expect(allShards(specs, 2)).toEqual([['a.cy.ts', 'c.cy.ts', 'e.cy.ts'], ['b.cy.ts', 'd.cy.ts']])
    })

    it('splits the same way whatever order the specs are found in', () => {
      const specs = ['a', 'b', 'c', 'd'].map((name) => spec(`${name}.cy.ts`))

      expect(allShards([...specs].reverse(), 3)).toEqual(allShards(specs, 3))
    })

    it('splits Windows paths the same way as forward-slash paths', () => {
      const posix = ['e2e/a.cy.ts', 'e2e0.cy.ts', 'e2e/c.cy.ts'].map(spec)
      const windows = ['e2e\\a.cy.ts', 'e2e0.cy.ts', 'e2e\\c.cy.ts'].map(spec)

      expect(allShards(windows, 2).map((shard) => shard.map((name) => name.replace(/\\/g, '/')))).toEqual(allShards(posix, 2))
    })

    it('leaves the shards beyond the number of specs empty', () => {
      expect(allShards([spec('a.cy.ts')], 3)).toEqual([['a.cy.ts'], [], []])
    })

    it('handles a total far larger than the spec count', () => {
      const specs = [spec('a.cy.ts'), spec('b.cy.ts')]

      expect(names(shardSpecs(specs, { index: 2, total: 1_000_000 }))).toEqual(['b.cy.ts'])
      expect(shardSpecs(specs, { index: 1_000_000, total: 1_000_000 })).toEqual([])
    })
  })

  describe('holdStdout', () => {
    it('holds stdout writes, calls their callbacks, and returns the held text on release', () => {
      const write = process.stdout.write
      const callback = vi.fn()
      const release = holdStdout()

      process.stdout.write('one ')
      process.stdout.write(Buffer.from('two'), callback)

      expect(callback).toHaveBeenCalled()
      expect(release()).toBe('one two')
      expect(process.stdout.write).toBe(write)
    })

    it('passes through what an upload job running under a capture redirect writes, so it stays out of the held spec\'s output', async () => {
      const terminal = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
      const captured = capture.stdout()
      const uploadOutput = new capture.OutputBuffer()
      let finishUpload: () => void = () => {}
      const upload = capture.redirect(uploadOutput, async () => {
        await new Promise<void>((resolve) => finishUpload = resolve)
        process.stdout.write('  (Uploaded Cloud Artifacts: login.cy.ts)\n')
      })

      try {
        const release = holdStdout()

        process.stdout.write('  Running:  checkout.cy.ts\n')
        finishUpload()
        await upload

        expect(release()).toBe('  Running:  checkout.cy.ts\n')
        expect(uploadOutput.toString()).toBe('  (Uploaded Cloud Artifacts: login.cy.ts)\n')
        expect(captured.data).toStrictEqual([])
        expect(terminal).not.toHaveBeenCalled()
      } finally {
        capture.restore()
        terminal.mockRestore()
      }
    })
  })

  describe('processStdout', () => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('writes held output through whatever handles stdout at that moment, so record mode\'s capture sees it', () => {
      const stdout = processStdout()
      const capture = vi.spyOn(process.stdout, 'write').mockReturnValue(true)

      stdout.writeLive('Running: a.cy.ts\n')

      expect(capture).toHaveBeenCalledWith('Running: a.cy.ts\n')
    })
  })

  describe('coordinator hooks', () => {
    it('takes specs from Cloud when recording, and releases held spec output before Cloud uploads', async () => {
      const order: string[] = []
      const cloudClaims = [{ spec: 'a.cy.ts', claimedInstances: 1, totalInstances: 1, estimated: 100, instanceId: 'cloud-1' }, { spec: null, claimedInstances: 1, totalInstances: 1, estimated: null, instanceId: null }]
      const cloud = {
        beforeSpecRun: vi.fn(async () => cloudClaims.shift()!),
        afterSpecRun: vi.fn(async () => {
          order.push('cloud upload')
        }),
      }
      const stdout = fakeStdout({
        hold: () => {
          order.push('hold')

          return () => 'spec output'
        },
        writeLive: (s) => order.push(`write ${s}`),
      })
      const { deps } = fakeDeps({ stdout })
      const hooks = startCoordinator({ specs: [spec('a.cy.ts')], workers: 1, record: { hostId: HOST_ID }, bundle: vi.fn() }, deps).hooks(cloud)

      expect(await hooks.beforeSpecRun()).toMatchObject({ spec: 'a.cy.ts', instanceId: 'cloud-1' })
      expect(order).toEqual(['hold'])

      await hooks.afterSpecRun(spec('a.cy.ts'), resultFor('a.cy.ts'), {})

      expect(order).toEqual(['hold', 'write spec output', 'cloud upload'])
      expect(cloud.afterSpecRun).toHaveBeenCalledWith(spec('a.cy.ts'), resultFor('a.cy.ts'), {})

      expect(await hooks.beforeSpecRun()).toMatchObject({ spec: null })
      expect((await hooks.collectRuns([])).map((run) => run.spec.relative)).toEqual(['a.cy.ts'])
    })

    it('writes held spec output through record mode\'s capture of the real stdout, before Cloud uploads', async () => {
      const order: string[] = []
      const cloudClaims = [{ spec: 'a.cy.ts', claimedInstances: 1, totalInstances: 1, estimated: 100, instanceId: 'cloud-1' }]
      let capture: MockInstance<typeof process.stdout.write> | undefined
      const cloud = {
        // record mode starts capturing the spec's stdout in its beforeSpecRun
        beforeSpecRun: vi.fn(async () => {
          capture = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
            order.push(`captured ${chunk}`)

            return true
          })

          return cloudClaims.shift()!
        }),
        afterSpecRun: vi.fn(async () => {
          order.push('cloud upload')
          capture?.mockRestore()
        }),
      }
      const { deps } = fakeDeps({ stdout: processStdout() })
      const hooks = startCoordinator({ specs: [spec('a.cy.ts')], workers: 1, record: { hostId: HOST_ID }, bundle: vi.fn() }, deps).hooks(cloud)

      try {
        await hooks.beforeSpecRun()
        process.stdout.write('spec output')

        expect(order).toEqual([])

        await hooks.afterSpecRun(spec('a.cy.ts'), resultFor('a.cy.ts'), {})

        expect(order).toEqual(['captured spec output', 'cloud upload'])
      } finally {
        capture?.mockRestore()
      }
    })

    it('prints the output held for its own spec when that spec throws before afterSpecRun', async () => {
      const stdout = fakeStdout({ hold: () => () => 'Running: a.cy.ts\n' })
      const hooks = startCoordinator({ specs: [spec('a.cy.ts')], workers: 1, bundle: vi.fn() }, fakeDeps({ stdout }).deps).hooks()

      expect(await hooks.beforeSpecRun()).toMatchObject({ spec: 'a.cy.ts' })
      expect(stdout.writeLive).not.toHaveBeenCalled()

      hooks.releaseOutput()

      expect(stdout.writeLive).toHaveBeenCalledWith('Running: a.cy.ts\n')
    })
  })

  describe('spawned workers', () => {
    const twoSpecs = [spec('a.cy.ts'), spec('b.cy.ts')]

    it('tells spawned workers the run started only once startRun is called', async () => {
      const { deps, workers } = fakeDeps()
      const coordinator = startCoordinator({ specs: twoSpecs, workers: 2, bundle: vi.fn() }, deps)
      const [worker] = workers

      worker.emit({ type: 'request', id: 0, name: 'awaitRunStart', params: {} })
      await nextTick()

      expect(worker.send).not.toHaveBeenCalled()

      coordinator.startRun()
      await nextTick()

      expect(worker.send).toHaveBeenCalledWith({ type: 'reply', id: 0, result: undefined })
    })

    it('gives recorded workers the same host id and the number of workers it started', () => {
      const { deps } = fakeDeps()

      // three workers asked for, but two specs only start two
      const coordinator = startCoordinator({ specs: twoSpecs, workers: 3, record: { hostId: HOST_ID }, bundle: vi.fn() }, deps)

      expect(coordinator.cloudWorker).toEqual({ count: 2, index: 0, hostId: HOST_ID })
      expect(deps.launchWorker).toHaveBeenCalledOnce()
      expect(deps.launchWorker).toHaveBeenCalledWith(1, { runAsNode: false, devServerPort: undefined, cloudWorkers: { count: 2, hostId: HOST_ID } })
    })

    it('has no Cloud details when not recording', () => {
      expect(startCoordinator({ specs: twoSpecs, workers: 2, bundle: vi.fn() }, fakeDeps().deps).cloudWorker).toBeUndefined()
    })

    it('disconnects spawned workers when the coordinator exits', () => {
      const onProcessExit = vi.fn<CoordinatorDeps['onProcessExit']>(() => () => {})
      const { deps, workers } = fakeDeps({ onProcessExit })

      startCoordinator({ specs: twoSpecs, workers: 2, bundle: vi.fn() }, deps)
      const [worker] = workers

      const [onExit] = onProcessExit.mock.calls[0]

      onExit()

      expect(worker.disconnect).toHaveBeenCalledOnce()
    })

    it('stops listening for the process exit once every worker has exited', async () => {
      const stopListening = vi.fn()
      const { deps, workers } = fakeDeps({ onProcessExit: vi.fn(() => stopListening) })
      const hooks = startCoordinator({ specs: twoSpecs, workers: 2, bundle: vi.fn() }, deps).hooks()
      const [worker] = workers

      worker.emit({ type: 'finished' })
      worker.exit({ code: 0, signal: null })
      await hooks.collectRuns([])

      expect(stopListening).toHaveBeenCalledOnce()
    })

    it('reports a worker that could not start and still collects the run', async () => {
      const stdout = fakeStdout()
      const { deps, workers } = fakeDeps({ stdout })
      const hooks = startCoordinator({ specs: twoSpecs, workers: 2, bundle: vi.fn() }, deps).hooks()
      const [worker] = workers

      worker.exit({ code: null, signal: null, startError: new Error('spawn EAGAIN') })

      await expect(hooks.collectRuns([])).resolves.toEqual([])
      expect(stdout.print).toHaveBeenCalledWith(expect.stringContaining('Worker 1 could not start (spawn EAGAIN); the other workers ran its share of the specs.'))
    })

    it('marks the spec a worker was running as failed when it exits mid-spec', async () => {
      const { deps, workers } = fakeDeps()
      const hooks = startCoordinator({ specs: twoSpecs, workers: 2, bundle: vi.fn() }, deps).hooks()
      const [worker] = workers

      worker.emit({ type: 'request', id: 0, name: 'claim', params: {} })
      await nextTick()
      worker.exit({ code: null, signal: 'SIGKILL' })

      expect(await hooks.collectRuns([])).toEqual([expect.objectContaining({ spec: spec('a.cy.ts'), stats: expect.objectContaining({ failures: 1 }) })])
    })

    it('prints a worker\'s spec output as one block', () => {
      const stdout = fakeStdout()
      const { deps, workers } = fakeDeps({ stdout })

      startCoordinator({ specs: twoSpecs, workers: 2, bundle: vi.fn() }, deps)
      const [worker] = workers

      worker.write('Running: b.cy.ts\n')
      worker.write(`  ✓ passes\n${SPEC_END_DELIMITER}`)

      expect(stdout.print).toHaveBeenCalledWith('Running: b.cy.ts\n  ✓ passes\n')
    })

    it('ignores a message type it does not know', () => {
      const { deps, workers } = fakeDeps()

      startCoordinator({ specs: twoSpecs, workers: 2, bundle: vi.fn() }, deps)
      const [worker] = workers

      // Safe because the test sends a message outside the protocol on purpose
      expect(() => worker.emit({ type: 'heartbeat' } as unknown as WorkerMessage)).not.toThrow()
    })

    it('replies to a failed bundle with an error that keeps the fields the spec controller reports', async () => {
      const bundle = vi.fn(async () => {
        throw Object.assign(new Error('Module not found'), { originalStack: 'at a.cy.ts:1', filePath: '/project/cypress/e2e/a.cy.ts' })
      })
      const { deps, workers } = fakeDeps()

      startCoordinator({ specs: twoSpecs, workers: 2, bundle }, deps)
      const [worker] = workers

      worker.emit({ type: 'request', id: 4, name: 'bundle', params: { filePath: '/project/cypress/e2e/a.cy.ts' } })
      await nextTick()

      expect(worker.send).toHaveBeenCalledWith({ type: 'reply', id: 4, error: expect.objectContaining({ message: 'Module not found', originalStack: 'at a.cy.ts:1', filePath: '/project/cypress/e2e/a.cy.ts' }) })
    })

    it('answers a worker\'s requests over the same protocol the worker\'s channel speaks', async () => {
      const { deps, workers } = fakeDeps()
      const coordinator = startCoordinator({ specs: twoSpecs, workers: 2, bundle: async (filePath) => `/tmp/cypress/bundles/${filePath.split('/').pop()}.js` }, deps)
      const [worker] = workers
      const { channel, sent } = fakeChannel()
      const coordinatorChannel = connectToCoordinator(channel)

      // carry each message across, as the IPC channel would
      channel.send.mockImplementation((message: WorkerMessage) => {
        sent.push(message)
        worker.emit(message)

        return true
      })

      worker.send.mockImplementation((reply) => channel.emit('message', reply))
      coordinator.startRun()

      const hooks = workerHooks({}, coordinatorChannel)

      expect(await hooks.beforeSpecRun()).toMatchObject({ spec: 'a.cy.ts', instanceId: '1' })
      expect(await bundleFromCoordinator(coordinatorChannel)('/project/cypress/e2e/a.cy.ts')).toBe('/tmp/cypress/bundles/a.cy.ts.js')
    })
  })

  describe('BlockPrinter', () => {
    it('prints blocks immediately, and in order after resume while paused', () => {
      const written: string[] = []
      const printer = new BlockPrinter((block) => written.push(block))

      printer.print('a')
      printer.pause()
      printer.print('b')
      printer.print('c')

      expect(written).toEqual(['a'])

      printer.resume()
      printer.print('d')

      expect(written).toEqual(['a', 'b', 'c', 'd'])
    })
  })

  describe('compileDevServerSpecs', () => {
    it('compiles every spec in the run once, whichever spec a worker asks for', async () => {
      const updateSpecs = vi.fn(async () => true)
      const specs = [spec('a.cy.tsx'), spec('b.cy.tsx'), spec('c.cy.tsx')]
      const coordinator = startCoordinator({ specs, workers: 1, bundle: vi.fn(), devServer: { port: 8080, updateSpecs } }, fakeDeps().deps)

      await coordinator.compileDevServerSpecs()
      await coordinator.compileDevServerSpecs()

      expect(updateSpecs).toHaveBeenCalledOnce()
      expect(updateSpecs).toHaveBeenCalledWith(specs, { neededForJustInTimeCompile: true })
    })

    it('sends the specs again when the plugins child never confirmed the last update', async () => {
      const updateSpecs = vi.fn(async () => false).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
      const coordinator = startCoordinator({ specs: [spec('a.cy.tsx')], workers: 1, bundle: vi.fn(), devServer: { port: 8080, updateSpecs } }, fakeDeps().deps)

      await coordinator.compileDevServerSpecs()
      await coordinator.compileDevServerSpecs()
      await coordinator.compileDevServerSpecs()

      expect(updateSpecs).toHaveBeenCalledTimes(2)
    })
  })

  describe('worker side', () => {
    it('has a spawned worker claim its first spec only after the coordinator starts the run', async () => {
      const { channel, sent, reply } = fakeChannel()
      const claim = workerHooks({}, connectToCoordinator(channel)).beforeSpecRun()

      expect(sent).toEqual([{ type: 'request', id: 0, name: 'awaitRunStart', params: {} }])

      reply({ type: 'reply', id: 0, result: undefined })
      await nextTick()

      expect(sent).toEqual([{ type: 'request', id: 0, name: 'awaitRunStart', params: {} }, { type: 'request', id: 1, name: 'claim', params: {} }])

      reply({ type: 'reply', id: 1, result: { spec: 'a.cy.ts' } })

      expect(await claim).toEqual({ spec: 'a.cy.ts' })
    })

    it('reports finishing and resolves once the message is sent, so the worker can exit right after', async () => {
      let sendCallback: (() => void) | undefined
      const send = vi.fn((message, handle, options, callback) => {
        sendCallback = callback

        return true
      })
      let resolved = false
      const endpoint: IpcEndpoint = { send, on: vi.fn() }
      const reported = reportWorkerFinished(connectToCoordinator(endpoint)).then(() => resolved = true)

      expect(send).toHaveBeenCalledWith({ type: 'finished' }, undefined, undefined, expect.any(Function))
      await Promise.resolve()
      expect(resolved).toBe(false)

      sendCallback!()
      await reported
      expect(resolved).toBe(true)
    })

    it('resolves each bundle request with the output path the coordinator replies with', async () => {
      const { channel, sent, reply } = fakeChannel()
      const bundle = bundleFromCoordinator(connectToCoordinator(channel))
      const specBundle = bundle('/project/cypress/e2e/a.cy.ts')
      const supportBundle = bundle('/project/cypress/support/e2e.ts')

      expect(sent).toEqual([
        { type: 'request', id: 0, name: 'bundle', params: { filePath: '/project/cypress/e2e/a.cy.ts' } },
        { type: 'request', id: 1, name: 'bundle', params: { filePath: '/project/cypress/support/e2e.ts' } },
      ])

      // Safe because the test sends a message outside the protocol on purpose
      channel.emit('message', { type: 'bundled', id: 0, outputPath: '/bundles/stale.js' } as unknown as CoordinatorMessage)
      reply({ type: 'reply', id: 1, result: '/bundles/support.js' })
      reply({ type: 'reply', id: 0, result: '/bundles/a.js' })

      expect(await specBundle).toBe('/bundles/a.js')
      expect(await supportBundle).toBe('/bundles/support.js')
    })

    it('rejects a failed bundle with an error that keeps the fields the spec controller reports', async () => {
      const { channel, reply } = fakeChannel()
      const result = bundleFromCoordinator(connectToCoordinator(channel))('/project/cypress/e2e/a.cy.ts')

      reply({ type: 'reply', id: 0, error: { message: 'Module not found', originalStack: 'at a.cy.ts:1', filePath: '/project/cypress/e2e/a.cy.ts' } })

      await expect(result).rejects.toMatchObject({ message: 'Module not found', originalStack: 'at a.cy.ts:1', filePath: '/project/cypress/e2e/a.cy.ts' })
    })

    it('sends just-in-time compile requests and resolves when the coordinator\'s dev server has compiled', async () => {
      const { channel, sent, reply } = fakeChannel()
      let updated = false
      const request = devServerSpecsToCoordinator(connectToCoordinator(channel))([spec('a.cy.tsx')], { neededForJustInTimeCompile: true }).then(() => updated = true)

      expect(sent).toEqual([{ type: 'request', id: 0, name: 'devServerSpecs', params: {} }])

      reply({ type: 'reply', id: 1, result: undefined })
      await nextTick()
      expect(updated).toBe(false)

      reply({ type: 'reply', id: 0, result: undefined })
      await request
      expect(updated).toBe(true)
    })

    it('leaves the full spec list to the coordinator, whose dev server already has it', async () => {
      const { channel, sent } = fakeChannel()

      await devServerSpecsToCoordinator(connectToCoordinator(channel))([spec('a.cy.tsx'), spec('b.cy.tsx')])

      expect(sent).toEqual([])
    })

    it('gives every client in a worker the same channel, so their request ids never collide', () => {
      const { channel } = fakeChannel()

      expect(connectToCoordinator(channel)).toBe(connectToCoordinator(channel))
    })

    it('fails a spec\'s afterSpecRun when its results cannot be sent to the coordinator', async () => {
      const { channel } = fakeChannel()
      const hooks = workerHooks({}, connectToCoordinator(channel), () => {})

      channel.send.mockImplementation(() => {
        throw new Error('could not be cloned')
      })

      await expect(hooks.afterSpecRun(spec('a.cy.ts'), resultFor('a.cy.ts'), {})).rejects.toThrow('could not be cloned')
    })

    it('refuses to start without an IPC channel to a coordinator', () => {
      expect(() => connectToCoordinator({ on: vi.fn() })).toThrow('A Cypress worker must be started by a coordinator with an IPC channel.')
    })
  })
})
