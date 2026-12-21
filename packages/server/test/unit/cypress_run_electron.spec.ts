// The SUT lazily bare-requires lib/util/args.ts, which only a ts require hook can resolve
import '@packages/ts/register'
import { EventEmitter } from 'events'
import Module, { createRequire } from 'module'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import cypress from '../../lib/cypress'
import { getCwd } from '../../lib/cwd'
import { toArray } from '../../lib/util/args'
import { GracefulExit } from '../../lib/util/graceful-exit'

const requireCjs = createRequire(import.meta.url)
const requireFromLib = createRequire(requireCjs.resolve('../../lib/cypress'))

// What `open()` rejects with when @packages/electron has no Electron build for the OS
const startError = new Error(`Unknown platform: 'aix'`)

class FakeElectronChild extends EventEmitter {
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  kill = vi.fn()
}

describe('lib/cypress runElectron, when it has to spawn Electron', () => {
  const open = vi.fn()
  const logException = vi.fn()
  let seededPaths: string[] = []
  let exitListenersBefore: NodeJS.ExitListener[] = []

  const seed = (specifier: string, moduleExports: unknown) => {
    const modulePath = requireFromLib.resolve(specifier)
    const seeded = new Module(modulePath)

    seeded.exports = moduleExports
    seeded.loaded = true
    requireCjs.cache[modulePath] = seeded
    seededPaths.push(modulePath)
  }

  const addedExitListeners = () => process.listeners('exit').filter((listener) => !exitListenersBefore.includes(listener))

  // Resolves once Electron's `close` is wired up, so a test can close it straight away
  const runWith = async (child: FakeElectronChild, mode: 'run' | 'smokeTest', options = {}) => {
    open.mockResolvedValue(child)

    const result = cypress.runElectron(mode, options)

    // One listener backs the graceful-exit step, the other settles the result
    await vi.waitFor(() => expect(child.listenerCount('close')).toBe(2))

    return { result }
  }

  beforeEach(() => {
    seed('@packages/electron', { open })
    seed('./errors', { logException })
    exitListenersBefore = process.listeners('exit')
    vi.spyOn(cypress, 'isCurrentlyRunningElectron').mockReturnValue(false)
    vi.spyOn(GracefulExit, 'addStep').mockReturnValue('wait-for-electron')
    vi.spyOn(GracefulExit, 'exitGracefully').mockResolvedValue(undefined)
  })

  afterEach(() => {
    seededPaths.forEach((modulePath) => delete requireCjs.cache[modulePath])
    seededPaths = []
    addedExitListeners().forEach((listener) => process.removeListener('exit', listener))
    vi.restoreAllMocks()
    open.mockReset()
    logException.mockReset()
  })

  describe('when Electron fails to start', () => {
    beforeEach(() => {
      open.mockRejectedValue(startError)
    })

    it('rejects, without leaving a graceful-exit step or exit handler behind', async () => {
      await expect(cypress.runElectron('run', {})).rejects.toBe(startError)

      expect(GracefulExit.addStep).not.toHaveBeenCalled()
      expect(addedExitListeners()).toHaveLength(0)
    })

    it('rejects when the CLI args cannot be built, without opening Electron', async () => {
      const argsError = new TypeError('Cannot convert undefined or null to object')

      seed('./util/args', {
        toArray: () => {
          throw argsError
        },
      })

      await expect(cypress.runElectron('run', {})).rejects.toBe(argsError)

      expect(open).not.toHaveBeenCalled()
    })

    it.each(['run', 'smokeTest', 'interactive'] as const)('logs the error and exits with 1 in %s mode', async (mode) => {
      await cypress.startInMode(mode, {})

      expect(logException).toHaveBeenCalledWith(startError)
      expect(GracefulExit.exitGracefully).toHaveBeenCalledWith(1)
    })
  })

  describe('once Electron has started', () => {
    it('opens Electron on the server entry point, with the options as CLI args', async () => {
      const child = new FakeElectronChild()
      const options = { project: '/home/jane-doe/projects/storefront', runProject: '/home/jane-doe/projects/storefront' }
      const { result } = await runWith(child, 'run', options)

      child.emit('close', 0, null)
      await result

      expect(open).toHaveBeenCalledWith(getCwd(), toArray(options))
    })

    it('settles only when Electron closes, with the failure count in run mode', async () => {
      const child = new FakeElectronChild()
      let settled = false
      const { result } = await runWith(child, 'run')

      void result.then(() => settled = true)
      await new Promise((resolve) => setImmediate(resolve))

      expect(settled).toBe(false)

      child.emit('close', 3, null)

      await expect(result).resolves.toEqual({ totalFailed: 3 })
    })

    it('resolves the bare exit code in smoke-test mode', async () => {
      const child = new FakeElectronChild()
      const { result } = await runWith(child, 'smokeTest')

      child.emit('close', 0, null)

      await expect(result).resolves.toBe(0)
    })

    it('reports Electron closing on a signal as a failure', async () => {
      const child = new FakeElectronChild()
      const { result } = await runWith(child, 'run')

      child.emit('close', null, 'SIGTERM')

      await expect(result).resolves.toEqual({ totalFailed: 1 })
    })

    it('resolves 0 when Electron closes with neither an exit code nor a signal', async () => {
      const child = new FakeElectronChild()
      const { result } = await runWith(child, 'smokeTest')

      child.emit('close', null, null)

      await expect(result).resolves.toBe(0)
    })

    it('adds a graceful-exit step that waits for Electron to close', async () => {
      const child = new FakeElectronChild()
      const { result } = await runWith(child, 'run')

      const [step, stepName, timeoutMs] = vi.mocked(GracefulExit.addStep).mock.calls[0]
      let stepDone = false

      void Promise.resolve(step(130)).then(() => stepDone = true)
      await new Promise((resolve) => setImmediate(resolve))

      expect(stepName).toBe('wait for Electron to exit')
      expect(timeoutMs).toEqual(expect.any(Number))
      expect(stepDone).toBe(false)

      child.emit('close', 0, null)
      await result

      expect(stepDone).toBe(true)
    })

    it('sends SIGTERM to Electron if this process exits while it is still running', async () => {
      const child = new FakeElectronChild()

      await runWith(child, 'run')

      addedExitListeners()[0](0)

      expect(child.kill).toHaveBeenCalledWith('SIGTERM')
    })

    it('leaves Electron alone on exit once it has exited', async () => {
      const child = new FakeElectronChild()

      await runWith(child, 'run')

      child.exitCode = 0
      addedExitListeners()[0](0)

      expect(child.kill).not.toHaveBeenCalled()
    })
  })
})

