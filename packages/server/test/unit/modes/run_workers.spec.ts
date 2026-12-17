import { EventEmitter } from 'events'
import { spawn } from 'child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { BlockPrinter, holdStdout, SpecOutputBuffer } from '../../../lib/modes/run-workers/output'
import { SPEC_END_DELIMITER } from '../../../lib/modes/run-workers/protocol'
import { parseShard, resolveWorkerCount, shardSpecs } from '../../../lib/modes/run-workers/sharding'
import { runTimes } from '../../../lib/modes/run-workers/run-times'
import { SpecQueue } from '../../../lib/modes/run-workers/spec-queue'
import { cloudWorkerFromEnv, workerArgv, workerEnv, workerSpawnArgs } from '../../../lib/modes/run-workers/worker-launch'
import { startCoordinator, workerExitNotice } from '../../../lib/modes/run-workers/coordinator'
import { bundleFromCoordinator, devServerSpecsToCoordinator, reportWorkerFinished, workerHooks } from '../../../lib/modes/run-workers/worker'
import type { RunResult } from '../../../lib/modes/results'

vi.mock('child_process', async (importOriginal) => ({ ...await importOriginal<typeof import('child_process')>(), spawn: vi.fn() }))

const spec = (relative: string) => ({ relative, absolute: `/project/${relative}`, name: relative }) as any

