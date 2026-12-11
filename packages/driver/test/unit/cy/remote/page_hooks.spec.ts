/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest'
import { EventEmitter2 } from 'eventemitter2'
import { CY_IN_AUT_ERROR_NAME } from '@packages/types'
import type { ICypress } from '../../../../src/cypress'
import type { $Cy } from '../../../../src/cypress/cy'
import type { StateFunc } from '../../../../src/cypress/state'
import { createPageHooks } from '../../../../src/cy/remote/page_hooks'
import { fromSerializedCallbackError } from '../../../../src/cy/remote'
import { onPage } from '../../../../src/cypress/page_listeners'

const createPageHooksWith = (automation: (...args: unknown[]) => Promise<unknown>, runState: Record<string, unknown> = {}) => {
  const Cypress = Object.assign(new EventEmitter2({ newListener: true }), {
    automation: vi.fn(automation),
    config: vi.fn((key: string) => ({ pageLoadTimeout: 60000 })[key]),
  })
  const cy = Object.assign(new EventEmitter2({ newListener: true }), { fail: vi.fn() })
  const state = (key: string) => runState[key]
  // Safe because createPageHooks only calls on, listeners, automation and config on Cypress, on, listeners and fail on
  // cy, and reads 'reject' and 'promise' from state, which these fakes provide
  const pageHooks = createPageHooks(Cypress as unknown as ICypress, cy as unknown as $Cy, state as unknown as StateFunc)
  const args = { token: 'tok_8f2c1a9e' }

  onPage(Cypress, 'window:before:load', { args }, (win, { token }) => {
    win.localStorage.setItem('auth', token)
  })

  return { Cypress, cy, pageHooks, args }
}

const hookError = { hook: 'window:before:load' as const, name: 'TypeError', message: 'Cannot read properties of null (reading \'dataset\')', stack: '' }

