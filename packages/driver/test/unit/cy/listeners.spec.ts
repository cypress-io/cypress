import { describe, it, expect, vi, beforeEach } from 'vitest'

type BindToListeners = typeof import('../../../src/cy/listeners').bindToListeners

const nativeAlert = () => {}
const nativeConfirm = () => true

// A stand-in for the AUT window. Like a real WindowProxy, it keeps its identity
// across navigations while its document is replaced.
const createAutWindow = () => {
  const target = new EventTarget()

  return {
    document: document.implementation.createHTMLDocument('first page'),
    addEventListener: vi.fn(target.addEventListener.bind(target)),
    removeEventListener: vi.fn(target.removeEventListener.bind(target)),
    dispatchEvent: target.dispatchEvent.bind(target),
    alert: nativeAlert as (str: string) => any,
    confirm: nativeConfirm as (str: string) => boolean,
  }
}

type AutWindow = ReturnType<typeof createAutWindow>

// Loading a new page gives the window a new document and native dialogs again.
const navigate = (win: AutWindow, title: string) => {
  win.document = document.implementation.createHTMLDocument(title)
  win.alert = nativeAlert
  win.confirm = nativeConfirm
}

const createCallbacks = () => {
  return {
    onError: () => () => undefined,
    onHistoryNav: vi.fn(),
    onSubmit: vi.fn(),
    onLoad: vi.fn(),
    onBeforeUnload: vi.fn(),
    onUnload: vi.fn(),
    onNavigation: vi.fn(),
    onAlert: vi.fn(),
    onConfirm: vi.fn(() => false),
  }
}

const countAdded = (win: AutWindow, event: string) => {
  return win.addEventListener.mock.calls.filter(([name]) => name === event).length
}

describe('src/cy/listeners', () => {
  let bindToListeners: BindToListeners

  beforeEach(async () => {
    // the module tracks the bound page in module state, so start each test fresh
    vi.resetModules()

    const listeners = await import('../../../src/cy/listeners')

    bindToListeners = listeners.bindToListeners
  })

  it('replaces the native alert and confirm', () => {
    const win = createAutWindow()
    const callbacks = createCallbacks()

    bindToListeners(win, callbacks)

    expect(win.alert).toBe(callbacks.onAlert)
    expect(win.confirm).toBe(callbacks.onConfirm)
  })

  it('does not bind twice to the same page', () => {
    const win = createAutWindow()

    bindToListeners(win, createCallbacks())
    bindToListeners(win, createCallbacks())

    expect(countAdded(win, 'beforeunload')).toBe(1)
    expect(win.removeEventListener).not.toHaveBeenCalled()
  })

  // https://github.com/cypress-io/cypress/issues/34856
  it('binds to a new page when the previous page never fired unload', () => {
    const win = createAutWindow()

    bindToListeners(win, createCallbacks())

    // Chrome no longer fires 'unload' when the page is replaced
    navigate(win, 'second page')

    const callbacks = createCallbacks()

    bindToListeners(win, callbacks)

    expect(win.alert).toBe(callbacks.onAlert)
    expect(win.confirm).toBe(callbacks.onConfirm)
    expect(win.confirm('Delete this record?')).toBe(false)
    expect(callbacks.onConfirm).toHaveBeenCalledWith('Delete this record?')
    expect(countAdded(win, 'beforeunload')).toBe(2)
    expect(win.removeEventListener).toHaveBeenCalledWith('beforeunload', expect.any(Function), undefined)
  })

  it('binds to a new page after unload fired', () => {
    const win = createAutWindow()
    const firstCallbacks = createCallbacks()

    bindToListeners(win, firstCallbacks)
    win.dispatchEvent(new Event('unload'))

    expect(firstCallbacks.onUnload).toHaveBeenCalledOnce()

    navigate(win, 'second page')

    const callbacks = createCallbacks()

    bindToListeners(win, callbacks)

    expect(win.confirm).toBe(callbacks.onConfirm)
  })
})
