import EventEmitter from 'events'
import { createRequire } from 'module'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import cypress from '../../lib/cypress'
import * as argsUtil from '../../lib/util/args'
import { getCwd } from '../../lib/cwd'
import { GracefulExit } from '../../lib/util/graceful-exit'

// runElectron and exitErr load these with bare `require()`s, which bypass vite's
// module graph, so seed the require cache with the instances this spec controls.
const requireCjs = createRequire(import.meta.url)
const requireFromLib = createRequire(requireCjs.resolve('../../lib/cypress'))
const electronPath = requireFromLib.resolve('@packages/electron')
const argsPath = requireFromLib.resolve('./util/args')
const errorsPath = requireFromLib.resolve('./errors')

class FakeElectronChild extends EventEmitter {
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  kill = vi.fn()

  close (exitCode: number | null, signal: NodeJS.Signals | null = null) {
    this.exitCode = exitCode
    this.signalCode = signal
    this.emit('close', exitCode, signal)
  }
}

describe('lib/cypress', () => {
  const open = vi.fn()
  const logException = vi.fn()
  let child: FakeElectronChild
  let processExitHandlers: (() => void)[]

  beforeEach(() => {
    child = new FakeElectronChild()
    open.mockResolvedValue(child)
    logException.mockResolvedValue(undefined)

    requireCjs.cache[electronPath] = { exports: { open }, loaded: true } as unknown as NodeModule
    requireCjs.cache[argsPath] = { exports: argsUtil, loaded: true } as unknown as NodeModule
    requireCjs.cache[errorsPath] = { exports: { logException }, loaded: true } as unknown as NodeModule

    vi.spyOn(cypress, 'isCurrentlyRunningElectron').mockReturnValue(false)
    vi.spyOn(GracefulExit, 'addStep').mockReturnValue('electron-step')
    vi.spyOn(GracefulExit, 'exitGracefully').mockResolvedValue(undefined)

    // A real 'exit' listener would outlive the test on the worker's process, and emitting 'exit' to run it would run
    // every other listener too, so capture runElectron's handler and call it directly
    processExitHandlers = []
    const originalOnce = process.once.bind(process)

    vi.spyOn(process, 'once').mockImplementation(((event: string | symbol, listener: (...args: any[]) => void) => {
      if (event === 'exit') {
        processExitHandlers.push(listener)

        return process
      }

      return originalOnce(event, listener)
    }) as typeof process.once)
  })

  afterEach(() => {
    delete requireCjs.cache[electronPath]
    delete requireCjs.cache[argsPath]
    delete requireCjs.cache[errorsPath]
    open.mockReset()
    logException.mockReset()
    vi.restoreAllMocks()
  })

  // Resolves once open() has returned the child and runElectron has wired its listeners
  const electronStarted = () => vi.waitFor(() => expect(child.listenerCount('close')).toBe(2))

  describe('.runElectron when not already running in Electron', () => {
    it('opens Electron from the server directory with the options as CLI args', async () => {
      const options = { project: '/home/jane-doe/projects/storefront', runProject: '/home/jane-doe/projects/storefront' }
      const result = cypress.runElectron('run', options)

      await electronStarted()
      child.close(0)
      await result

      expect(open).toHaveBeenCalledExactlyOnceWith(getCwd(), argsUtil.toArray(options))
    })

    it('stays pending until Electron closes, then resolves its exit code as the failure count', async () => {
      const settled = vi.fn()
      const result = cypress.runElectron('run', {})

      result.then(settled)
      await electronStarted()
      await Promise.resolve()

      expect(settled).not.toHaveBeenCalled()

      child.close(3)

      await expect(result).resolves.toEqual({ totalFailed: 3 })
    })

    it.each([
      ['the bare exit code in smokeTest mode', 'smokeTest', 0, null, 0],
      ['1 when Electron is closed by a signal', 'run', null, 'SIGKILL', { totalFailed: 1 }],
      ['0 when Electron closes with neither an exit code nor a signal', 'smokeTest', null, null, 0],
    ] as const)('resolves %s', async (_outcome, mode, exitCode, signal, expected) => {
      const result = cypress.runElectron(mode, {})

      await electronStarted()
      child.close(exitCode, signal)

      await expect(result).resolves.toEqual(expected)
    })

    it('rejects when Electron fails to open', async () => {
      const err = new Error('spawn /home/jane-doe/.cache/Cypress/Cypress ENOENT')

      open.mockRejectedValue(err)

      await expect(cypress.runElectron('run', {})).rejects.toBe(err)
      expect(GracefulExit.addStep).not.toHaveBeenCalled()
      expect(processExitHandlers).toHaveLength(0)
    })

    it('rejects when the CLI args cannot be built, without opening Electron', async () => {
      const err = new TypeError('Cannot convert undefined or null to object')

      vi.spyOn(argsUtil, 'toArray').mockImplementation(() => {
        throw err
      })

      await expect(cypress.runElectron('run', {})).rejects.toBe(err)
      expect(open).not.toHaveBeenCalled()
    })

    it('adds a graceful exit step that waits for Electron to close', async () => {
      const result = cypress.runElectron('run', {})

      await electronStarted()

      expect(GracefulExit.addStep).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 'wait for Electron to exit', expect.any(Number))

      const step = vi.mocked(GracefulExit.addStep).mock.calls[0][0]
      const stepDone = vi.fn()

      Promise.resolve(step(0)).then(stepDone)
      await Promise.resolve()

      expect(stepDone).not.toHaveBeenCalled()

      child.close(0)
      await result

      await vi.waitFor(() => expect(stepDone).toHaveBeenCalled())
    })

    it('sends SIGTERM to Electron if this process exits while Electron is still running', async () => {
      const result = cypress.runElectron('run', {})

      await electronStarted()

      expect(processExitHandlers).toHaveLength(1)

      processExitHandlers[0]()

      expect(child.kill).toHaveBeenCalledExactlyOnceWith('SIGTERM')

      child.close(0)
      await result
    })

    it('does not signal Electron on process exit once Electron has already exited', async () => {
      const result = cypress.runElectron('run', {})

      await electronStarted()
      child.close(0)
      await result

      processExitHandlers[0]()

      expect(child.kill).not.toHaveBeenCalled()
    })
  })

  describe('.startInMode when Electron fails to start', () => {
    const err = new Error('spawn /home/jane-doe/.cache/Cypress/Cypress ENOENT')

    beforeEach(() => {
      open.mockRejectedValue(err)
    })

    it.each(['run', 'smokeTest', 'interactive'] as const)('logs the error and exits with code 1 in %s mode', async (mode) => {
      await cypress.startInMode(mode, {})

      expect(logException).toHaveBeenCalledExactlyOnceWith(err)
      expect(GracefulExit.exitGracefully).toHaveBeenCalledExactlyOnceWith(1)
    })
  })

  describe('.startInMode in interactive mode inside Electron', () => {
    const modesPath = requireFromLib.resolve('./modes')

    afterEach(() => {
      delete requireCjs.cache[modesPath]
    })

    it('rejects with the mode\'s error for the entry point to report, without logging it as an exception', async () => {
      const err = new Error('Interactive mode failed to open /home/jane-doe/projects/storefront')

      requireCjs.cache[modesPath] = { exports: vi.fn().mockRejectedValue(err), loaded: true } as unknown as NodeModule
      vi.mocked(cypress.isCurrentlyRunningElectron).mockReturnValue(true)

      await expect(cypress.startInMode('interactive', { invokedFromCli: true })).rejects.toBe(err)
      expect(logException).not.toHaveBeenCalled()
      expect(GracefulExit.exitGracefully).not.toHaveBeenCalled()
    })
  })
})
