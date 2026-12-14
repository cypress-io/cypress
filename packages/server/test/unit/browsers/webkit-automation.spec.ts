import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { WebKitAutomation } from '../../../lib/browsers/webkit-automation'
import { WebKitCDPBridge } from '../../../lib/browsers/webkit-cdp-bridge'
import type { RunModeVideoApi } from '@packages/types'
import { REPORTER_FRAME_NAME, AUT_SNAPSHOT_FRAME_NAME_IDENTIFIER, SPEC_FRAME_NAME_IDENTIFIER } from '@packages/types'
import { getMetadataHeaderValue } from '../../../lib/browsers/constants'

vi.mock('../../../lib/automation/commands/remote_aut_script', async (importOriginal) => {
  return { ...await importOriginal<typeof import('../../../lib/automation/commands/remote_aut_script')>(), getRemoteAutScript: vi.fn(async () => 'remote AUT script') }
})

// sinon's calledBefore: the first call of `first` precedes the last call of `second`
const expectCalledBefore = (first: Mock, second: Mock) => {
  expect(first).toHaveBeenCalled()
  expect(second).toHaveBeenCalled()
  expect(first.mock.invocationCallOrder[0]).toBeLessThan(second.mock.invocationCallOrder.at(-1)!)
}

// builds a minimal mock of the Playwright objects WebKitAutomation interacts with
function createMockBrowser () {
  let lastContext: any
  let lastPage: any

  const makeContextAndPage = () => {
    // by default, expose a single AUT child frame off of the main frame
    const autFrame: any = {
      name: () => `Your project: 'some-project'`,
      url: () => 'http://localhost:3000/index.html',
      title: vi.fn(async () => 'My App'),
      evaluate: vi.fn(async () => undefined),
      childFrames: () => [],
    }

    const mainFrame: any = {
      childFrames: () => [autFrame],
    }

    const page: any = {
      context: () => context,
      mainFrame: () => mainFrame,
      addInitScript: vi.fn(async () => {}),
      on: vi.fn(),
      video: vi.fn(),
      close: vi.fn(async () => {}),
      goto: vi.fn(async () => {}),
      screenshot: vi.fn(async () => Buffer.from('')),
      bringToFront: vi.fn(async () => {}),
      evaluate: vi.fn(async (fn: () => unknown) => fn()),
    }

    const context: any = {
      newPage: vi.fn(async () => page),
      exposeBinding: vi.fn(async () => {}),
      route: vi.fn(async () => {}),
      cookies: vi.fn(async () => []),
      clearCookies: vi.fn(async () => {}),
      addCookies: vi.fn(async () => {}),
      browser: () => browser,
      close: vi.fn(async () => {}),
      pages: () => [page],
    }

    lastContext = context
    lastPage = page

    return context
  }

  const browser: any = {
    newContext: vi.fn(async () => makeContextAndPage()),
    close: vi.fn(async () => {}),
  }

  return {
    browser,
    getLastContext: () => lastContext,
    getLastPage: () => lastPage,
  }
}