describe('lib/cypress startInMode in interactive mode, inside Electron', () => {
  const modeError = new Error('Interactive mode failed to open /home/jane-doe/projects/storefront')
  const logException = vi.fn()
  const errorsPath = requireFromLib.resolve('./errors')
  const modesPath = requireFromLib.resolve('./modes')

  const seed = (modulePath: string, moduleExports: unknown) => {
    const seeded = new Module(modulePath)

    seeded.exports = moduleExports
    seeded.loaded = true
    requireCjs.cache[modulePath] = seeded
  }

  beforeEach(() => {
    seed(errorsPath, { logException })
    seed(modesPath, vi.fn().mockRejectedValue(modeError))
    vi.spyOn(cypress, 'isCurrentlyRunningElectron').mockReturnValue(true)
    vi.spyOn(GracefulExit, 'exitGracefully').mockResolvedValue(undefined)
  })

  afterEach(() => {
    delete requireCjs.cache[errorsPath]
    delete requireCjs.cache[modesPath]
    vi.restoreAllMocks()
    logException.mockReset()
  })

  it('rejects with the mode\'s error for the server entry point to report, without logging it as an exception', async () => {
    await expect(cypress.startInMode('interactive', { invokedFromCli: true })).rejects.toBe(modeError)

    expect(logException).not.toHaveBeenCalled()
    expect(GracefulExit.exitGracefully).not.toHaveBeenCalled()
  })
})
