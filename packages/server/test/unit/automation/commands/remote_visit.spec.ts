import { describe, it, expect, vi } from 'vitest'
import { CY_IN_AUT_ERROR_NAME } from '@packages/types'
import vm from 'vm'
import type { Protocol } from 'devtools-protocol'
import type { SendDebuggerCommand } from '../../../../lib/browsers/cdp-protocol/cdp_automation'
import { RemoteVisit, beforeLoadScript, onLoadExpression } from '../../../../lib/automation/commands/remote_visit'
import { cdpUncaughtException } from '../../../../lib/automation/commands/remote_errors'

const createWindow = (name: string) => {
  const win = vm.createContext({ name })

  vm.runInContext('globalThis.window = globalThis', win)

  return win
}

describe('remote visit callbacks', () => {
  const callbacks = {
    token: 'visit-1',
    args: { value: 'from the test' },
    onBeforeLoad: 'Object.values({ onBeforeLoad (win, args) { win.preset = args.value } })[0]',
    onLoad: '(win, args) => { win.loaded = `${win.preset}:${args.value}` }',
  }

  it('runs onBeforeLoad then onLoad in the AUT window with args', async () => {
    const win = createWindow('aut')

    vm.runInContext(beforeLoadScript({ ...callbacks, frameName: 'aut' }), win)

    expect(win.preset).toEqual('from the test')
    expect(JSON.parse(await vm.runInContext(onLoadExpression(callbacks), win))).toEqual({ beforeLoadRan: true })
    expect(win.loaded).toEqual('from the test:from the test')
  })

  it('skips frames other than the AUT', async () => {
    const win = createWindow('spec')

    vm.runInContext(beforeLoadScript({ ...callbacks, frameName: 'aut' }), win)

    expect(win.preset).toBeUndefined()
    expect(JSON.parse(await vm.runInContext(onLoadExpression({ ...callbacks, onLoad: undefined }), win))).toEqual({ beforeLoadRan: false })
  })

  it('reports an onBeforeLoad error and does not run onLoad', async () => {
    const win = createWindow('aut')

    vm.runInContext(beforeLoadScript({ ...callbacks, frameName: 'aut', onBeforeLoad: '() => { throw new TypeError(\'before boom\') }' }), win)

    const result = JSON.parse(await vm.runInContext(onLoadExpression(callbacks), win))

    expect(result).toMatchObject({ beforeLoadRan: true, error: { phase: 'onBeforeLoad', name: 'TypeError', message: 'before boom' } })
    expect(win.loaded).toBeUndefined()
  })

  it('reports an onLoad error', async () => {
    const win = createWindow('aut')
    const result = JSON.parse(await vm.runInContext(onLoadExpression({ ...callbacks, onLoad: '() => { throw \'load boom\' }' }), win))

    expect(result).toEqual({ beforeLoadRan: false, error: { phase: 'onLoad', message: 'load boom' } })
  })

  it('waits for an async onLoad and reports its rejection', async () => {
    const win = createWindow('aut')

    await vm.runInContext(onLoadExpression({ ...callbacks, onLoad: 'async (win) => { await null; win.loaded = true }' }), win)

    expect(win.loaded).toBe(true)

    const result = JSON.parse(await vm.runInContext(onLoadExpression({ ...callbacks, onLoad: 'async () => { await null; throw new Error(\'async boom\') }' }), win))

    expect(result).toMatchObject({ error: { phase: 'onLoad', name: 'Error', message: 'async boom' } })
  })

  it('names the error when a callback reaches for cy', async () => {
    const win = createWindow('aut')

    vm.runInContext(beforeLoadScript({ ...callbacks, frameName: 'aut', onBeforeLoad: '(win) => { cy.stub(win, \'fetch\') }' }), win)

    const result = JSON.parse(await vm.runInContext(onLoadExpression(callbacks), win))

    expect(result).toMatchObject({ error: { phase: 'onBeforeLoad', name: CY_IN_AUT_ERROR_NAME } })
  })

  it('leaves a ReferenceError for a variable from the test', async () => {
    const win = createWindow('aut')
    const result = JSON.parse(await vm.runInContext(onLoadExpression({ ...callbacks, onLoad: '(win) => { win.auth = token }' }), win))

    expect(result).toMatchObject({ error: { phase: 'onLoad', name: 'ReferenceError', message: 'token is not defined' } })
  })

  it('ignores a result left by another visit', async () => {
    const win = createWindow('aut')

    vm.runInContext(beforeLoadScript({ ...callbacks, token: 'visit-0', frameName: 'aut' }), win)

    expect(JSON.parse(await vm.runInContext(onLoadExpression({ ...callbacks, onLoad: undefined }), win))).toEqual({ beforeLoadRan: false })
  })

  describe('RemoteVisit', () => {
    const createTransport = () => {
      const remove = vi.fn().mockResolvedValue(undefined)

      return {
        remove,
        addPreloadScript: vi.fn().mockResolvedValue(remove),
        evaluateInAut: vi.fn().mockResolvedValue('{"beforeLoadRan":true}'),
      }
    }

    it('removes the preload script before evaluating onLoad', async () => {
      const transport = createTransport()
      const visit = new RemoteVisit(transport)

      await visit.beforeLoad({ ...callbacks, frameName: 'aut' })

      expect(transport.addPreloadScript).toHaveBeenCalledWith(beforeLoadScript({ ...callbacks, frameName: 'aut' }))

      await expect(visit.onLoad(callbacks)).resolves.toEqual({ beforeLoadRan: true })
      expect(transport.remove).toHaveBeenCalledOnce()
      expect(transport.evaluateInAut).toHaveBeenCalledWith(onLoadExpression(callbacks), { awaitPromise: true })
    })

    it('removes a preload script a failed visit left behind', async () => {
      const transport = createTransport()
      const visit = new RemoteVisit(transport)

      await visit.beforeLoad({ ...callbacks, frameName: 'aut' })
      await visit.beforeLoad({ ...callbacks, token: 'visit-2', frameName: 'aut' })

      expect(transport.remove).toHaveBeenCalledOnce()
      expect(transport.addPreloadScript).toHaveBeenCalledTimes(2)
    })
  })
})

