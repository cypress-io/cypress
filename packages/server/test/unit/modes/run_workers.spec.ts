import os from 'os'
import { EventEmitter } from 'events'
import path from 'path'
import fs from 'fs/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BlockPrinter,
  bundleFromCoordinator,
  devServerSpecsToCoordinator,
  holdStdout,
  reportWorkerFinished,
  startCoordinator,
  orderByDuration,
  parseShard,
  readSpecDurations,
  shardSpecs,
  writeSpecDurations,
  resolveWorkerCount,
  SPEC_END_DELIMITER,
  SpecOutputBuffer,
  SpecQueue,
  workerArgv,
  workerEnv,
  workerExitNotice,
  workerSpawnArgs,
} from '../../../lib/modes/run-workers'
import type { RunResult } from '../../../lib/modes/results'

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

    it('joins recorded workers to the same parallel Cloud run', () => {
      expect(workerArgv(['--run-project', '/p', '--record', '--key', 'k', '--parallel', '--ci-build-id', 'from-cli', '--workers=2'], 1, { ciBuildId: 'local-123' }))
      .toEqual(['--run-project', '/p', '--record', '--key', 'k', '--parallel', '--ci-build-id', 'local-123', '--worker-index', '1', '--port', '0'])
    })

    it('leaves the build id to CI detection when there is none to share', () => {
      expect(workerArgv(['--record'], 1, {})).toEqual(['--record', '--parallel', '--worker-index', '1', '--port', '0'])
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
      const env = workerEnv({ PATH: '/bin', ELECTRON_RUN_AS_NODE: '1', CYPRESS_REMOTE_DEBUGGING_PORT: '9222', FORCE_COLOR: '0' }, 2, true)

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

  describe('spec durations', () => {
    it('claims specs longest first, with specs that have no recorded duration before them', () => {
      const specs = [spec('fast.cy.ts'), spec('new.cy.ts'), spec('slow.cy.ts')]
      const queue = new SpecQueue(specs, { 'fast.cy.ts': 100, 'slow.cy.ts': 5000 })

      expect([queue.claim(0), queue.claim(0), queue.claim(0)].map((claim) => claim.spec)).toEqual(['new.cy.ts', 'slow.cy.ts', 'fast.cy.ts'])
    })

    it('keeps the resolved order when no durations are recorded', () => {
      expect(orderByDuration([spec('b.cy.ts'), spec('a.cy.ts')], {}).map((s) => s.relative)).toEqual(['b.cy.ts', 'a.cy.ts'])
    })

    const ran = (relative: string, wallClockDuration: number) => ({ spec: spec(relative), tests: [{}], stats: { wallClockDuration } }) as unknown as RunResult
    const durationsFile = async () => path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'cy-durations-')), 'spec-durations.json')

    it('round-trips durations, keeping earlier entries and skipping specs whose tests never ran', async () => {
      const file = await durationsFile()
      const crashed = { spec: spec('b.cy.ts'), tests: [], stats: { wallClockDuration: 0 } } as unknown as RunResult

      expect(await readSpecDurations(file)).toEqual({})

      await writeSpecDurations(file, { 'b.cy.ts': 900, 'old.cy.ts': 10 }, [ran('a.cy.ts', 1200), crashed])

      expect(await readSpecDurations(file)).toEqual({ 'a.cy.ts': 1200, 'b.cy.ts': 900, 'old.cy.ts': 10 })
    })

    it('drops entries that are not a time, and reads anything but an object as empty', async () => {
      const file = await durationsFile()

      await fs.writeFile(file, JSON.stringify({ 'a.cy.ts': 1200, 'b.cy.ts': '900', 'c.cy.ts': null, 'd.cy.ts': -5 }))
      expect(await readSpecDurations(file)).toEqual({ 'a.cy.ts': 1200 })

      for (const contents of ['null', '[1200]', '1200']) {
        await fs.writeFile(file, contents)
        expect(await readSpecDurations(file)).toEqual({})
      }
    })

    it('does not create a missing folder for the file', async () => {
      const file = path.join(path.dirname(await durationsFile()), 'missing', 'spec-durations.json')

      await writeSpecDurations(file, {}, [ran('a.cy.ts', 1000)])

      await expect(fs.stat(path.dirname(file))).rejects.toThrow()
    })

    it('writes sorted, pretty-printed keys with forward slashes', async () => {
      const file = await durationsFile()

      await writeSpecDurations(file, {}, [ran('cypress\\e2e\\b.cy.ts', 2000), ran('cypress/e2e/a.cy.ts', 1000)])

      expect(await fs.readFile(file, 'utf8')).toBe('{\n  "cypress/e2e/a.cy.ts": 1000,\n  "cypress/e2e/b.cy.ts": 2000\n}\n')
    })

    it('leaves the file alone when no spec\'s time changed by more than 10%', async () => {
      const file = await durationsFile()

      await writeSpecDurations(file, { 'a.cy.ts': 1000 }, [ran('a.cy.ts', 1100)])
      await expect(fs.readFile(file, 'utf8')).rejects.toThrow()

      await writeSpecDurations(file, { 'a.cy.ts': 1000 }, [ran('a.cy.ts', 1101)])
      expect(await readSpecDurations(file)).toEqual({ 'a.cy.ts': 1101 })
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
    const allShards = (specs, total: number, durations = {}) => {
      return Array.from({ length: total }, (_, i) => names(shardSpecs(specs, { index: i + 1, total }, durations)))
    }

    it('puts every spec in exactly one shard', () => {
      const specs = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => spec(`${name}.cy.ts`))
      const shards = allShards(specs, 3, { 'c.cy.ts': 9000, 'f.cy.ts': 50 })

      expect(shards.flat().sort()).toEqual(names(specs))
    })

    it('splits evenly by count, in path order, when no durations are recorded', () => {
      const specs = ['d', 'b', 'a', 'c', 'e'].map((name) => spec(`${name}.cy.ts`))

      expect(allShards(specs, 2)).toEqual([['a.cy.ts', 'c.cy.ts', 'e.cy.ts'], ['b.cy.ts', 'd.cy.ts']])
    })

    it('balances the shards by recorded time', () => {
      const specs = [spec('long.cy.ts'), spec('mid.cy.ts'), spec('short-1.cy.ts'), spec('short-2.cy.ts')]
      const durations = { 'long.cy.ts': 6000, 'mid.cy.ts': 3000, 'short-1.cy.ts': 2000, 'short-2.cy.ts': 1000 }

      expect(allShards(specs, 2, durations)).toEqual([['long.cy.ts'], ['mid.cy.ts', 'short-1.cy.ts', 'short-2.cy.ts']])
    })

    it('counts a spec with no recorded time as the average of the known times', () => {
      const specs = [spec('a.cy.ts'), spec('b.cy.ts'), spec('new.cy.ts')]

      expect(allShards(specs, 2, { 'a.cy.ts': 1000, 'b.cy.ts': 3000 })).toEqual([['b.cy.ts'], ['new.cy.ts', 'a.cy.ts']])
    })

    it('matches durations recorded with forward slashes to Windows paths', () => {
      const specs = [spec('e2e\\long.cy.ts'), spec('e2e\\a.cy.ts'), spec('e2e\\b.cy.ts')]

      expect(allShards(specs, 2, { 'e2e/long.cy.ts': 5000, 'e2e/a.cy.ts': 1000, 'e2e/b.cy.ts': 1000 })[0]).toEqual(['e2e\\long.cy.ts'])
    })

    it('splits the same way whatever order the specs are found in', () => {
      const specs = ['a', 'b', 'c', 'd'].map((name) => spec(`${name}.cy.ts`))

      expect(allShards([...specs].reverse(), 3)).toEqual(allShards(specs, 3))
    })

    it('leaves the shards beyond the number of specs empty', () => {
      expect(allShards([spec('a.cy.ts')], 3)).toEqual([['a.cy.ts'], [], []])
    })

    it('handles a total far larger than the spec count', () => {
      const specs = [spec('a.cy.ts'), spec('b.cy.ts')]

      expect(names(shardSpecs(specs, { index: 2, total: 1_000_000 }, {}))).toEqual(['b.cy.ts'])
      expect(shardSpecs(specs, { index: 1_000_000, total: 1_000_000 }, {})).toEqual([])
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
      let capture: ReturnType<typeof vi.spyOn> | undefined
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
      const coordinator = startCoordinator({ specs: [spec('a.cy.ts')], workers: 1, record: {}, bundle: vi.fn(), write: () => {} })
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
      const updateSpecs = vi.fn()
      const specs = [spec('a.cy.tsx'), spec('b.cy.tsx'), spec('c.cy.tsx')]
      const coordinator = startCoordinator({ specs, workers: 1, bundle: vi.fn(), devServer: { port: 8080, updateSpecs }, write: () => {} })

      await coordinator.compileDevServerSpecs()
      await coordinator.compileDevServerSpecs()

      expect(updateSpecs).toHaveBeenCalledOnce()
      expect(updateSpecs).toHaveBeenCalledWith(specs, { neededForJustInTimeCompile: true })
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