describe('remote page hooks', () => {
  describe('sync', () => {
    it('sends the window:before:load handlers only when they change', async () => {
      const { Cypress, pageHooks } = createPageHooksWith(() => Promise.resolve())

      await pageHooks.sync()
      await pageHooks.sync()

      expect(Cypress.automation).toHaveBeenCalledOnce()
      expect(Cypress.automation).toHaveBeenCalledWith('remote:page:hooks:before:load', {
        hooks: [{ source: expect.stringContaining('localStorage.setItem'), args: { token: 'tok_8f2c1a9e' } }],
      })
    })

    it('fails the command when sending the handlers fails, and sends them again on the next one', async () => {
      const { Cypress, pageHooks } = createPageHooksWith(() => Promise.reject(new Error('WebSocket is not open: readyState 3 (CLOSED)')))

      await expect(pageHooks.sync()).rejects.toThrow('couldn\'t add the test\'s `window:before:load` handlers to the AUT')
      await expect(pageHooks.sync()).rejects.toThrow('WebSocket is not open')

      expect(Cypress.automation).toHaveBeenCalledTimes(2)
    })

    it('sends the handlers again when a test changed their args object after they were sent', async () => {
      const { Cypress, pageHooks, args } = createPageHooksWith(() => Promise.resolve())

      await pageHooks.sync()
      args.token = 'tok_3d7b9c41'
      await pageHooks.sync()

      expect(Cypress.automation).toHaveBeenCalledTimes(2)
      expect(Cypress.automation).toHaveBeenLastCalledWith('remote:page:hooks:before:load', {
        hooks: [expect.objectContaining({ args: { token: 'tok_3d7b9c41' } })],
      })
    })

    it('refuses args that JSON would throw on or change, without sending anything', () => {
      const cyclic: Record<string, unknown> = { user: 'Ada Lovelace' }

      cyclic.self = cyclic

      for (const args of [cyclic, { id: BigInt(10) }, { createdAt: new Date('2026-12-11T00:00:00Z') }, { onReady: () => {} }]) {
        const { Cypress, pageHooks } = createPageHooksWith(() => Promise.resolve())

        onPage(Cypress, 'window:before:load', { args }, () => {})

        expect(() => pageHooks.sync()).toThrow('sent to the AUT as JSON')
        expect(Cypress.automation).not.toHaveBeenCalled()
      }
    })
  })

  describe('onBeforeLoadErrors', () => {
    it('fails the running command queue with what a window:before:load handler threw', () => {
      const reject = vi.fn()
      const { cy, pageHooks } = createPageHooksWith(() => Promise.resolve(), { reject, promise: { isPending: () => true } })

      pageHooks.onBeforeLoadErrors([hookError])

      expect(reject).toHaveBeenCalledOnce()
      expect(cy.fail).not.toHaveBeenCalled()
    })

    it('fails the test when a window:before:load handler throws after the command queue finished', () => {
      const reject = vi.fn()
      const { cy, pageHooks } = createPageHooksWith(() => Promise.resolve(), { reject, promise: { isPending: () => false } })

      pageHooks.onBeforeLoadErrors([hookError])

      expect(reject).not.toHaveBeenCalled()
      expect(cy.fail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: expect.stringContaining('dataset') }), { async: true })
    })
  })

  describe('onLoad', () => {
    const addLoadHandler = (Cypress: EventEmitter2) => {
      onPage(Cypress, 'window:load', (win) => {
        win.document.title = 'Todo App'
      })
    }

    it('calls nothing when there are no window:load handlers', async () => {
      const { Cypress, pageHooks } = createPageHooksWith(() => Promise.resolve())

      await expect(pageHooks.onLoad()).resolves.toEqual('loaded')
      expect(Cypress.automation).not.toHaveBeenCalled()
    })

    it('fails the test with what the first window:load handler threw, even after the command queue finished', async () => {
      const { Cypress, cy, pageHooks } = createPageHooksWith(() => Promise.resolve({ errors: [{ ...hookError, hook: 'window:load' }] }), { reject: vi.fn(), promise: { isPending: () => false } })

      addLoadHandler(Cypress)

      await expect(pageHooks.onLoad()).resolves.toEqual('failed')
      expect(cy.fail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: expect.stringContaining('dataset') }), { async: true })
    })

    it('resolves that the page loaded when every handler finished', async () => {
      const { Cypress, cy, pageHooks } = createPageHooksWith(() => Promise.resolve({ errors: [] }))

      addLoadHandler(Cypress)

      await expect(pageHooks.onLoad()).resolves.toEqual('loaded')
      expect(Cypress.automation).toHaveBeenCalledOnce()
      expect(cy.fail).not.toHaveBeenCalled()
    })

    const destroyed = new Error('Execution context was destroyed, most likely because of a navigation')

    it('resolves that the page navigated away when a navigation started before the handlers failed', async () => {
      const { Cypress, cy, pageHooks } = createPageHooksWith(() => {
        pageHooks.onNavigationStarted()

        return Promise.reject(destroyed)
      })

      addLoadHandler(Cypress)

      await expect(pageHooks.onLoad()).resolves.toEqual('navigatedAway')
      expect(cy.fail).not.toHaveBeenCalled()
    })

    it('resolves that the page navigated away when the navigation is reported just after the failure', async () => {
      const { Cypress, cy, pageHooks } = createPageHooksWith(() => Promise.reject(destroyed))

      addLoadHandler(Cypress)

      const loading = pageHooks.onLoad()

      await new Promise((resolve) => setTimeout(resolve, 50))
      pageHooks.onNavigationStarted()

      await expect(loading).resolves.toEqual('navigatedAway')
      expect(cy.fail).not.toHaveBeenCalled()
    })

    it('fails the test with the failure when no navigation started, even one that looks like a navigation', async () => {
      vi.useFakeTimers()

      try {
        const { Cypress, cy, pageHooks } = createPageHooksWith(() => Promise.reject(destroyed))

        addLoadHandler(Cypress)
        pageHooks.onNavigationStarted()

        const loading = pageHooks.onLoad()

        await vi.advanceTimersByTimeAsync(1000)

        await expect(loading).resolves.toEqual('failed')
        expect(cy.fail).toHaveBeenCalledExactlyOnceWith(destroyed, { async: true })
      } finally {
        vi.useRealTimers()
      }
    })

    it('fails the test when the handlers don\'t finish within pageLoadTimeout', async () => {
      vi.useFakeTimers()

      try {
        const { Cypress, cy, pageHooks } = createPageHooksWith(() => new Promise(() => {}))

        addLoadHandler(Cypress)

        const loading = pageHooks.onLoad()

        await vi.advanceTimersByTimeAsync(60000)

        await expect(loading).resolves.toEqual('failed')
        expect(cy.fail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: expect.stringContaining('within the `pageLoadTimeout` of 60000ms') }), { async: true })
      } finally {
        vi.useRealTimers()
      }
    })

    it('fails the test when the handlers can\'t be run', async () => {
      vi.useFakeTimers()

      try {
        const { Cypress, cy, pageHooks } = createPageHooksWith(() => Promise.reject(new Error('Cannot run the visit callbacks: no AUT context initialized')))

        addLoadHandler(Cypress)

        const loading = pageHooks.onLoad()

        await vi.advanceTimersByTimeAsync(1000)

        await expect(loading).resolves.toEqual('failed')
        expect(cy.fail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: expect.stringContaining('no AUT context initialized') }), { async: true })
      } finally {
        vi.useRealTimers()
      }
    })
  })

  it('refuses page events from on after cy.reset() removes every listener', () => {
    const { cy, pageHooks } = createPageHooksWith(() => Promise.resolve())

    cy.removeAllListeners()
    pageHooks.onListenersRemoved()

    expect(() => cy.on('window:load', () => {})).toThrow('Use `cy.onPage(\'window:load\'')
    expect(cy.listeners('window:load')).toEqual([])
  })
})