const resultFor = (relative: string, failures = 0) => ({ spec: spec(relative), stats: { failures } }) as unknown as RunResult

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

  describe('reportWorkerFinished', () => {
    it('resolves once the message is sent, so the worker can exit right after', async () => {
      let sendCallback: (() => void) | undefined
      const send = vi.fn((message, handle, options, callback) => {
        sendCallback = callback

        return true
      })
      let resolved = false
      const reported = reportWorkerFinished({ send } as any).then(() => resolved = true)

      expect(send).toHaveBeenCalledWith({ type: 'finished' }, undefined, undefined, expect.any(Function))
      await Promise.resolve()
      expect(resolved).toBe(false)

      sendCallback!()
      await reported
      expect(resolved).toBe(true)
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
  })

  describe('coordinator hooks when recording', () => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('takes specs from Cloud and writes held spec output where record mode captures it before Cloud uploads', async () => {
      const order: string[] = []
      const cloudClaims = [{ spec: 'a.cy.ts', claimedInstances: 1, totalInstances: 1, estimated: 100, instanceId: 'cloud-1' }, { spec: null, claimedInstances: 1, totalInstances: 1, estimated: null, instanceId: null }]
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
      const coordinator = startCoordinator({ specs: [spec('a.cy.ts')], workers: 1, record: { hostId: '8c1f4b2e-6d3a-4f7e-9b25-0e4a7d9c3f61' }, bundle: vi.fn(), write: () => {} })
      const hooks = coordinator.hooks(cloud)

      expect(await hooks.beforeSpecRun()).toMatchObject({ spec: 'a.cy.ts', instanceId: 'cloud-1' })

      process.stdout.write('spec output')

      expect(order).toEqual([])

      await hooks.afterSpecRun(spec('a.cy.ts'), resultFor('a.cy.ts'), {})

      expect(order).toEqual(['captured spec output', 'cloud upload'])
      expect(cloud.afterSpecRun).toHaveBeenCalledWith(spec('a.cy.ts'), resultFor('a.cy.ts'), {})

      expect(await hooks.beforeSpecRun()).toMatchObject({ spec: null })
      capture?.mockRestore()

      expect((await hooks.collectRuns([])).map((run) => run.spec.relative)).toEqual(['a.cy.ts'])
    })
  })

  describe('spawned workers', () => {
    let processOnce: MockInstance<typeof process.once>

    beforeEach(() => {
      // the coordinator kills its workers on the test process's own exit otherwise
      processOnce = vi.spyOn(process, 'once').mockReturnValue(process)
    })

    afterEach(() => {
      processOnce.mockRestore()
      vi.mocked(spawn).mockReset()
    })

    it('tells spawned workers the run started only once startRun is called', async () => {
      const child = Object.assign(new EventEmitter(), { connected: true, exitCode: null, send: vi.fn(), kill: vi.fn(), stdout: Object.assign(new EventEmitter(), { setEncoding: vi.fn() }) })

      vi.mocked(spawn).mockReturnValue(child as any)

      const coordinator = startCoordinator({ specs: [spec('a.cy.ts'), spec('b.cy.ts')], workers: 2, bundle: vi.fn(), write: () => {} })

      child.emit('message', { type: 'awaitRunStart' })
      await new Promise((resolve) => setImmediate(resolve))

      expect(child.send).not.toHaveBeenCalled()

      coordinator.startRun()
      await new Promise((resolve) => setImmediate(resolve))

      expect(child.send).toHaveBeenCalledWith({ type: 'runStarted' })
    })

    it('gives recorded workers the same host id and the number of workers it started', () => {
      const child = Object.assign(new EventEmitter(), { connected: true, exitCode: null, send: vi.fn(), kill: vi.fn(), stdout: Object.assign(new EventEmitter(), { setEncoding: vi.fn() }) })

      vi.mocked(spawn).mockReturnValue(child as any)

      // three workers asked for, but two specs only start two
      const coordinator = startCoordinator({ specs: [spec('a.cy.ts'), spec('b.cy.ts')], workers: 3, record: { hostId: '8c1f4b2e-6d3a-4f7e-9b25-0e4a7d9c3f61' }, bundle: vi.fn(), write: () => {} })

      expect(coordinator.cloudWorker).toEqual({ count: 2, index: 0, hostId: '8c1f4b2e-6d3a-4f7e-9b25-0e4a7d9c3f61' })
      expect(vi.mocked(spawn).mock.calls[0][2]!.env).toMatchObject({
        CYPRESS_WORKER_INDEX: '1',
        CYPRESS_INTERNAL_WORKER_COUNT: '2',
        CYPRESS_INTERNAL_WORKER_HOST_ID: '8c1f4b2e-6d3a-4f7e-9b25-0e4a7d9c3f61',
      })
    })

    it('has no Cloud details when not recording', () => {
      vi.mocked(spawn).mockReturnValue(Object.assign(new EventEmitter(), { connected: true, exitCode: null, send: vi.fn(), kill: vi.fn(), stdout: Object.assign(new EventEmitter(), { setEncoding: vi.fn() }) }) as any)

      expect(startCoordinator({ specs: [spec('a.cy.ts'), spec('b.cy.ts')], workers: 2, bundle: vi.fn(), write: () => {} }).cloudWorker).toBeUndefined()
    })

    it('disconnects spawned workers on exit so they tear down instead of being killed', () => {
      const child = Object.assign(new EventEmitter(), { connected: true, exitCode: null, send: vi.fn(), kill: vi.fn(), disconnect: vi.fn(), stdout: Object.assign(new EventEmitter(), { setEncoding: vi.fn() }) })

      vi.mocked(spawn).mockReturnValue(child as any)
      startCoordinator({ specs: [spec('a.cy.ts'), spec('b.cy.ts')], workers: 2, bundle: vi.fn(), write: () => {} })

      const onExit = processOnce.mock.calls.find(([event]) => event === 'exit')![1] as () => void

      onExit()

      expect(child.disconnect).toHaveBeenCalledOnce()
      expect(child.kill).not.toHaveBeenCalled()
    })

    it('reports a worker that could not start and still collects the run', async () => {
      const child = Object.assign(new EventEmitter(), { connected: false, exitCode: null, pid: undefined, send: vi.fn(), kill: vi.fn(), stdout: Object.assign(new EventEmitter(), { setEncoding: vi.fn() }) })
      const printed: string[] = []

      vi.mocked(spawn).mockReturnValue(child as any)

      const hooks = startCoordinator({ specs: [spec('a.cy.ts'), spec('b.cy.ts')], workers: 2, bundle: vi.fn(), write: (s) => printed.push(s) }).hooks()

      child.emit('error', Object.assign(new Error('spawn EAGAIN'), { code: 'EAGAIN' }))

      await expect(hooks.collectRuns([])).resolves.toEqual([])
      expect(printed.join('')).toContain('Worker 1 could not start (spawn EAGAIN); the other workers ran its share of the specs.')
    })

    it('does not reply to a worker whose IPC channel closed while its bundle was building', async () => {
      const child = Object.assign(new EventEmitter(), { connected: true, exitCode: null, send: vi.fn(), kill: vi.fn(), stdout: Object.assign(new EventEmitter(), { setEncoding: vi.fn() }) })
      let finishBundle!: (outputPath: string) => void
      const bundle = vi.fn(() => new Promise<string>((resolve) => finishBundle = resolve))

      vi.mocked(spawn).mockReturnValue(child as any)
      startCoordinator({ specs: [spec('a.cy.ts'), spec('b.cy.ts')], workers: 2, bundle, write: () => {} })

      child.emit('message', { type: 'bundle', id: 1, filePath: '/projects/storefront/cypress/e2e/a.cy.ts' })
      child.connected = false
      child.emit('message', { type: 'claim' })
      finishBundle('/tmp/cypress/bundles/a.cy.ts.js')
      await new Promise((resolve) => setImmediate(resolve))

      expect(child.send).not.toHaveBeenCalled()
    })

    it('prints the output held for its own spec when that spec throws before afterSpecRun', async () => {
      const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
      const hooks = startCoordinator({ specs: [spec('a.cy.ts')], workers: 1, bundle: vi.fn(), write: () => {} }).hooks()

      try {
        expect(await hooks.beforeSpecRun()).toMatchObject({ spec: 'a.cy.ts' })

        process.stdout.write('Running: a.cy.ts\n')
        expect(write).not.toHaveBeenCalled()

        hooks.releaseOutput()

        expect(write).toHaveBeenCalledWith('Running: a.cy.ts\n')
        expect(process.stdout.write).toBe(write)
      } finally {
        write.mockRestore()
      }
    })

    it('has a spawned worker claim its first spec only after the coordinator starts the run', async () => {
      const sent: any[] = []
      const channel = Object.assign(new EventEmitter(), { send: (message: any) => sent.push(message) > 0 })
      const claim = workerHooks({}, channel as any).beforeSpecRun()

      expect(sent).toEqual([{ type: 'awaitRunStart' }])

      channel.emit('message', { type: 'runStarted' })
      await new Promise((resolve) => setImmediate(resolve))

      expect(sent).toEqual([{ type: 'awaitRunStart' }, { type: 'claim' }])

      channel.emit('message', { type: 'claimed', claim: { spec: 'a.cy.ts' } })

      expect(await claim).toEqual({ spec: 'a.cy.ts' })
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

  describe('bundleFromCoordinator', () => {
    let sent: any[]
    let channel: EventEmitter & { send: (message: any) => boolean }

    beforeEach(() => {
      sent = []
      channel = Object.assign(new EventEmitter(), { send: (message: any) => sent.push(message) > 0 })
    })

    it('resolves each request with the output path the coordinator replies with', async () => {
      const bundle = bundleFromCoordinator(channel as any)
      const spec = bundle('/project/cypress/e2e/a.cy.ts')
      const support = bundle('/project/cypress/support/e2e.ts')

      expect(sent).toEqual([
        { type: 'bundle', id: 0, filePath: '/project/cypress/e2e/a.cy.ts' },
        { type: 'bundle', id: 1, filePath: '/project/cypress/support/e2e.ts' },
      ])

      channel.emit('message', { type: 'claimed', claim: {} })
      channel.emit('message', { type: 'bundled', id: 1, outputPath: '/bundles/support.js' })
      channel.emit('message', { type: 'bundled', id: 0, outputPath: '/bundles/a.js' })

      expect(await spec).toBe('/bundles/a.js')
      expect(await support).toBe('/bundles/support.js')
    })

    it('rejects with an error that keeps the fields the spec controller reports', async () => {
      const bundle = bundleFromCoordinator(channel as any)
      const result = bundle('/project/cypress/e2e/a.cy.ts')

      channel.emit('message', { type: 'bundleError', id: 0, error: { message: 'Module not found', originalStack: 'at a.cy.ts:1', filePath: '/project/cypress/e2e/a.cy.ts' } })

      await expect(result).rejects.toMatchObject({ message: 'Module not found', originalStack: 'at a.cy.ts:1', filePath: '/project/cypress/e2e/a.cy.ts' })
    })
  })

  describe('compileDevServerSpecs', () => {
    it('compiles every spec in the run once, whichever spec a worker asks for', async () => {
      const updateSpecs = vi.fn(async () => true)
      const specs = [spec('a.cy.tsx'), spec('b.cy.tsx'), spec('c.cy.tsx')]
      const coordinator = startCoordinator({ specs, workers: 1, bundle: vi.fn(), devServer: { port: 8080, updateSpecs }, write: () => {} })

      await coordinator.compileDevServerSpecs()
      await coordinator.compileDevServerSpecs()

      expect(updateSpecs).toHaveBeenCalledOnce()
      expect(updateSpecs).toHaveBeenCalledWith(specs, { neededForJustInTimeCompile: true })
    })

    it('sends the specs again when the plugins child never confirmed the last update', async () => {
      const updateSpecs = vi.fn(async () => false).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
      const coordinator = startCoordinator({ specs: [spec('a.cy.tsx')], workers: 1, bundle: vi.fn(), devServer: { port: 8080, updateSpecs }, write: () => {} })

      await coordinator.compileDevServerSpecs()
      await coordinator.compileDevServerSpecs()
      await coordinator.compileDevServerSpecs()

      expect(updateSpecs).toHaveBeenCalledTimes(2)
    })
  })

  describe('devServerSpecsToCoordinator', () => {
    let sent: any[]
    let channel: EventEmitter & { send: (message: any) => boolean }

    beforeEach(() => {
      sent = []
      channel = Object.assign(new EventEmitter(), { send: (message: any) => sent.push(message) > 0 })
    })

    it('sends just-in-time compile requests and resolves when the coordinator\'s dev server has compiled', async () => {
      const updateSpecs = devServerSpecsToCoordinator(channel as any)
      let updated = false
      const request = updateSpecs([spec('a.cy.tsx')], { neededForJustInTimeCompile: true }).then(() => updated = true)

      expect(sent).toEqual([{ type: 'devServerSpecs', id: 0 }])

      channel.emit('message', { type: 'bundled', id: 0, outputPath: '/bundles/a.js' })
      await Promise.resolve()
      expect(updated).toBe(false)

      channel.emit('message', { type: 'devServerSpecsUpdated', id: 0 })
      await request
      expect(updated).toBe(true)
    })

    it('leaves the full spec list to the coordinator, whose dev server already has it', async () => {
      await devServerSpecsToCoordinator(channel as any)([spec('a.cy.tsx'), spec('b.cy.tsx')])

      expect(sent).toEqual([])
    })
  })
})
