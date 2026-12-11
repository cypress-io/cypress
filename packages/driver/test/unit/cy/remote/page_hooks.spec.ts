/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest'
import { EventEmitter2 } from 'eventemitter2'
import { createPageHooks } from '../../../../src/cy/remote/page_hooks'
import { onPage } from '../../../../src/cypress/page_listeners'

const createPageHooksWith = (automation: (...args: unknown[]) => Promise<unknown>) => {
  const Cypress = Object.assign(new EventEmitter2({ newListener: true }), { automation: vi.fn(automation) })
  const cy = new EventEmitter2({ newListener: true })
  const pageHooks = createPageHooks(Cypress as any, cy as any, vi.fn() as any)

  onPage(Cypress, 'window:before:load', { args: { token: 'tok_8f2c1a9e' } }, (win, { token }) => {
    win.localStorage.setItem('auth', token)
  })

  return { Cypress, pageHooks }
}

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
})