describe('onPage', () => {
  it('refuses an event other than a page event, options that aren\'t a plain object and a missing handler', () => {
    const emitter = new EventEmitter2()

    expect(() => onPage(emitter, 'url:changed', () => {})).toThrow('It was called with the event `url:changed`')
    expect(() => onPage(emitter, 'window:load', ['tok_8f2c1a9e'], () => {})).toThrow('`onPage` takes')
    expect(() => onPage(emitter, 'window:load', { args: {} })).toThrow('`onPage` takes')
    expect(emitter.listeners('window:load')).toEqual([])
  })

  it('calls the handler with the window and args until the returned function removes it', () => {
    const emitter = new EventEmitter2()
    const handler = vi.fn()
    const remove = onPage(emitter, 'window:load', { args: { token: 'tok_8f2c1a9e' } }, handler)

    emitter.emit('window:load', 'the AUT window')
    remove()
    emitter.emit('window:load', 'the AUT window')

    expect(handler).toHaveBeenCalledExactlyOnceWith('the AUT window', { token: 'tok_8f2c1a9e' })
  })
})

describe('fromSerializedCallbackError', () => {
  it('explains a ReferenceError as possibly a test variable, keeping the AUT\'s stack', () => {
    const err = fromSerializedCallbackError({ name: 'ReferenceError', message: 'token is not defined', stack: 'ReferenceError: token is not defined\n    at <anonymous>:3:14' }, 'A `window:load` handler')

    expect(err.name).toEqual('ReferenceError')
    expect(err.message).toContain('token is not defined')
    expect(err.message).toContain('If the missing name is one of them, pass its value in with the `args` option')
    expect(err.stack).toContain('<anonymous>:3:14')
  })

  it('points cy inside the callback to stubbing before cy.visit()', () => {
    const err = fromSerializedCallbackError({ name: CY_IN_AUT_ERROR_NAME, message: 'cy is not available in the AUT' }, 'The `onBeforeLoad` callback')

    expect(err.message).toContain('so it can\'t use `cy`')
  })

  it('passes any other error through unchanged', () => {
    const err = fromSerializedCallbackError({ name: 'TypeError', message: 'win.app.init is not a function' }, 'A `window:load` handler')

    expect(err.name).toEqual('TypeError')
    expect(err.message).toEqual('win.app.init is not a function')
  })
})
