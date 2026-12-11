/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest'
import { EventEmitter2 } from 'eventemitter2'
import { createPageHooks } from '../../../../src/cy/remote/page_hooks'
import { onPage } from '../../../../src/cypress/page_listeners'

const createPageHooksWith = (automation: (...args: unknown[]) => Promise<unknown>, runState: Record<string, unknown> = {}) => {
  const Cypress = Object.assign(new EventEmitter2({ newListener: true }), { automation: vi.fn(automation) })
  const cy = Object.assign(new EventEmitter2({ newListener: true }), { fail: vi.fn() })
  const pageHooks = createPageHooks(Cypress as any, cy as any, ((key: string) => runState[key]) as any)
  const args = { token: 'tok_8f2c1a9e' }

  onPage(Cypress, 'window:before:load', { args }, (win, { token }) => {
    win.localStorage.setItem('auth', token)
  })

  return { Cypress, cy, pageHooks, args }
}

const hookError = { hook: 'window:before:load' as const, name: 'TypeError', message: 'Cannot read properties of null (reading \'dataset\')', stack: '' }

describe('remote page hooks', () => {
  it('sends the window:before:load handlers only when they change', async () => {
    const { Cypress, pageHooks } = createPageHooksWith(() => Promise.resolve())

    await pageHooks.sync()
    await pageHooks.sync()

    expect(Cypress.automation).toHaveBeenCalledOnce()
    expect(Cypress.automation).toHaveBeenCalledWith('remote:page:hooks:before:load', {
      hooks: [{ source: expect.stringContaining('localStorage.setItem'), args: { token: 'tok_8f2c1a9e' } }],
    })
  })

  it('sends the handlers again on the next sync when sending them failed', async () => {
    const { Cypress, pageHooks } = createPageHooksWith(() => Promise.reject(new Error('Cannot run the visit callbacks: no AUT context initialized')))

    await pageHooks.sync()
    await pageHooks.sync()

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
