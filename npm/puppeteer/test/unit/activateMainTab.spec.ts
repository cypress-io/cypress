import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { Browser, Page } from 'puppeteer-core'
import { activateMainTab, ACTIVATION_TIMEOUT } from '../../src/plugin/activateMainTab'

describe('activateMainTab', () => {
  let prevWin: Window
  let prevDoc: Document
  let prevTop: Window & typeof globalThis
  let window: Partial<Window>
  let mockDocument: Partial<Document> & {
    defaultView: Window & typeof globalThis
  }
  let mockTop: Partial<Window & typeof globalThis>
  let mockBrowser: Partial<Browser>
  let mockPage: Partial<Page>

  beforeEach(() => {
    vi.useFakeTimers()
    window = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),

      postMessage: vi.fn(),
    }

    mockDocument = {
      defaultView: window as Window & typeof globalThis,
    }

    mockTop = mockDocument.defaultView

    // activateMainTab is eval'd in browser context, but the tests exec in a
    // node context. We don't necessarily need to do this swap, but it makes the
    // tests more portable.
    prevWin = global.window
    prevDoc = global.document
    // @ts-expect-error - `global.top` is typed `Window | null`
    prevTop = global.top
    // @ts-expect-error - partial window mock
    global.window = window
    global.document = mockDocument as Document
    // @ts-expect-error - partial window mock
    global.top = mockTop

    mockPage = {
      evaluate: vi.fn().mockImplementation((fn, ...args) => fn(...args)),
    }

    mockBrowser = {
      pages: vi.fn(),
    }
  })

  afterEach(() => {
    vi.clearAllTimers()
    // @ts-expect-error - `prevWin` is typed as Window, not `Window & typeof globalThis`
    global.window = prevWin
    global.top = prevTop
    global.document = prevDoc
  })

  it('sends a tab activation request to the plugin, and resolves when the ack event is received', async () => {
    vi.mocked(mockBrowser.pages).mockResolvedValue([mockPage] as Page[])
    vi.mocked(window.addEventListener).mockImplementation((event, listener) => {
      if (event === 'message') {
        // @ts-expect-error - the listener may be an EventListenerObject, which is not callable
        listener({ data: { message: 'cypress:extension:main:tab:activated' } })
      }
    })

    await activateMainTab(mockBrowser as Browser)

    expect(window.postMessage).toHaveBeenCalledExactlyOnceWith({ message: 'cypress:extension:activate:main:tab' })
  })

  it('sends a tab activation request to the plugin, and rejects if it times out', async () => {
    vi.mocked(mockBrowser.pages).mockResolvedValue([mockPage] as Page[])

    // The rejection assertion has to be attached before the timers advance, or
    // the timeout's rejection goes unhandled.
    await Promise.all([
      expect(activateMainTab(mockBrowser as Browser)).rejects.toBeUndefined(),
      vi.advanceTimersByTimeAsync(ACTIVATION_TIMEOUT + 1),
    ])

    expect(window.postMessage).toHaveBeenCalledExactlyOnceWith({ message: 'cypress:extension:activate:main:tab' })
    expect(window.addEventListener).toHaveBeenCalledExactlyOnceWith('message', expect.any(Function))

    const [, onMessage] = vi.mocked(window.addEventListener).mock.calls[0]

    expect(window.removeEventListener).toHaveBeenCalledExactlyOnceWith('message', onMessage)
  })

  describe('when cy in cy', () => {
    beforeEach(() => {
      mockDocument.defaultView = {} as Window & typeof globalThis
    })

    it('does not try to send tab activation message', async () => {
      vi.mocked(mockBrowser.pages).mockResolvedValue([mockPage] as Page[])
      await activateMainTab(mockBrowser as Browser)

      expect(window.postMessage).not.toHaveBeenCalled()
      expect(window.addEventListener).not.toHaveBeenCalled()
    })
  })
})