describe('remote uncaught exceptions', () => {
  describe('cdpUncaughtException', () => {
    const details = (overrides: Partial<Protocol.Runtime.ExceptionDetails>): Protocol.Runtime.ExceptionDetails => {
      return { exceptionId: 1, text: 'Uncaught', lineNumber: 0, columnNumber: 0, ...overrides }
    }

    it('reads the error\'s properties in the page and releases it', async () => {
      const send = vi.fn(async (method: string) => {
        if (method === 'Runtime.callFunctionOn') {
          return { result: { type: 'object', value: { name: 'Error', message: 'app boom', stack: 'Error: app boom' } } }
        }

        return {}
      }) as unknown as SendDebuggerCommand

      const result = await cdpUncaughtException(send, details({ exception: { type: 'object', subtype: 'error', objectId: 'err-1' } }))

      expect(result).toEqual({ handlerType: 'error', error: { name: 'Error', message: 'app boom', stack: 'Error: app boom' } })
      expect(send).toHaveBeenCalledWith('Runtime.releaseObject', { objectId: 'err-1' })
    })

    it('reports a thrown primitive and an unhandled rejection', async () => {
      const send = vi.fn() as unknown as SendDebuggerCommand

      await expect(cdpUncaughtException(send, details({ text: 'Uncaught (in promise)', exception: { type: 'string', value: 'nope' } }))).resolves.toEqual({
        handlerType: 'unhandledrejection',
        error: { message: 'nope' },
      })

      expect(send).not.toHaveBeenCalled()
    })

    it('words a rejection with a value that is not an error the way the driver does', async () => {
      const send = vi.fn() as unknown as SendDebuggerCommand
      const rejection = (exception: Protocol.Runtime.RemoteObject) => cdpUncaughtException(send, details({ text: 'Uncaught (in promise)', exception }))

      await expect(rejection({ type: 'undefined' })).resolves.toEqual({ handlerType: 'unhandledrejection', error: { message: 'An unknown error has occurred: undefined' } })
      await expect(rejection({ type: 'object', subtype: 'null', value: null })).resolves.toEqual({ handlerType: 'unhandledrejection', error: { message: 'An unknown error has occurred: null' } })
      await expect(rejection({ type: 'number', value: 42 })).resolves.toEqual({ handlerType: 'unhandledrejection', error: { message: 'An unknown error has occurred: 42' } })
      await expect(rejection({ type: 'number', unserializableValue: 'NaN' })).resolves.toEqual({ handlerType: 'unhandledrejection', error: { message: 'An unknown error has occurred: NaN' } })
    })
  })
})