describe('lib/browsers/webkit-automation', () => {
  let automation: any
  let mock: ReturnType<typeof createMockBrowser>
  let videoApi: RunModeVideoApi
  let capturedController: any

  beforeEach(() => {
    automation = { use: vi.fn(), onDownloadLinkClicked: vi.fn() }
    mock = createMockBrowser()
    capturedController = undefined

    videoApi = {
      useVideoController: vi.fn((controller) => {
        capturedController = controller
      }),
      videoName: '/tmp/videos/spec.mp4',
      compressedVideoName: '/tmp/videos/spec-compressed.mp4',
      onError: vi.fn(),
    } as unknown as RunModeVideoApi
  })

  const createAutomation = (opts: Partial<{ videoApi: RunModeVideoApi, userAgent: string, isHeadless: boolean, cdpSocketServer: any, experimentalDriver: boolean, remoteAutScript: any }> = { videoApi }) => {
    return WebKitAutomation.create({
      automation,
      browser: mock.browser as any,
      initialUrl: 'http://localhost/__cypress',
      downloadsFolder: '/tmp/downloads',
      videoApi: opts.videoApi,
      userAgent: opts.userAgent,
      isHeadless: opts.isHeadless ?? true,
      cdpSocketServer: opts.cdpSocketServer,
      experimentalDriver: opts.experimentalDriver,
      remoteAutScript: opts.remoteAutScript,
    })
  }

  describe('automation socket', () => {
    it('attaches a bridge for the new page before navigating', async () => {
      const cdpSocketServer = { attachCDPClient: vi.fn(async () => {}) }

      await createAutomation({ cdpSocketServer })

      expect(cdpSocketServer.attachCDPClient).toHaveBeenCalledWith(expect.any(WebKitCDPBridge))
      // the bridge's window bindings must exist before the runner loads and connects
      expectCalledBefore(cdpSocketServer.attachCDPClient, mock.getLastPage().goto)
    })
  })

  describe('devicePixelRatio', () => {
    // https://github.com/cypress-io/cypress/issues/23808
    // Headless WebKit forces a standard devicePixelRatio so screenshots are
    // consistent regardless of host DPI, mirroring headless Chrome. Headed
    // WebKit keeps the host's native DPR (also matching Chrome).
    it('forces deviceScaleFactor to 1 when headless', async () => {
      await createAutomation({ isHeadless: true })

      expect(mock.browser.newContext).toHaveBeenCalled()
      expect(mock.browser.newContext.mock.calls[0][0]).toMatchObject({ deviceScaleFactor: 1 })
    })

    it('does not set deviceScaleFactor when headed', async () => {
      await createAutomation({ isHeadless: false })

      expect(mock.browser.newContext).toHaveBeenCalled()
      expect(mock.browser.newContext.mock.calls[0][0]).not.toHaveProperty('deviceScaleFactor')
    })
  })

  describe('video recording', () => {
    it('registers a video controller that cannot be restarted', async () => {
      await createAutomation()

      expect(capturedController, 'a video controller should be registered').toEqual(expect.anything())

      let error: Error | undefined

      try {
        await capturedController.restart()
      } catch (err) {
        error = err
      }

      // WebKit cannot record video across specs on the same page, so restart must not silently
      // succeed - the run loop relies on this to recreate the tab per spec instead (see #23815).
      expect(error?.message).toContain('Cannot restart WebKit video')
    })

    it('endVideoCapture closes the page and saves the video to the spec video path', async () => {
      await createAutomation()

      const pwVideo = { saveAs: vi.fn(async () => {}) }

      mock.getLastPage().video.mockReturnValue(pwVideo)

      await capturedController.endVideoCapture()

      expect(mock.getLastPage().close, 'page should be closed to flush the video').toHaveBeenCalled()
      expect(pwVideo.saveAs).toHaveBeenCalledWith(videoApi.videoName)
    })

    it('flushFrames waits for the page to paint a frame before resolving', async () => {
      const frameCallbacks: Array<() => void> = []

      vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frameCallbacks.push(cb))

      try {
        await createAutomation()

        let flushed = false
        const flush = capturedController.flushFrames!().then(() => {
          flushed = true
        })

        await vi.waitFor(() => expect(frameCallbacks).toHaveLength(1))
        frameCallbacks[0]()
        expect(frameCallbacks).toHaveLength(2)

        await Promise.resolve()
        expect(flushed).toBe(false)

        frameCallbacks[1]()
        await flush

        expect(flushed).toBe(true)
      } finally {
        vi.unstubAllGlobals()
      }
    })
  })

  describe('userAgent', () => {
    it('passes the configured userAgent to every context it creates', async () => {
      const userAgent = 'Mozilla/5.0 (custom) Cypress'

      const wk = await createAutomation({ userAgent })

      expect(mock.browser.newContext).toHaveBeenCalledWith(expect.objectContaining({ userAgent }))

      // the userAgent should persist when the tab is recycled for the next spec (see #33349)
      await wk.onRequest('reset:browser:tabs:for:next:spec', { shouldKeepTabOpen: true })

      expect(mock.browser.newContext.mock.lastCall[0]).toMatchObject({ userAgent })
    })

    it('does not set a userAgent when none is configured', async () => {
      await createAutomation({})

      expect(mock.browser.newContext).toHaveBeenCalledOnce()
      expect(mock.browser.newContext.mock.calls[0][0]).not.toHaveProperty('userAgent')
    })
  })

  describe('focus:browser:window', () => {
    it('brings the active page to the front', async () => {
      const wk = await createAutomation()

      await wk.onRequest('focus:browser:window', {})

      expect(mock.getLastPage().bringToFront).toHaveBeenCalledOnce()
    })

    it('resolves without error when there are no open pages', async () => {
      const wk = await createAutomation()

      mock.getLastContext().pages = () => []

      await wk.onRequest('focus:browser:window', {})
    })
  })

  describe('AUT request marking', () => {
    const getRouteHandler = () => mock.getLastContext().route.mock.calls[0][1]

    it('marks requests for the AUT iframe', async () => {
      await createAutomation()

      const route = { continue: vi.fn() }
      const runnerFrame = { parentFrame: () => null }
      const request = {
        resourceType: () => 'document',
        url: () => 'http://localhost:3000/index.html',
        headers: () => ({ accept: 'text/html' }),
        frame: () => ({ parentFrame: () => runnerFrame, page: () => mock.getLastPage() }),
      }

      await getRouteHandler()(route, request)

      expect(route.continue).toHaveBeenCalledWith({ headers: { 'accept': 'text/html', 'X-Cypress-Is-AUT-Frame': getMetadataHeaderValue() } })
    })

    it('does not mark a document request in a child frame of a popup the AUT opened', async () => {
      await createAutomation()

      const route = { continue: vi.fn() }
      const popupFrame = { parentFrame: () => null }
      const request = {
        resourceType: () => 'document',
        url: () => 'http://localhost:3000/index.html',
        headers: () => ({ accept: 'text/html' }),
        frame: () => ({ parentFrame: () => popupFrame, page: () => ({}) }),
      }

      await getRouteHandler()(route, request)

      expect(route.continue).toHaveBeenCalledWith()
    })

    it('lets a new tab\'s first navigation through, though its frame does not exist yet', async () => {
      await createAutomation()

      const route = { continue: vi.fn() }
      const request = {
        resourceType: () => 'document',
        url: () => 'http://localhost:3000/help.html',
        headers: () => ({}),
        frame: () => {
          throw new Error('Frame for this navigation request is not available')
        },
      }

      await getRouteHandler()(route, request)

      expect(route.continue).toHaveBeenCalledWith()
    })
  })

  describe('experimental driver dialogs and stubs', () => {
    const listenersFor = (event: string) => mock.getLastPage().on.mock.calls.filter(([name]) => name === event).map(([, listener]) => listener)
    const bindingFor = (name: string) => mock.getLastContext().exposeBinding.mock.calls.find(([bindingName]) => bindingName === name)?.[1]

    beforeEach(() => {
      automation.push = vi.fn(async () => {})
    })

    it('leaves dialogs to Playwright and exposes no binding without the experimental driver', async () => {
      await createAutomation()

      expect(listenersFor('dialog')).toHaveLength(0)
      expect(bindingFor('__cypressRemoteStubCall')).toBeUndefined()
    })

    it('answers a dialog, then reports it', async () => {
      await createAutomation({ experimentalDriver: true })

      const dialog = { type: () => 'confirm', message: () => 'sure?', accept: vi.fn(async () => {}), dismiss: vi.fn(async () => {}) }

      await listenersFor('dialog')[0](dialog)

      expect(dialog.accept).toHaveBeenCalledOnce()
      expect(automation.push).toHaveBeenCalledWith('remote:dialog', { type: 'confirm', message: 'sure?', accepted: true })
    })

    it('pushes a stub call from the AUT frame only', async () => {
      await createAutomation({ experimentalDriver: true })

      const binding = bindingFor('__cypressRemoteStubCall')
      const autFrame = mock.getLastPage().mainFrame().childFrames()[0]

      await binding({ frame: autFrame }, '{"id":"stub-1","args":[]}')
      await binding({ frame: mock.getLastPage().mainFrame() }, '{"id":"stub-1","args":[1]}')

      expect(automation.push).toHaveBeenCalledExactlyOnceWith('remote:stub:call', { id: 'stub-1', args: [] })
    })
  })

  it('adds the remote AUT script to every frame with the experimental driver only', async () => {
    await createAutomation()
    expect(mock.getLastPage().addInitScript).not.toHaveBeenCalledWith({ content: 'remote AUT script' })

    await createAutomation({ experimentalDriver: true, remoteAutScript: { primaryOrigin: 'http://localhost:3500', namespace: '__cypress' } })
    expect(mock.getLastPage().addInitScript).toHaveBeenCalledWith({ content: 'remote AUT script' })
  })

  describe('experimental driver navigation', () => {
    const listenersFor = (event: string) => mock.getLastPage().on.mock.calls.filter(([name]) => name === event).map(([, listener]) => listener)
    // the navigation listeners are added after the network ones
    const emit = (event: string, arg: unknown) => listenersFor(event).at(-1)(arg)
    const navigationRequest = (frame: unknown, status = 200, redirectedFrom: unknown = null) => ({ isNavigationRequest: () => true, frame: () => frame, redirectedFrom: () => redirectedFrom, response: async () => ({ status: () => status }) })
    const navigations = () => vi.mocked(automation.push).mock.calls.filter(([message]) => message === 'remote:navigation').map(([, data]) => data)

    let autFrame: any

    beforeEach(async () => {
      automation.push = vi.fn(async () => {})
      await createAutomation({ experimentalDriver: true })
      autFrame = mock.getLastPage().mainFrame().childFrames()[0]
      autFrame.waitForLoadState = vi.fn(async () => {})
    })

    it('pushes a document load of the AUT frame, ending it once the frame loads', async () => {
      await emit('request', navigationRequest(mock.getLastPage().mainFrame()))
      await emit('request', navigationRequest(autFrame))
      await emit('framenavigated', autFrame)
      await new Promise((resolve) => setImmediate(resolve))

      expect(autFrame.waitForLoadState).toHaveBeenCalledWith('load')
      expect(navigations()).toEqual([{ event: 'started' }, { event: 'stopped' }])
    })

    it('reports a redirect chain as one navigation', async () => {
      const first = navigationRequest(autFrame)
      const hop = navigationRequest(autFrame, 200, first)
      const final = navigationRequest(autFrame, 200, hop)

      await emit('request', first)
      await emit('request', hop)
      await emit('request', final)
      await emit('framenavigated', autFrame)
      await new Promise((resolve) => setImmediate(resolve))

      expect(navigations()).toEqual([{ event: 'started' }, { event: 'stopped' }])
    })

    it('ignores a navigation request whose frame is not available', async () => {
      const request = { isNavigationRequest: () => true, frame: () => {
        throw new Error('Frame for this navigation request is not available')
      }, redirectedFrom: () => null }

      expect(() => emit('request', request)).not.toThrow()
      expect(navigations()).toEqual([])
    })

    it('ends a navigation that leaves the document in place', async () => {
      const noContent = navigationRequest(autFrame, 204)

      await emit('request', noContent)
      await emit('requestfinished', noContent)

      expect(navigations()).toEqual([{ event: 'started' }, { event: 'stopped' }])
    })

    it('takes a frame navigation with no request in flight as a URL change within the document', async () => {
      const urls = ['http://localhost:3000/index.html', 'http://localhost:3000/index.html#a', 'http://localhost:3000/b']

      autFrame.url = () => urls.shift()

      await emit('framenavigated', autFrame)
      await emit('framenavigated', autFrame)
      await emit('framenavigated', autFrame)

      expect(navigations()).toEqual([
        { event: 'withinDocument', source: 'history' },
        { event: 'withinDocument', source: 'hashchange' },
        { event: 'withinDocument', source: 'history' },
      ])
    })
  })

  describe('tabs the app opened', () => {
    const makePage = (url: string) => {
      return {
        url: () => url,
        close: vi.fn(async () => {}),
        mainFrame: () => ({}),
      }
    }

    it('closes every page but the runner\'s', async () => {
      const wk = await createAutomation()
      const runner = mock.getLastPage()
      const popup = makePage('http://login.idp.test/popup')

      mock.getLastContext().pages = () => [runner, popup]
      await wk.closeExtraPages()

      expect(popup.close).toHaveBeenCalledOnce()
      expect(runner.close).not.toHaveBeenCalled()
    })

    it('closes the remaining pages when one fails to close', async () => {
      const wk = await createAutomation()
      const closed = { close: vi.fn(async () => {}) }
      const crashed = { close: vi.fn(async () => {
        throw new Error('Target page, context or browser has been closed')
      }) }

      mock.getLastContext().pages = () => [mock.getLastPage(), crashed, closed]

      await expect(wk.closeExtraPages()).resolves.toBeUndefined()
      expect(closed.close).toHaveBeenCalledOnce()
    })

    it('fails a call in a matching tab clearly when WebKit was not launched in-process', async () => {
      const wk = await createAutomation()
      const popup = makePage('http://login.idp.test/popup')

      mock.getLastContext().pages = () => [mock.getLastPage(), popup]

      await expect(wk.onRequest('remote:agent', { method: 'click', context: {}, args: {}, tab: { url: 'idp' } })).rejects.toThrow('could not reach Playwright\'s isolated world')
    })
  })

  describe('reload:aut:frame / navigate:aut:history', () => {
    it('reloads the AUT frame', async () => {
      const wk = await createAutomation()

      await wk.onRequest('reload:aut:frame', { forceReload: true })

      expect(mock.getLastPage().mainFrame().childFrames()[0].evaluate).toHaveBeenCalledWith('window.location.reload(true)')
    })

    it('navigates the AUT frame history', async () => {
      const wk = await createAutomation()

      await wk.onRequest('navigate:aut:history', { historyNumber: -1 })

      expect(mock.getLastPage().mainFrame().childFrames()[0].evaluate).toHaveBeenCalledWith('window.history.go(-1)')
    })
  })

  describe('get:aut:url / get:aut:title', () => {
    it('returns the AUT frame url for get:aut:url', async () => {
      const wk = await createAutomation()

      const url = await wk.onRequest('get:aut:url', {})

      expect(url).toBe('http://localhost:3000/index.html')
    })

    it('returns the AUT frame title for get:aut:title', async () => {
      const wk = await createAutomation()

      const title = await wk.onRequest('get:aut:title', {})

      expect(title).toBe('My App')
    })

    it('falls back to the first child frame when the AUT frame cannot be identified by name', async () => {
      const wk = await createAutomation()

      const firstChild: any = {
        name: () => '',
        url: () => 'http://localhost:3000/fallback.html',
        title: vi.fn(async () => 'Fallback'),
        childFrames: () => [],
      }

      mock.getLastPage().mainFrame = () => ({ childFrames: () => [firstChild] })

      expect(await wk.onRequest('get:aut:url', {})).toBe('http://localhost:3000/fallback.html')
      expect(await wk.onRequest('get:aut:title', {})).toBe('Fallback')
    })

    const runnerFrame = (name: string): any => {
      return {
        name: () => name,
        url: () => 'about:blank',
        title: vi.fn(async () => ''),
        childFrames: () => [],
      }
    }

    it('falls back to the only child frame the runner does not own', async () => {
      const wk = await createAutomation()

      const aut: any = {
        name: () => '',
        url: () => 'http://localhost:3000/fallback.html',
        title: vi.fn(async () => 'Fallback'),
        childFrames: () => [],
      }

      mock.getLastPage().mainFrame = () => {
        return {
          childFrames: () => {
            return [
              runnerFrame(REPORTER_FRAME_NAME),
              aut,
              runnerFrame(`${AUT_SNAPSHOT_FRAME_NAME_IDENTIFIER} - 0: 'some-project'`),
              runnerFrame(`${SPEC_FRAME_NAME_IDENTIFIER}: '/__cypress/iframes/spec.js'`),
            ]
          },
        }
      }

      expect(await wk.onRequest('get:aut:url', {})).toBe('http://localhost:3000/fallback.html')
      expect(await wk.onRequest('get:aut:title', {})).toBe('Fallback')
    })

    it('fails rather than picking a runner frame when the AUT frame is gone', async () => {
      const wk = await createAutomation()

      mock.getLastPage().mainFrame = () => {
        return {
          childFrames: () => {
            return [
              runnerFrame(REPORTER_FRAME_NAME),
              runnerFrame(`${AUT_SNAPSHOT_FRAME_NAME_IDENTIFIER} - 0: 'some-project'`),
              runnerFrame(`${SPEC_FRAME_NAME_IDENTIFIER}: '/__cypress/iframes/spec.js'`),
            ]
          },
        }
      }

      let error: Error | undefined

      try {
        await wk.onRequest('get:aut:url', {})
      } catch (err) {
        error = err
      }

      expect(error?.message).toContain('Could not find AUT frame')
    })

    it('throws when no AUT frame can be found', async () => {
      const wk = await createAutomation()

      mock.getLastPage().mainFrame = () => ({ childFrames: () => [] })

      let error: Error | undefined

      try {
        await wk.onRequest('get:aut:url', {})
      } catch (err) {
        error = err
      }

      expect(error?.message).toContain('Could not find AUT frame')
    })
  })

  describe('get:cookie', () => {
    const nowInSeconds = () => Date.now() / 1000
    const playwrightCookie = (overrides: Record<string, unknown>) => ({ name: 'sid', value: 'a1b2c3d4', domain: 'www.foobar.com', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax', ...overrides })

    const getCookie = async (cookies: ReturnType<typeof playwrightCookie>[]) => {
      const wk = await createAutomation()

      mock.getLastContext().cookies.mockResolvedValue(cookies)

      return wk.onRequest('get:cookie', { name: 'sid', domain: 'www.foobar.com' })
    }

    it('returns a live cookie that an expired one with the same name would otherwise shadow', async () => {
      const cookie = await getCookie([
        playwrightCookie({ value: 'expired', expires: nowInSeconds() - 60 }),
        playwrightCookie({ value: 'live', expires: nowInSeconds() + 3600 }),
      ])

      expect(cookie).toMatchObject({ value: 'live' })
    })

    it('returns null when the only matching cookie has expired', async () => {
      expect(await getCookie([playwrightCookie({ expires: nowInSeconds() - 60 })])).toBeNull()
    })

    it('prefers the host-only cookie over a domain cookie for the same host, whatever order the browser returns them in', async () => {
      const hostOnly = playwrightCookie({ value: 'host-only' })
      const domain = playwrightCookie({ value: 'domain', domain: '.www.foobar.com' })

      expect(await getCookie([domain, hostOnly])).toMatchObject({ value: 'host-only', hostOnly: true })
      expect(await getCookie([hostOnly, domain])).toMatchObject({ value: 'host-only', hostOnly: true })
    })

    it('returns a domain cookie for the host when there is no host-only one', async () => {
      expect(await getCookie([playwrightCookie({ domain: '.foobar.com', value: 'parent' }), playwrightCookie({ domain: '.www.foobar.com', value: 'domain' })])).toMatchObject({ value: 'domain', hostOnly: false })
    })
  })

  describe('clear:cookie', () => {
    const nowInSeconds = () => Date.now() / 1000
    const playwrightCookie = (overrides: Record<string, unknown>) => ({ name: 'sid', value: 'a1b2c3d4', domain: 'www.foobar.com', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax', ...overrides })

    const clearCookie = async (cookies: ReturnType<typeof playwrightCookie>[]) => {
      const wk = await createAutomation()
      const context = mock.getLastContext()

      context.cookies.mockResolvedValue(cookies)

      await wk.onRequest('clear:cookie', { name: 'sid', domain: 'www.foobar.com' })

      return context.addCookies.mock.calls.at(-1)?.[0].map((cookie) => cookie.value)
    }

    it('removes the cookie get:cookie returns and keeps the rest', async () => {
      const remaining = await clearCookie([
        playwrightCookie({ value: 'expired', expires: nowInSeconds() - 60 }),
        playwrightCookie({ value: 'parent', domain: '.foobar.com' }),
        playwrightCookie({ value: 'domain', domain: '.www.foobar.com' }),
        playwrightCookie({ value: 'host-only' }),
      ])

      expect(remaining).toStrictEqual(['expired', 'parent', 'domain'])
    })

    it('resolves with the cookie it cleared', async () => {
      const wk = await createAutomation()

      mock.getLastContext().cookies.mockResolvedValue([
        playwrightCookie({ value: 'root' }),
        playwrightCookie({ value: 'fixtures', domain: '.foobar.com', path: '/fixtures' }),
      ])

      expect(await wk.onRequest('clear:cookie', { name: 'sid', domain: 'www.foobar.com' })).toMatchObject({ name: 'sid', value: 'root', domain: 'www.foobar.com', path: '/' })
    })

    it('resolves with null and keeps every cookie when none matches', async () => {
      const wk = await createAutomation()
      const context = mock.getLastContext()

      context.cookies.mockResolvedValue([playwrightCookie({ name: 'other' })])

      expect(await wk.onRequest('clear:cookie', { name: 'sid', domain: 'www.foobar.com' })).toBeNull()
      expect(context.clearCookies).not.toHaveBeenCalled()
    })
  })

  describe('reset:browser:tabs:for:next:spec', () => {
    it('closes the browser when the tab should not be kept open', async () => {
      const wk = await createAutomation()

      await wk.onRequest('reset:browser:tabs:for:next:spec', { shouldKeepTabOpen: false })

      expect(mock.browser.close).toHaveBeenCalledOnce()
    })

    it('recreates the context/page when the tab should be kept open', async () => {
      const wk = await createAutomation()

      const newContextCallsBefore = mock.browser.newContext.mock.calls.length
      const previousContext = mock.getLastContext()

      await wk.onRequest('reset:browser:tabs:for:next:spec', { shouldKeepTabOpen: true })

      // a fresh context + page is created for the next spec, and the previous context is torn down
      expect(mock.browser.newContext).toHaveBeenCalledTimes(newContextCallsBefore + 1)
      expect(previousContext.close).toHaveBeenCalled()
    })
  })
})
