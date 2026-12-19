import { describe, it, expect, vi } from 'vitest'
import vm from 'vm'
import { CY_IN_AUT_ERROR_NAME, REMOTE_AUT_API } from '@packages/types'
import { RemotePageHooks, beforeLoadHooksScript, loadHooksExpression } from '../../../../lib/automation/commands/remote_page_hooks'

const AUT_NAME = 'Your project: \'Todo App\''

const createWindow = ({ name = AUT_NAME, protocol = 'http:', nested = false } = {}) => {
  const runner = {}
  const win = vm.createContext({ name, location: { protocol }, top: runner })

  vm.runInContext('globalThis.window = globalThis', win)
  win.parent = nested ? {} : runner
  win.events = new EventTarget()
  win.addEventListener = win.events.addEventListener.bind(win.events)
  win.reportPageHookErrors = vi.fn()
  win[REMOTE_AUT_API] = { reportPageHookErrors: win.reportPageHookErrors }

  return win
}

describe('remote page hooks', () => {
  const setsAuth = { source: '(win, { token }) => { win.auth = token }', args: { token: 'tok_8f2c1a9e' } }
  const setsTitle = { source: 'Object.values({ onBeforeLoad (win) { win.appTitle = \'Todo App\' } })[0]' }

  it('runs window:before:load handlers in order with their args', () => {
    const win = createWindow()

    vm.runInContext(beforeLoadHooksScript([setsAuth, setsTitle]), win)

    expect(win.auth).toEqual('tok_8f2c1a9e')
    expect(win.appTitle).toEqual('Todo App')
    expect(win.reportPageHookErrors).not.toHaveBeenCalled()
  })

  it('skips iframes inside the AUT, other frames and about:blank', () => {
    for (const win of [createWindow({ nested: true }), createWindow({ name: 'Your Spec: \'cypress/e2e/todo.cy.ts\'' }), createWindow({ protocol: 'about:' })]) {
      vm.runInContext(beforeLoadHooksScript([setsAuth]), win)

      expect(win.auth).toBeUndefined()
    }
  })

  it('runs every window:before:load handler and reports what each threw', () => {
    const win = createWindow()

    vm.runInContext(beforeLoadHooksScript([
      { source: '(win) => { win.auth = token }' },
      { source: '(win) => { cy.stub(win, \'fetch\') }' },
      setsTitle,
    ]), win)

    expect(win.appTitle).toEqual('Todo App')
    expect(win.reportPageHookErrors).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ hook: 'window:before:load', name: 'ReferenceError', message: 'token is not defined' }),
      expect.objectContaining({ hook: 'window:before:load', name: CY_IN_AUT_ERROR_NAME }),
    ])
  })

  it('runs window:load handlers and returns what they threw', async () => {
    const win = createWindow()
    const result = JSON.parse(await vm.runInContext(loadHooksExpression([setsAuth, { source: '() => { throw new TypeError(\'load boom\') }' }]), win))

    expect(win.auth).toEqual('tok_8f2c1a9e')
    expect(result).toEqual({ errors: [expect.objectContaining({ hook: 'window:load', name: 'TypeError', message: 'load boom' })], navigatedAway: false })
  })

  it('awaits async window:load handlers in order and returns what they rejected with', async () => {
    const win = createWindow()
    const result = JSON.parse(await vm.runInContext(loadHooksExpression([
      { source: 'async (win) => { await null; win.steps = [\'fetched\'] }' },
      { source: 'async (win) => { win.steps.push(\'rendered\'); throw new TypeError(\'load rejected\') }' },
    ]), win))

    expect(win.steps).toEqual(['fetched', 'rendered'])
    expect(result).toEqual({ errors: [expect.objectContaining({ hook: 'window:load', name: 'TypeError', message: 'load rejected' })], navigatedAway: false })
  })

  it('answers that the page navigated away when the document unloads while a handler awaits', async () => {
    const win = createWindow()
    const loading = vm.runInContext(loadHooksExpression([
      { source: '(win) => { win.location.href = \'/login\'; return new Promise(() => {}) }' },
    ]), win)

    await new Promise((resolve) => setTimeout(resolve, 0))
    win.events.dispatchEvent(new Event('pagehide'))

    expect(JSON.parse(await loading)).toEqual({ errors: [], navigatedAway: true })
  })

  it('skips window:load handlers on about:blank', async () => {
    const win = createWindow({ protocol: 'about:' })
    const result = JSON.parse(await vm.runInContext(loadHooksExpression([setsAuth]), win))

    expect(win.auth).toBeUndefined()
    expect(result).toEqual({ errors: [] })
  })

  describe('RemotePageHooks', () => {
    const createTransport = () => {
      const remove = vi.fn().mockResolvedValue(undefined)

      return {
        remove,
        addPreloadScript: vi.fn().mockResolvedValue(remove),
        evaluateInAut: vi.fn().mockResolvedValue('{"errors":[]}'),
      }
    }

    it('replaces the preload script with each change, and removes it when no handlers are left', async () => {
      const transport = createTransport()
      const pageHooks = new RemotePageHooks(transport)

      pageHooks.setBeforeLoad([setsAuth])
      pageHooks.setBeforeLoad([setsAuth, setsTitle])
      await pageHooks.setBeforeLoad([])

      expect(transport.addPreloadScript.mock.calls).toEqual([[beforeLoadHooksScript([setsAuth])], [beforeLoadHooksScript([setsAuth, setsTitle])]])
      expect(transport.remove).toHaveBeenCalledTimes(2)
    })

    it('evaluates window:load handlers only when there are some', async () => {
      const transport = createTransport()
      const pageHooks = new RemotePageHooks(transport)

      await expect(pageHooks.onLoad([])).resolves.toEqual({ errors: [] })
      expect(transport.evaluateInAut).not.toHaveBeenCalled()

      await expect(pageHooks.onLoad([setsAuth])).resolves.toEqual({ errors: [] })
      expect(transport.evaluateInAut).toHaveBeenCalledExactlyOnceWith(loadHooksExpression([setsAuth]), { awaitPromise: true })
    })

    it('throws what the evaluation failed with, for the driver to tell a navigation from an error', async () => {
      const transport = createTransport()
      const pageHooks = new RemotePageHooks(transport)
      const destroyed = new Error('Execution context was destroyed, most likely because of a navigation')

      transport.evaluateInAut.mockRejectedValue(destroyed)

      await expect(pageHooks.onLoad([setsAuth])).rejects.toBe(destroyed)
    })
  })
})
