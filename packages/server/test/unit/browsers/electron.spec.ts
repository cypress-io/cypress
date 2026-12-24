import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import _ from 'lodash'
import EE from 'events'
import { Automation } from '../../../lib/automation'
import { BrowserCriClient } from '../../../lib/browsers/browser-cri-client'
import * as electronApp from '../../../lib/util/electron-app'
import utils from '../../../lib/browsers/utils'
import { CdpAutomation, screencastOpts } from '../../../lib/browsers/cdp-protocol/cdp_automation'
import menu from '../../../lib/gui/menu'
import * as plugins from '../../../lib/plugins'
import * as Windows from '../../../lib/gui/windows'
import electron from '../../../lib/browsers/electron'
import * as savedState from '../../../lib/saved_state'
import type { BrowserLaunchOpts, RunModeVideoApi } from '@packages/types'
import { CDPSocketServer } from '@packages/socket'
import type { BrowserWindow } from 'electron'
import { getMetadataHeaderValue } from '../../../lib/browsers/constants'

vi.mock('../../../lib/automation/commands/remote_aut_script', async (importOriginal) => {
  return { ...await importOriginal<typeof import('../../../lib/automation/commands/remote_aut_script')>(), getRemoteAutScript: vi.fn(async () => 'remote AUT script') }
})

vi.mock('electron', async () => {
  const { default: electronStub } = await import('../../support/helpers/electron_stub')

  return { ...electronStub, default: electronStub }
})

const ELECTRON_PID = 10001

const isMatch = (actual: unknown, expected: unknown) => {
  try {
    expect(actual).toStrictEqual(expected)

    return true
  } catch {
    return false
  }
}

const callsWith = (mock: Mock, ...expected: unknown[]) => {
  return mock.mock.calls.filter((args) => expected.length <= args.length && isMatch(args.slice(0, expected.length), expected))
}

// unlike toHaveBeenCalledWith, matches on leading arguments and ignores any extra ones
const expectCalledWith = (mock: unknown, ...expected: unknown[]) => {
  expect(callsWith(mock as Mock, ...expected), `calls matching ${String(expected[0])}`).not.toHaveLength(0)
}

const expectNotCalledWith = (mock: unknown, ...expected: unknown[]) => {
  expect(callsWith(mock as Mock, ...expected), `calls matching ${String(expected[0])}`).toHaveLength(0)
}

// unlike expect.anything(), also matches null and undefined
const anyArg = { asymmetricMatch: () => true }

const findCallback = (args: unknown[]) => args.find((arg): arg is (...callbackArgs: unknown[]) => unknown => typeof arg === 'function')!

// invokes the callback argument of every call made with these leading arguments
const yieldTo = (mock: Mock, ...expected: unknown[]) => {
  return (...callbackArgs: unknown[]) => {
    const calls = callsWith(mock, ...expected)

    expect(calls, `calls matching ${String(expected[0])}`).not.toHaveLength(0)

    calls.forEach((args) => findCallback(args)(...callbackArgs))
  }
}

// invokes the first callback argument it is called with
const callsCallbackWith = (...callbackArgs: unknown[]) => {
  return (...args: unknown[]) => findCallback(args)(...callbackArgs)
}

const createCdpSocketServer = () => {
  const cdpSocketServer = new CDPSocketServer({ isTrustedOrigin: () => true })

  vi.spyOn(cdpSocketServer, 'attachCDPClient').mockResolvedValue(undefined)

  return cdpSocketServer
}

// calls onNewWindow the way the window open handler in lib/gui/windows does
const openNewWindow = ({ onNewWindow }: Windows.WindowOptions, parent: BrowserWindow, url: string) => {
  if (!onNewWindow) {
    throw new Error('The window options have no onNewWindow')
  }

  return onNewWindow.call(parent, {
    url,
    frameName: '',
    features: '',
    disposition: 'foreground-tab',
    referrer: { url: '', policy: 'strict-origin-when-cross-origin' },
    postBody: undefined,
  })
}

describe('lib/browsers/electron', () => {
  let protocolManager: any
  let cyPromptManager: any
  let studioManager: any
  let url: string
  let state: any
  let options: any
  let automation: any
  let win: any
  let pageCriClient: any
  let browserCriClient: any
  let stubForOpen: () => Promise<unknown>

  beforeEach(() => {
    protocolManager = {
      connectToBrowser: vi.fn().mockResolvedValue(undefined),
    }

    cyPromptManager = {
      connectToBrowser: vi.fn().mockResolvedValue(undefined),
    }

    studioManager = {
      connectToBrowser: vi.fn().mockResolvedValue(undefined),
    }

    url = 'https://foo.com'
    state = {}
    options = {
      isTextTerminal: false,
      some: 'var',
      projectRoot: '/foo/',
      onWarning: vi.fn().mockReturnValue(undefined),
      browser: {
        isHeadless: false,
      },
      onError: () => {},
      // Electron is deprecated as a test browser, so every launch resolves to the
      // legacy proxy path.
      useBrowserNetworkInterception: false,
    } as unknown as BrowserLaunchOpts & { some: string }

    automation = new Automation({
      cyNamespace: 'foo',
      cookieNamespace: 'bar',
      screenshotsFolder: 'baz',
      onServiceWorkerClientEvent: vi.fn(),
    })

    win = _.extend(new EE(), {
      isDestroyed () {
        return false
      },
      close: vi.fn(),
      loadURL: vi.fn(),
      focusOnWebView: vi.fn(),
      show: vi.fn(),
      destroy: vi.fn(),
      webContents: {
        session: {
          cookies: {
            get: vi.fn(),
            set: vi.fn(),
            remove: vi.fn(),
          },
          on: vi.fn(),
          webRequest: {
            onBeforeSendHeaders () {},
          },
          setUserAgent: vi.fn(),
          getUserAgent: vi.fn(),
          clearCache: vi.fn(),
          clearStorageData: vi.fn(),
        },
        on: vi.fn(),
        getOSProcessId: vi.fn().mockReturnValue(ELECTRON_PID),
      },
    })

    vi.spyOn(Windows, 'installExtension').mockResolvedValue(undefined)
    vi.spyOn(Windows, 'removeAllExtensions').mockReturnValue(undefined)
    vi.spyOn(electronApp, 'getRemoteDebuggingPort').mockResolvedValue('1234')
    vi.spyOn(utils, 'initializeCDP').mockResolvedValue(undefined)

    // mock CRI client during testing
    pageCriClient = {
      send: vi.fn().mockResolvedValue(undefined),
      on: vi.fn(),
      clone: vi.fn().mockResolvedValue(undefined),
    }

    browserCriClient = {
      attachToTargetUrl: vi.fn().mockResolvedValue(pageCriClient),
      currentlyAttachedTarget: pageCriClient,
      close: vi.fn().mockResolvedValue(undefined),
      getWebSocketDebuggerUrl: vi.fn().mockReturnValue('ws://debugger'),
    }

    vi.spyOn(BrowserCriClient, 'create').mockResolvedValue(browserCriClient)

    stubForOpen = () => {
      vi.spyOn(electron, '_render').mockResolvedValue(win)
      vi.spyOn(plugins, 'has').mockImplementation(() => undefined as any)
      vi.spyOn(plugins, 'execute').mockImplementation(() => undefined as any)

      return savedState.create()
      .then((savedStateInstance) => {
        expect(savedStateInstance.get).toBeTypeOf('function')

        return vi.spyOn(savedStateInstance, 'get').mockResolvedValue(state)
      })
    }
  })

  afterEach(() => {
    electron.clearInstanceState()
    vi.restoreAllMocks()
  })

  describe('.connectToNewSpec', () => {
    it('throws an error', async () => {
      expect(() => {
        // @ts-expect-error - partial browser stub
        electron.connectToNewSpec({ isHeaded: true }, { url: 'http://www.example.com' }, automation)
      }).toThrow('Attempting to connect to a new spec is not supported for electron, use open instead')
    })
  })

  describe('.open', () => {
    beforeEach(async () => {
      // shortcut to set the browserCriClient singleton variable
      // @ts-expect-error - partial launch options
      await electron._getAutomation({}, { onError: () => {} }, {})

      await stubForOpen()
    })

    it('calls render with url, state, and options', () => {
      // @ts-expect-error - browser passed by name instead of a Browser object
      return electron.open('electron', url, options, automation)
      .then(() => {
        // @ts-expect-error - automation argument omitted
        let expectedOptions = electron._defaultOptions(options.projectRoot, state, options)

        expectedOptions = Windows.defaults(expectedOptions)

        // @ts-expect-error - _render is mocked
        const preferencesKeys = _.keys(electron._render.mock.calls[0][2])

        expect(_.keys(expectedOptions)).toStrictEqual(preferencesKeys)

        // @ts-expect-error - _render is mocked
        const electronOptionsArg = electron._render.mock.calls[0][3]

        expect(electronOptionsArg.projectRoot).toBe(options.projectRoot)
        expect(electronOptionsArg.isTextTerminal).toBe(options.isTextTerminal)

        expectCalledWith(electron._render,
          url,
          automation,
        )
      })
    })

    it('returns custom object emitter interface', () => {
      // @ts-expect-error - browser passed by name instead of a Browser object
      return electron.open('electron', url, options, automation)
      .then((obj) => {
        // @ts-expect-error - browserWindow is not on the BrowserInstance type
        expect(obj.browserWindow).toBe(win)
        expect(obj.kill).toBeTypeOf('function')
        expect(obj.removeAllListeners).toBeTypeOf('function')

        expect(win.webContents.getOSProcessId).toHaveBeenCalledOnce()

        expect(obj.pid).toBe(ELECTRON_PID)
        expect(obj.allPids).toStrictEqual([ELECTRON_PID])
      })
    })

    it('executeBeforeBrowserLaunch is noop when before:browser:launch yields null', () => {
      vi.mocked(plugins.has).mockReturnValue(true)
      vi.mocked(plugins.execute).mockResolvedValue(null)

      // @ts-expect-error - browser passed by name instead of a Browser object
      return electron.open('electron', url, options, automation)
      .then(() => {
        // @ts-expect-error - _render is mocked
        const renderOptions = electron._render.mock.calls[0][2]

        expect(Object.keys(renderOptions)).toEqual(expect.arrayContaining(['onFocus', 'onNewWindow', 'onCrashed']))
      })
    })

    // https://github.com/cypress-io/cypress/issues/1992
    it('it merges in user preferences without removing essential options', () => {
      vi.mocked(plugins.has).mockReturnValue(true)
      vi.mocked(plugins.execute).mockImplementation((event) => {
        return event === 'before:browser:launch' ? Promise.resolve({ preferences: { foo: 'bar' } }) : undefined as any
      })

      // @ts-expect-error - browser passed by name instead of a Browser object
      return electron.open('electron', url, options, automation)
      .then(() => {
        // @ts-expect-error - _render is mocked
        const renderOptions = electron._render.mock.calls[0][2]

        expect(Object.keys(renderOptions)).toEqual(expect.arrayContaining(['foo', 'onFocus', 'onNewWindow', 'onCrashed']))
      })
    })

    it('installs supplied extensions from before:browser:launch and warns on failure', () => {
      vi.mocked(plugins.has).mockReturnValue(true)
      vi.mocked(plugins.execute).mockResolvedValue({ extensions: ['foo', 'bar'] })

      vi.mocked(Windows.installExtension).mockImplementation((_win, extensionPath) => {
        if (extensionPath === 'bar') {
          throw new Error('Error')
        }
      })

      // @ts-expect-error - browser passed by name instead of a Browser object
      return electron.open('electron', url, options, automation)
      .then(() => {
        expect(Windows.removeAllExtensions).toHaveBeenCalledOnce()

        expect(Windows.installExtension).toHaveBeenCalledTimes(2)
        expectCalledWith(Windows.installExtension, anyArg, 'foo')
        expectCalledWith(Windows.installExtension, anyArg, 'bar')

        expect(options.onWarning).toHaveBeenCalledOnce()

        const warning = options.onWarning.mock.calls[0][0].message

        expect(warning).toContain('Electron')
        expect(warning).toContain('bar')

        win.emit('closed')

        // called once before installing extensions, once on exit
        expect(Windows.removeAllExtensions).toHaveBeenCalledTimes(2)
      })
    })

    it('sends after:browser:launch with debugger url', () => {
      vi.mocked(plugins.has).mockReturnValue(true)
      vi.mocked(plugins.execute).mockResolvedValue(null)

      // @ts-expect-error - browser passed by name instead of a Browser object
      return electron.open('electron', url, options, automation)
      .then(() => {
        expectCalledWith(plugins.execute, 'after:browser:launch', 'electron', {
          webSocketDebuggerUrl: 'ws://debugger',
        })
      })
    })

    it('executeAfterBrowserLaunch is noop if after:browser:launch is not registered', () => {
      // @ts-expect-error - browser passed by name instead of a Browser object
      return electron.open('electron', url, options, automation)
      .then(() => {
        expectNotCalledWith(plugins.execute, 'after:browser:launch')
      })
    })
  })

  describe('._getAutomation', () => {
    it('adds the remote AUT script to every frame with experimentalDriver', async () => {
      // @ts-expect-error - partial launch options
      await electron._getAutomation({}, { onError: () => {}, experimentalDriver: true, remoteAutScript: { primaryOrigin: 'http://localhost:3500', namespace: '__cypress' } }, {})

      expectCalledWith(pageCriClient.send, 'Page.addScriptToEvaluateOnNewDocument', { source: 'remote AUT script' })
    })

    it('adds no script without it', async () => {
      // @ts-expect-error - partial launch options
      await electron._getAutomation({}, { onError: () => {} }, {})

      expectNotCalledWith(pageCriClient.send, 'Page.addScriptToEvaluateOnNewDocument', { source: 'remote AUT script' })
    })
  })

  describe('.connectProtocolToBrowser', () => {
    it('connects to the browser cri client', async () => {
      const mockCurrentlyAttachedProtocolTarget = {}

      browserCriClient.currentlyAttachedProtocolTarget = mockCurrentlyAttachedProtocolTarget
      vi.spyOn(electron, '_getBrowserCriClient').mockReturnValue(browserCriClient)

      await electron.connectProtocolToBrowser({ protocolManager: protocolManager })
      expect(pageCriClient.clone).not.toHaveBeenCalled()
      expectCalledWith(protocolManager.connectToBrowser, mockCurrentlyAttachedProtocolTarget)
    })

    it('connects to the browser cri client when the protocol target has not been created', async () => {
      const mockCurrentlyAttachedProtocolTarget = {}

      pageCriClient.clone.mockResolvedValue(mockCurrentlyAttachedProtocolTarget)
      vi.spyOn(electron, '_getBrowserCriClient').mockReturnValue(browserCriClient)

      await electron.connectProtocolToBrowser({ protocolManager: protocolManager })
      expect(pageCriClient.clone).toHaveBeenCalled()
      expectCalledWith(protocolManager.connectToBrowser, mockCurrentlyAttachedProtocolTarget)
      expect(browserCriClient.currentlyAttachedProtocolTarget).toBe(mockCurrentlyAttachedProtocolTarget)
    })

    it('throws error if there is no browser cri client', async () => {
      vi.spyOn(electron, '_getBrowserCriClient').mockReturnValue(null)

      await expect(electron.connectProtocolToBrowser({ protocolManager: protocolManager })).rejects.toThrow('Missing pageCriClient in connectProtocolToBrowser')
      expect(protocolManager.connectToBrowser).not.toHaveBeenCalled()
    })

    it('throws error if there is no page cri client', async () => {
      browserCriClient.currentlyAttachedTarget = null

      vi.spyOn(electron, '_getBrowserCriClient').mockReturnValue(browserCriClient)

      await expect(electron.connectProtocolToBrowser({ protocolManager: protocolManager })).rejects.toThrow('Missing pageCriClient in connectProtocolToBrowser')
      expect(protocolManager.connectToBrowser).not.toHaveBeenCalled()
    })
  })

  describe('.connectCyPromptToBrowser', () => {
    it('connects to the browser cri client', async () => {
      const mockCurrentlyAttachedCyPromptTarget = {}

      browserCriClient.currentlyAttachedCyPromptTarget = mockCurrentlyAttachedCyPromptTarget
      vi.spyOn(electron, '_getBrowserCriClient').mockReturnValue(browserCriClient)

      await electron.connectCyPromptToBrowser({ cyPromptManager: cyPromptManager })
      expect(pageCriClient.clone).not.toHaveBeenCalled()
      expectCalledWith(cyPromptManager.connectToBrowser, mockCurrentlyAttachedCyPromptTarget)
    })

    it('connects to the browser cri client when the cy prompt target has not been created', async () => {
      const mockCurrentlyAttachedCyPromptTarget = {}

      pageCriClient.clone.mockResolvedValue(mockCurrentlyAttachedCyPromptTarget)
      vi.spyOn(electron, '_getBrowserCriClient').mockReturnValue(browserCriClient)

      await electron.connectCyPromptToBrowser({ cyPromptManager: cyPromptManager })
      expect(pageCriClient.clone).toHaveBeenCalled()
      expectCalledWith(cyPromptManager.connectToBrowser, mockCurrentlyAttachedCyPromptTarget)
      expect(browserCriClient.currentlyAttachedCyPromptTarget).toBe(mockCurrentlyAttachedCyPromptTarget)
    })

    it('throws error if there is no browser cri client', async () => {
      vi.spyOn(electron, '_getBrowserCriClient').mockReturnValue(null)

      await expect(electron.connectCyPromptToBrowser({ cyPromptManager: cyPromptManager })).rejects.toThrow('Missing pageCriClient in connectCyPromptToBrowser')
      expect(cyPromptManager.connectToBrowser).not.toHaveBeenCalled()
    })

    it('throws error if there is no page cri client', async () => {
      browserCriClient.currentlyAttachedTarget = null

      vi.spyOn(electron, '_getBrowserCriClient').mockReturnValue(browserCriClient)

      await expect(electron.connectCyPromptToBrowser({ cyPromptManager: cyPromptManager })).rejects.toThrow('Missing pageCriClient in connectCyPromptToBrowser')
      expect(cyPromptManager.connectToBrowser).not.toHaveBeenCalled()
    })
  })

  describe('.connectStudioToBrowser', () => {
    it('connects to the browser cri client', async () => {
      const mockCurrentlyAttachedStudioTarget = {}

      browserCriClient.currentlyAttachedStudioTarget = mockCurrentlyAttachedStudioTarget
      vi.spyOn(electron, '_getBrowserCriClient').mockReturnValue(browserCriClient)

      await electron.connectStudioToBrowser({ studioManager: studioManager })
      expect(pageCriClient.clone).not.toHaveBeenCalled()
      expectCalledWith(studioManager.connectToBrowser, mockCurrentlyAttachedStudioTarget)
    })

    it('connects to the browser cri client when the studio target has not been created', async () => {
      const mockCurrentlyAttachedStudioTarget = {}

      pageCriClient.clone.mockResolvedValue(mockCurrentlyAttachedStudioTarget)
      vi.spyOn(electron, '_getBrowserCriClient').mockReturnValue(browserCriClient)

      await electron.connectStudioToBrowser({ studioManager: studioManager })
      expect(pageCriClient.clone).toHaveBeenCalled()
      expectCalledWith(studioManager.connectToBrowser, mockCurrentlyAttachedStudioTarget)
      expect(browserCriClient.currentlyAttachedStudioTarget).toBe(mockCurrentlyAttachedStudioTarget)
    })

    it('throws error if there is no browser cri client', async () => {
      vi.spyOn(electron, '_getBrowserCriClient').mockReturnValue(null)

      await expect(electron.connectStudioToBrowser({ studioManager: studioManager })).rejects.toThrow('Missing pageCriClient in connectStudioToBrowser')
      expect(studioManager.connectToBrowser).not.toHaveBeenCalled()
    })

    it('throws error if there is no page cri client', async () => {
      browserCriClient.currentlyAttachedTarget = null

      vi.spyOn(electron, '_getBrowserCriClient').mockReturnValue(browserCriClient)

      await expect(electron.connectStudioToBrowser({ studioManager: studioManager })).rejects.toThrow('Missing pageCriClient in connectStudioToBrowser')
      expect(studioManager.connectToBrowser).not.toHaveBeenCalled()
    })
  })

  describe('#closeProtocolConnection', () => {
    it('closes the protocol connection', async () => {
      const mockCurrentlyAttachedProtocolTarget = {
        close: vi.fn().mockResolvedValue(undefined),
      }

      const browserCriClient = {
        currentlyAttachedProtocolTarget: mockCurrentlyAttachedProtocolTarget,
      }

      // @ts-expect-error - partial BrowserCriClient stub
      vi.spyOn(electron, '_getBrowserCriClient').mockReturnValue(browserCriClient)

      await electron.closeProtocolConnection()

      expect(mockCurrentlyAttachedProtocolTarget.close).toHaveBeenCalled()
      expect(browserCriClient.currentlyAttachedProtocolTarget).toBeUndefined()
    })
  })

  describe('.kill', () => {
    beforeEach(async () => {
      // @ts-expect-error - partial launch options
      await electron._getAutomation({}, { onError: () => {} }, {})

      await stubForOpen()

      vi.spyOn(electron, '_getBrowserCriClient').mockReturnValue(browserCriClient)
    })

    it('does not terminate the browserCriClient if the instance is an orphaned process', async () => {
      // @ts-expect-error - browser passed by name instead of a Browser object
      const instance = await electron.open('electron', url, options, automation)

      instance.isOrphanedBrowserProcess = true
      instance.kill()

      expect(browserCriClient.close).not.toHaveBeenCalled()
    })

    it('terminates the browserCriClient otherwise', async () => {
      // @ts-expect-error - browser passed by name instead of a Browser object
      const instance = await electron.open('electron', url, options, automation)

      instance.kill()

      expect(browserCriClient.close).toHaveBeenCalled()
    })
  })

  describe('._launch', () => {
    beforeEach(() => {
      vi.spyOn(menu, 'set').mockImplementation(() => undefined)
      vi.spyOn(electron, '_clearCache').mockResolvedValue(undefined)
      vi.spyOn(electron, '_setProxy').mockResolvedValue(undefined)
      vi.spyOn(electron, '_setUserAgent').mockImplementation(() => undefined)
      vi.spyOn(electron, '_getUserAgent').mockImplementation(() => undefined)
    })

    it('sets menu.set whether or not its in headless mode', () => {
      // @ts-expect-error - partial electron options
      return electron._launch(win, url, automation, { show: true, onError: () => {} }, undefined, undefined, createCdpSocketServer())
      .then(() => {
        expectCalledWith(menu.set, { withInternalDevTools: true })
      }).then(() => {
        vi.mocked(menu.set).mockClear()

        // @ts-expect-error - partial electron options
        return electron._launch(win, url, automation, { show: false, onError: () => {} })
      }).then(() => {
        expect(menu.set).not.toHaveBeenCalled()
      })
    })

    it('sets user agent if options.userAgent', () => {
      return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
      .then(() => {
        expect(electron._setUserAgent).not.toHaveBeenCalled()
      }).then(() => {
        // @ts-expect-error - partial electron options
        return electron._launch(win, url, automation, { userAgent: 'foo', onError: () => {} }, undefined, undefined, createCdpSocketServer())
      }).then(() => {
        expectCalledWith(electron._setUserAgent, win.webContents, 'foo')
      })
    })

    it('sets proxy if options.proxyServer', () => {
      return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
      .then(() => {
        expect(electron._setProxy).not.toHaveBeenCalled()
      }).then(() => {
        // @ts-expect-error - partial electron options
        return electron._launch(win, url, automation, {
          proxyServer: 'foo',
          proxyBypassList: '<-loopback>,example.com',
          onError: () => {},
        }, undefined, undefined, createCdpSocketServer())
      }).then(() => {
        expectCalledWith(electron._setProxy, win.webContents, 'foo', '<-loopback>,example.com')
      })
    })

    it('calls win.loadURL with url', () => {
      return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
      .then(() => {
        expectCalledWith(win.loadURL, url)
      })
    })

    it('resolves with win', () => {
      return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
      .then((result) => {
        expect(result).toBe(win)
      })
    })

    // https://github.com/cypress-io/cypress/issues/2118
    it('prevents the default beforeunload prompt on will-prevent-unload so navigation is not blocked', () => {
      return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
      .then(() => {
        const call = win.webContents.on.mock.calls.find((c) => c[0] === 'will-prevent-unload')

        expect(call, 'a will-prevent-unload listener was registered').toBeDefined()

        const event = { preventDefault: vi.fn() }

        call[1](event)

        expect(event.preventDefault).toHaveBeenCalledOnce()
      })
    })

    it('pushes create:download when download begins', () => {
      const downloadItem = {
        getETag: () => '1',
        getFilename: () => 'file.csv',
        getMimeType: () => 'text/csv',
        getURL: () => 'http://localhost:1234/file.csv',
        once: vi.fn(),
      }

      win.webContents.session.on.mockImplementation((event, callback) => {
        if (event === 'will-download') {
          callback({}, downloadItem)
        }
      })

      options.downloadsFolder = 'downloads'
      vi.spyOn(automation, 'push').mockImplementation(() => undefined)

      return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
      .then(() => {
        expectCalledWith(automation.push, 'create:download', {
          id: '1',
          filePath: 'downloads/file.csv',
          mime: 'text/csv',
          url: 'http://localhost:1234/file.csv',
        })
      })
    })

    it('pushes complete:download when download is done', () => {
      const downloadItem = {
        getETag: () => '1',
        getFilename: () => 'file.csv',
        getMimeType: () => 'text/csv',
        getURL: () => 'http://localhost:1234/file.csv',
        once: vi.fn(callsCallbackWith({}, 'completed')),
      }

      win.webContents.session.on.mockImplementation((event, callback) => {
        if (event === 'will-download') {
          callback({}, downloadItem)
        }
      })

      options.downloadsFolder = 'downloads'
      vi.spyOn(automation, 'push').mockImplementation(() => undefined)

      return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
      .then(() => {
        expectCalledWith(automation.push, 'complete:download', {
          id: '1',
        })
      })
    })

    it('pushes canceled:download when download is incomplete', () => {
      const downloadItem = {
        getETag: () => '1',
        getFilename: () => 'file.csv',
        getMimeType: () => 'text/csv',
        getURL: () => 'http://localhost:1234/file.csv',
        once: vi.fn(callsCallbackWith({}, 'canceled')),
      }

      win.webContents.session.on.mockImplementation((event, callback) => {
        if (event === 'will-download') {
          callback({}, downloadItem)
        }
      })

      options.downloadsFolder = 'downloads'
      vi.spyOn(automation, 'push').mockImplementation(() => undefined)

      return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
      .then(() => {
        expectCalledWith(automation.push, 'canceled:download', {
          id: '1',
        })
      })
    })

    it('sets download behavior', () => {
      options.downloadsFolder = 'downloads'

      return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
      .then(() => {
        expectCalledWith(pageCriClient.send, 'Page.setDownloadBehavior', {
          behavior: 'allow',
          downloadPath: 'downloads',
        })
      })
    })

    it('handles download links via cdp', () => {
      return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
      .then(() => {
        expectCalledWith(utils.initializeCDP, pageCriClient, automation, false)
      })
    })

    it('expects the browser to be reset', () => {
      return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
      .then(() => {
        expect(win.webContents.session.clearStorageData).toHaveBeenCalledWith({
          storages: ['cookies', 'indexdb', 'localstorage', 'shadercache', 'serviceworkers', 'cachestorage'],
        })

        expectCalledWith(pageCriClient.send, 'Network.clearBrowserCookies')
        expectCalledWith(pageCriClient.send, 'Network.clearBrowserCache')
        expectNotCalledWith(pageCriClient.send, 'Storage.clearDataForOrigin', { origin: '*' })
      })
    })

    it('expects the video to be fully enabled if specified in the config', async () => {
      const mockWriteVideoFrame = vi.fn()
      const mockVideoApi: RunModeVideoApi = {
        onError: vi.fn(),
        videoName: '/project/cypress/videos/login.cy.ts.mp4',
        compressedVideoName: '/project/cypress/videos/login.cy.ts-compressed.mp4',
        useVideoController: vi.fn(),
        onProjectCaptureVideoFrames: vi.fn(),
        useFfmpegVideoController: vi.fn().mockResolvedValue({
          writeVideoFrame: mockWriteVideoFrame,
        }),
      }

      await electron._launch(win, url, automation, options, mockVideoApi, undefined, createCdpSocketServer())

      expectCalledWith(mockVideoApi.useFfmpegVideoController, { flushFrames: expect.any(Function) })
      expectCalledWith(pageCriClient.on, 'Page.screencastFrame', expect.any(Function))
      expectCalledWith(pageCriClient.send, 'Page.startScreencast', screencastOpts())
    })

    it('starts the screencast but does not capture the frames if video is not enabled but the app is in run mode', async () => {
      options.isTextTerminal = true

      await electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())

      expectNotCalledWith(pageCriClient.on, 'Page.screencastFrame', expect.any(Function))
      expectCalledWith(pageCriClient.send, 'Page.startScreencast', {
        format: 'jpeg',
        everyNthFrame: 2 ** 31 - 1,
        quality: 0,
      })
    })

    it('does not start the screencast if video is not enabled and the app is not in run mode', async () => {
      await electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())

      expectNotCalledWith(pageCriClient.on, 'Page.screencastFrame', expect.any(Function))
      expectNotCalledWith(pageCriClient.send, 'Page.startScreencast', anyArg)
    })

    it('registers onRequest automation middleware and calls show when requesting to be focused', () => {
      vi.spyOn(automation, 'use')

      return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
      .then(() => {
        expect(automation.use).toHaveBeenCalled()
        expect(automation.use.mock.lastCall[0].onRequest).toBeTypeOf('function')

        automation.use.mock.lastCall[0].onRequest('focus:browser:window')

        expect(win.show).toHaveBeenCalled()
      })
    })

    it('does not show a headless browser window when requesting to be focused', async () => {
      vi.spyOn(automation, 'use')
      options.browser.isHeadless = true

      await electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())

      automation.use.mock.lastCall[0].onRequest('focus:browser:window')

      expect(win.show).not.toHaveBeenCalled()
    })

    it('registers onRequest automation middleware and calls destroy when requesting to close the browser tabs', () => {
      vi.spyOn(automation, 'use')

      return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
      .then(async () => {
        expect(automation.use).toHaveBeenCalled()
        expect(automation.use.mock.lastCall[0].onRequest).toBeTypeOf('function')

        await automation.use.mock.lastCall[0].onRequest('reset:browser:tabs:for:next:spec', { shouldKeepTabOpen: true })

        expect(win.destroy).toHaveBeenCalled()
      })
    })

    describe('adding header to AUT iframe request', () => {
      beforeEach(() => {
        const frameTree = {
          frameTree: {
            childFrames: [
              {
                frame: {
                  id: 'aut-frame-id',
                  name: 'Your project: "FakeBlock"',
                },
              },
              {
                frame: {
                  id: 'spec-frame-id',
                  name: 'Your Spec: "spec.js"',
                },
              },
            ],
          },
        }

        pageCriClient.send.mockImplementation((command) => Promise.resolve(command === 'Page.getFrameTree' ? frameTree : undefined))
      })

      it('sends Fetch.enable only for Document ResourceType', async () => {
        await electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())

        expectCalledWith(pageCriClient.send, 'Fetch.enable', {
          patterns: [{
            resourceType: 'Document',
          }],
        })
      })

      // Even if a launch asks for the browser-side path, Electron's own AUT
      // header injection stays on the MITM automation - it does not hand Fetch
      // ownership to the network runtime the way chrome.ts does. The flag
      // still reaches initializeCDP - electron.ts's initializeCDP call reads
      // it the same way chrome.ts does - so in a real launch the window
      // bootstrap script would be included; this test pins the argument
      // reaching it (initializeCDP itself is stubbed in this suite, so no
      // script is actually assembled here).
      it('keeps Fetch ownership when the browser-side network path is requested', async () => {
        const onPageCriClientReady = vi.fn().mockResolvedValue(undefined)

        await electron._launch(win, url, automation, {
          ...options,
          useBrowserNetworkInterception: true,
          onPageCriClientReady,
        }, undefined, undefined, createCdpSocketServer())

        expect(onPageCriClientReady).not.toHaveBeenCalled()

        expectCalledWith(pageCriClient.send, 'Fetch.enable', {
          patterns: [{
            resourceType: 'Document',
          }],
        })

        expectCalledWith(utils.initializeCDP, pageCriClient, automation, true)
      })

      it('does not add header when not a document', async () => {
        await electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())

        yieldTo(pageCriClient.on, 'Fetch.requestPaused')({
          requestId: '1234',
          resourceType: 'Script',
        })

        expectNotCalledWith(pageCriClient.send, 'Fetch.continueRequest')
      })

      it('does not add header when it is a spec frame request', async () => {
        await electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())

        yieldTo(pageCriClient.on, 'Page.frameAttached')()

        await callsWith(pageCriClient.on, 'Fetch.requestPaused')[0][1]({
          frameId: 'spec-frame-id',
          requestId: '1234',
          resourceType: 'Document',
          request: {
            url: '/__cypress/integration/spec.js',
          },
        })

        expectCalledWith(pageCriClient.send, 'Fetch.continueRequest', {
          requestId: '1234',
        })
      })

      it('appends X-Cypress-Is-AUT-Frame header to AUT iframe request', async () => {
        await electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())

        yieldTo(pageCriClient.on, 'Page.frameAttached')()

        await callsWith(pageCriClient.on, 'Fetch.requestPaused')[0][1]({
          frameId: 'aut-frame-id',
          requestId: '1234',
          resourceType: 'Document',
          request: {
            url: 'http://localhost:3000/index.html',
            headers: {
              'X-Foo': 'Bar',
            },
          },
        })

        expectCalledWith(pageCriClient.send, 'Fetch.continueRequest', {
          requestId: '1234',
          headers: [
            {
              name: 'X-Foo',
              value: 'Bar',
            },
            {
              name: 'X-Cypress-Is-AUT-Frame',
              value: getMetadataHeaderValue(),
            },
          ],
        })
      })

      it('gets frame tree on Page.frameAttached', async () => {
        await electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())

        yieldTo(pageCriClient.on, 'Page.frameAttached')()

        expectCalledWith(pageCriClient.send, 'Page.getFrameTree')
      })

      it('gets frame tree on Page.frameDetached', async () => {
        await electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())

        yieldTo(pageCriClient.on, 'Page.frameDetached')()

        expectCalledWith(pageCriClient.send, 'Page.getFrameTree')
      })

      it('connects the protocol manager to the browser', async () => {
        const mockCurrentlyAttachedProtocolTarget = {}

        pageCriClient.clone.mockResolvedValue(mockCurrentlyAttachedProtocolTarget)

        await electron._launch(win, url, automation, options, undefined, protocolManager, createCdpSocketServer())

        expectCalledWith(protocolManager.connectToBrowser, mockCurrentlyAttachedProtocolTarget)
      })
    })
  })

  describe('setUserAgent with experimentalModifyObstructiveThirdPartyCode', () => {
    let userAgent

    beforeEach(() => {
      userAgent = ''
      win.webContents.session.getUserAgent.mockImplementation(() => userAgent)
    })

    describe('disabled', () => {
      it('does not attempt to replace the user agent', () => {
        options.experimentalModifyObstructiveThirdPartyCode = false

        return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
        .then(() => {
          expect(win.webContents.session.setUserAgent).not.toHaveBeenCalled()
          expectNotCalledWith(pageCriClient.send, 'Network.setUserAgentOverride', {
            userAgent,
          })
        })
      })
    })

    describe('enabled and attempts to replace obstructive user agent string containing:', () => {
      beforeEach(() => {
        options.experimentalModifyObstructiveThirdPartyCode = true
      })

      it('does not attempt to replace the user agent if the user passes in an explicit user agent', () => {
        userAgent = 'barbaz'
        options.experimentalModifyObstructiveThirdPartyCode = false
        options.userAgent = 'foobar'

        return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
        .then(() => {
          expectCalledWith(win.webContents.session.setUserAgent, 'foobar')
          expectNotCalledWith(win.webContents.session.setUserAgent, 'barbaz')
          expectCalledWith(pageCriClient.send, 'Network.setUserAgentOverride', {
            userAgent: 'foobar',
          })
        })
      })

      it('versioned cypress', () => {
        userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Cypress/10.0.3 Chrome/100.0.4896.75 Electron/18.0.4 Safari/537.36'

        return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
        .then(() => {
          const expectedUA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/100.0.4896.75 Safari/537.36'

          expectCalledWith(win.webContents.session.setUserAgent, expectedUA)
          expectCalledWith(pageCriClient.send, 'Network.setUserAgentOverride', {
            userAgent: expectedUA,
          })
        })
      })

      it('development cypress', () => {
        userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Cypress/0.0.0-development Chrome/100.0.4896.75 Electron/18.0.4 Safari/537.36'

        return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
        .then(() => {
          const expectedUA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/100.0.4896.75 Safari/537.36'

          expectCalledWith(win.webContents.session.setUserAgent, expectedUA)
          expectCalledWith(pageCriClient.send, 'Network.setUserAgentOverride', {
            userAgent: expectedUA,
          })
        })
      })

      it('older Windows user agent', () => {
        userAgent = 'Mozilla/5.0 (Windows NT 6.1; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) electron/1.0.0 Chrome/53.0.2785.113 Electron/1.4.3 Safari/537.36'

        return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
        .then(() => {
          const expectedUA = 'Mozilla/5.0 (Windows NT 6.1; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/53.0.2785.113 Safari/537.36'

          expectCalledWith(win.webContents.session.setUserAgent, expectedUA)
          expectCalledWith(pageCriClient.send, 'Network.setUserAgentOverride', {
            userAgent: expectedUA,
          })
        })
      })

      it('newer Windows user agent', () => {
        userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Teams/1.5.00.4689 Chrome/85.0.4183.121 Electron/10.4.7 Safari/537.36'

        return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
        .then(() => {
          const expectedUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Teams/1.5.00.4689 Chrome/85.0.4183.121 Safari/537.36'

          expectCalledWith(win.webContents.session.setUserAgent, expectedUA)
          expectCalledWith(pageCriClient.send, 'Network.setUserAgentOverride', {
            userAgent: expectedUA,
          })
        })
      })

      it('Linux user agent', () => {
        userAgent = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Typora/0.9.93 Chrome/83.0.4103.119 Electron/9.0.5 Safari/E7FBAF'

        return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
        .then(() => {
          const expectedUA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Typora/0.9.93 Chrome/83.0.4103.119 Safari/E7FBAF'

          expectCalledWith(win.webContents.session.setUserAgent, expectedUA)
          expectCalledWith(pageCriClient.send, 'Network.setUserAgentOverride', {
            userAgent: expectedUA,
          })
        })
      })

      it('older MacOS user agent', () => {
        // this user agent containing Cypress was actually a common UA found on a website for Electron purposes...
        userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Cypress/8.3.0 Chrome/91.0.4472.124 Electron/13.1.7 Safari/537.36'

        return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
        .then(() => {
          const expectedUA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'

          expectCalledWith(win.webContents.session.setUserAgent, expectedUA)
          expectCalledWith(pageCriClient.send, 'Network.setUserAgentOverride', {
            userAgent: expectedUA,
          })
        })
      })

      it('newer MacOS user agent', () => {
        userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/100.0.4896.75 Safari/537.36'

        return electron._launch(win, url, automation, options, undefined, undefined, createCdpSocketServer())
        .then(() => {
          const expectedUA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/100.0.4896.75 Safari/537.36'

          expectCalledWith(win.webContents.session.setUserAgent, expectedUA)
          expectCalledWith(pageCriClient.send, 'Network.setUserAgentOverride', {
            userAgent: expectedUA,
          })
        })
      })
    })
  })

  describe('._getAutomation take:screenshot', () => {
    let captureScreenshot: Mock

    const takeScreenshot = async (launchOptions: Record<string, unknown>) => {
      // @ts-expect-error - partial launch options
      const automationInstance = await electron._getAutomation(win, { onError: () => {}, ...launchOptions }, automation)

      return automationInstance.onRequest('take:screenshot', {} as any)
    }

    beforeEach(() => {
      captureScreenshot = vi.fn().mockResolvedValue('data:image/png;base64,iVBORw0KGgo=')
      // @ts-expect-error - partial CdpAutomation
      vi.spyOn(CdpAutomation, 'create').mockResolvedValue({ onRequest: captureScreenshot })
    })

    it('wraps the screenshot in a screencast in open mode without video', async () => {
      const result = await takeScreenshot({ isTextTerminal: false })

      expect(result).toBe('data:image/png;base64,iVBORw0KGgo=')
      expect(pageCriClient.send.mock.calls.map(([command]) => command)).toStrictEqual(['Page.startScreencast', 'Page.stopScreencast'])
      expect(pageCriClient.send).toHaveBeenCalledWith('Page.startScreencast', screencastOpts())
      expect(pageCriClient.send.mock.invocationCallOrder[0]).toBeLessThan(captureScreenshot.mock.invocationCallOrder[0])
      expect(captureScreenshot.mock.invocationCallOrder[0]).toBeLessThan(pageCriClient.send.mock.invocationCallOrder[1])
    })

    it('swaps the run-mode no-op screencast for a real one around the screenshot and restores it when video is disabled', async () => {
      const result = await takeScreenshot({ isTextTerminal: true })

      expect(result).toBe('data:image/png;base64,iVBORw0KGgo=')
      expect(pageCriClient.send.mock.calls).toStrictEqual([
        ['Page.stopScreencast'],
        ['Page.startScreencast', screencastOpts()],
        ['Page.stopScreencast'],
        ['Page.startScreencast', { format: 'jpeg', everyNthFrame: 2 ** 31 - 1, quality: 0 }],
      ])

      expect(pageCriClient.send.mock.invocationCallOrder[1]).toBeLessThan(captureScreenshot.mock.invocationCallOrder[0])
      expect(captureScreenshot.mock.invocationCallOrder[0]).toBeLessThan(pageCriClient.send.mock.invocationCallOrder[2])
    })

    it('keeps the real screencast running until the last overlapping screenshot finishes', async () => {
      let finishFirstCapture: (dataUrl: string) => void = () => {}

      captureScreenshot
      .mockImplementationOnce(() => new Promise((resolve) => finishFirstCapture = resolve))
      .mockResolvedValueOnce('data:image/png;base64,c2Vjb25k')

      // @ts-expect-error - partial launch options
      const automationInstance = await electron._getAutomation(win, { onError: () => {}, isTextTerminal: true }, automation)
      const firstScreenshot = automationInstance.onRequest('take:screenshot', {} as any)

      await vi.waitFor(() => expect(captureScreenshot).toHaveBeenCalledTimes(1))

      await expect(automationInstance.onRequest('take:screenshot', {} as any)).resolves.toBe('data:image/png;base64,c2Vjb25k')

      finishFirstCapture('data:image/png;base64,Zmlyc3Q=')

      await expect(firstScreenshot).resolves.toBe('data:image/png;base64,Zmlyc3Q=')
      expect(pageCriClient.send.mock.calls).toStrictEqual([
        ['Page.stopScreencast'],
        ['Page.startScreencast', screencastOpts()],
        ['Page.stopScreencast'],
        ['Page.startScreencast', { format: 'jpeg', everyNthFrame: 2 ** 31 - 1, quality: 0 }],
      ])

      expect(captureScreenshot.mock.invocationCallOrder[1]).toBeLessThan(pageCriClient.send.mock.invocationCallOrder[2])
    })

    it('restores the run-mode no-op screencast when the screenshot fails', async () => {
      captureScreenshot.mockRejectedValue(new Error('The browser responded with an error when Cypress attempted to take a screenshot.'))

      await expect(takeScreenshot({ isTextTerminal: true })).rejects.toThrow('attempted to take a screenshot')
      expect(pageCriClient.send.mock.calls.at(-1)).toStrictEqual(['Page.startScreencast', { format: 'jpeg', everyNthFrame: 2 ** 31 - 1, quality: 0 }])
    })

    it('leaves the video screencast running when video is enabled', async () => {
      const result = await takeScreenshot({ isTextTerminal: true, videoApi: {} })

      expect(result).toBe('data:image/png;base64,iVBORw0KGgo=')
      expectNotCalledWith(pageCriClient.send, 'Page.startScreencast', anyArg)
      expectNotCalledWith(pageCriClient.send, 'Page.stopScreencast')
    })
  })

  describe('._render', () => {
    let newWin: any
    let preferences: any

    beforeEach(() => {
      newWin = {
        maximize: vi.fn(),
        setSize: vi.fn(),
        show: vi.fn(),
        destroy: vi.fn(),
        webContents: win.webContents,
      }

      preferences = { ...options }

      vi.spyOn(menu, 'set').mockImplementation(() => undefined)
      vi.spyOn(electron, '_setProxy').mockResolvedValue(undefined)
      vi.spyOn(electron, '_launch').mockResolvedValue(newWin)

      vi.spyOn(Windows, 'create').mockReturnValue(newWin)
    })

    it('creates window instance and calls launch with window', () => {
      return electron._render(url, automation, preferences, options)
      .then(() => {
        expectCalledWith(Windows.create, options.projectRoot, options)
        expect(newWin.setSize).not.toHaveBeenCalled()
        expectCalledWith(electron._launch, newWin, url, automation, preferences)
      })
    })

    it('calls setSize on electron window if headless', () => {
      const headlessPreferences = { ...preferences, browser: { isHeadless: true }, width: 100, height: 200 }

      return electron._render(url, automation, headlessPreferences, options)
      .then(() => {
        expect(newWin.maximize).not.toHaveBeenCalled()
        expectCalledWith(newWin.setSize, 100, 200)
      })
    })

    it('maximizes electron window if headed and not interactive', () => {
      options.isTextTerminal = true

      return electron._render(url, automation, preferences, options)
      .then(() => {
        expect(newWin.maximize).toHaveBeenCalled()
      })
    })

    it('does not maximize electron window if interactive', () => {
      options.isTextTerminal = false

      return electron._render(url, automation, preferences, options)
      .then(() => {
        expect(newWin.maximize).not.toHaveBeenCalled()
      })
    })
  })

  describe('._defaultOptions', () => {
    beforeEach(() => {
      vi.spyOn(menu, 'set').mockImplementation(() => undefined)
    })

    it('uses default width if there isn\'t one saved', () => {
      // @ts-expect-error - automation argument omitted
      const opts = electron._defaultOptions('/foo', state, options)

      expect(opts.width).toBe(1280)
    })

    it('uses saved width if there is one', () => {
      // @ts-expect-error - automation argument omitted
      const opts = electron._defaultOptions('/foo', { browserWidth: 1024 }, options)

      expect(opts.width).toBe(1024)
    })

    it('uses default height if there isn\'t one saved', () => {
      // @ts-expect-error - automation argument omitted
      const opts = electron._defaultOptions('/foo', state, options)

      expect(opts.height).toBe(720)
    })

    it('uses saved height if there is one', () => {
      // @ts-expect-error - automation argument omitted
      const opts = electron._defaultOptions('/foo', { browserHeight: 768 }, options)

      expect(opts.height).toBe(768)
    })

    it('uses saved x if there is one', () => {
      // @ts-expect-error - automation argument omitted
      const opts = electron._defaultOptions('/foo', { browserX: 200 }, options)

      expect(opts.x).toBe(200)
    })

    it('uses saved y if there is one', () => {
      // @ts-expect-error - automation argument omitted
      const opts = electron._defaultOptions('/foo', { browserY: 300 }, options)

      expect(opts.y).toBe(300)
    })

    it('tracks browser state', () => {
      // @ts-expect-error - automation argument omitted
      const opts = electron._defaultOptions('/foo', { browserY: 300 }, options)

      const args = _.pick(opts.trackState, 'width', 'height', 'x', 'y', 'devTools')

      expect(args).toStrictEqual({
        width: 'browserWidth',
        height: 'browserHeight',
        x: 'browserX',
        y: 'browserY',
        devTools: 'isBrowserDevToolsOpen',
      })
    })

    it('.onFocus', () => {
      const headlessOpts = electron._defaultOptions('/foo', state, { ...options, browser: { isHeadless: false } }, automation)

      headlessOpts.onFocus!()
      expectCalledWith(menu.set, { withInternalDevTools: true })

      vi.mocked(menu.set).mockClear()

      const headedOpts = electron._defaultOptions('/foo', state, { ...options, browser: { isHeadless: true } }, automation)

      headedOpts.onFocus!()

      expect(menu.set).not.toHaveBeenCalled()
    })

    describe('.onNewWindow', () => {
      beforeEach(() => {
        vi.spyOn(electron, '_launchChild').mockResolvedValue(win)
      })

      it('passes along url, parent window and options', () => {
        const opts = electron._defaultOptions(options.projectRoot, state, options, automation)

        const parentWindow: any = {
          on: vi.fn(),
        }

        openNewWindow(opts, parentWindow, url)

        expectCalledWith(electron._launchChild, url, parentWindow, options.projectRoot, state, options, automation)
      })

      it('adds pid of new BrowserWindow to allPids list', async () => {
        // shortcut to set the browserCriClient singleton variable
        // @ts-expect-error - partial launch options
        await electron._getAutomation({}, { onError: () => {} }, {})

        // @ts-expect-error - automation argument omitted
        const opts = electron._defaultOptions(options.projectRoot, state, options)

        const NEW_WINDOW_PID = ELECTRON_PID * 2

        const child = _.cloneDeep(win)

        child.webContents.getOSProcessId = vi.fn().mockReturnValue(NEW_WINDOW_PID)

        vi.mocked(electron._launchChild).mockResolvedValue(child)

        return stubForOpen()
        .then(() => {
          // @ts-expect-error - browser passed by name instead of a Browser object
          return electron.open('electron', url, opts, automation)
        }).then((instance) => {
          return openNewWindow(opts, win, url)
          .then(() => {
            expect(instance.allPids).toStrictEqual([ELECTRON_PID, NEW_WINDOW_PID])
          })
        })
      })
    })
  })

  describe('._launchChild window visibility', () => {
    const childShow = async (isTextTerminal: boolean, isHeadless: boolean) => {
      const parent = { getPosition: () => [4, 2] }
      // Safe because only the options `create` was called with are read, never the window it returns
      const create = vi.spyOn(Windows, 'create').mockReturnValue({} as any)

      vi.spyOn(electron, '_launch').mockResolvedValue({} as any)

      await electron._launchChild('http://child', parent, '/project', {}, { isTextTerminal, browser: { isHeadless } }, automation)

      return create.mock.lastCall?.[1].show
    }

    it('shows a child window of a headed browser in open mode', async () => {
      expect(await childShow(false, false)).toBe(true)
    })

    it('hides a child window of a headless browser in open mode', async () => {
      expect(await childShow(false, true)).toBe(false)
    })

    it('hides a child window in run mode', async () => {
      expect(await childShow(true, false)).toBe(false)
    })
  })

  describe('._launchChild', () => {
    let parentWin: any
    let childWin: any

    const makeWindow = () => {
      return _.extend(new EE(), {
        isDestroyed: vi.fn().mockReturnValue(false),
        destroy: vi.fn(),
        loadURL: vi.fn().mockResolvedValue(undefined),
        webContents: new EE(),
      })
    }

    const launchChild = (launchOptions = options, parent = parentWin) => {
      return electron._launchChild('https://child.example.com', parent, options.projectRoot, state, launchOptions, automation)
    }

    const childOptions = () => vi.mocked(Windows.create).mock.lastCall![1]

    beforeEach(() => {
      parentWin = _.extend(new EE(), { getPosition: () => [4, 2] })
      childWin = makeWindow()

      // Safe because the spec's windows stub only the members _launch and onNewWindow use
      vi.spyOn(Windows, 'create').mockReturnValue(childWin as any)
      vi.spyOn(electron, '_launch')
      vi.spyOn(menu, 'set').mockImplementation(() => undefined)
      vi.spyOn(electron, '_clearCache').mockResolvedValue(undefined)
    })

    it('creates the child window and loads the url in it', async () => {
      await expect(launchChild()).resolves.toBe(childWin)

      expect(Windows.create).toHaveBeenCalledOnce()
      expectCalledWith(Windows.create, options.projectRoot)
      expect(childOptions().minWidth).toBe(100)
      expect(childOptions().minHeight).toBe(100)
      expectCalledWith(electron._launch, childWin, 'https://child.example.com', automation, childOptions())
      expectCalledWith(childWin.loadURL, 'https://child.example.com')
    })

    it('offsets it from parent by 100px', async () => {
      await launchChild()

      expect(childOptions().x).toBe(104)
      expect(childOptions().y).toBe(102)
    })

    it('does not track the window state', async () => {
      await launchChild()

      expect(childOptions().trackState).toBe(false)
    })

    it('passes along web security', async () => {
      await launchChild({ ...options, chromeWebSecurity: false })

      expect(childOptions()).toHaveProperty('chromeWebSecurity', false)
    })

    it('sets menu with dev tools on creation', async () => {
      await launchChild()

      expect(menu.set).toHaveBeenCalledOnce()
      expectCalledWith(menu.set, { withInternalDevTools: true })
    })

    it('sets menu with dev tools on focus', async () => {
      await launchChild()

      vi.mocked(menu.set).mockClear()
      childOptions().onFocus!()

      expect(menu.set).toHaveBeenCalledOnce()
      expectCalledWith(menu.set, { withInternalDevTools: true })
    })

    describe('when opened through onNewWindow', () => {
      const openChild = () => {
        const opts = electron._defaultOptions(options.projectRoot, state, options, automation)

        return openNewWindow(opts, parentWin, 'https://child.example.com')
      }

      // Electron rejects a failed load with this message, errno and code
      const loadError = (errno: number, code: string, failedUrl: string) => {
        return Object.assign(new Error(`${code} (${errno}) loading '${failedUrl}'`), { errno, code, url: failedUrl })
      }

      it('proceeds when the parent window closes before the child finishes launching', async () => {
        vi.mocked(electron._launch).mockImplementationOnce(async () => {
          parentWin.emit('closed')

          throw loadError(-3, 'ERR_ABORTED', 'https://child.example.com/')
        })

        await expect(openChild()).resolves.toBeUndefined()
      })

      it('proceeds when the child window is destroyed while launching', async () => {
        vi.mocked(electron._launch).mockRejectedValueOnce(new TypeError('Object has been destroyed'))

        await expect(openChild()).resolves.toBeUndefined()
      })

      it('proceeds when the child window fails to load with ERR_FAILED', async () => {
        vi.mocked(electron._launch).mockRejectedValueOnce(loadError(-2, 'ERR_FAILED', 'https://child.example.com/'))

        await expect(openChild()).resolves.toBeUndefined()
      })

      it('rethrows any other error launching the child window', async () => {
        const err = loadError(-105, 'ERR_NAME_NOT_RESOLVED', 'https://child.example.com/')

        vi.mocked(electron._launch).mockRejectedValueOnce(err)

        await expect(openChild()).rejects.toBe(err)
      })

      it('destroys the child window when the parent window is closed', async () => {
        await openChild()

        parentWin.emit('close')

        expect(childWin.destroy).toHaveBeenCalledOnce()
      })

      it('does not destroy the child window when it is already destroyed', async () => {
        await openChild()

        childWin.isDestroyed.mockReturnValue(true)
        parentWin.emit('close')

        expect(childWin.destroy).not.toHaveBeenCalled()
      })

      it('does the same things for children of the child window', async () => {
        const grandchildWin = makeWindow()

        childWin.getPosition = () => [104, 102]

        await openChild()

        vi.mocked(Windows.create).mockReturnValue(grandchildWin as any)

        await openNewWindow(childOptions(), childWin, 'https://grandchild.example.com')

        expect(Windows.create).toHaveBeenCalledTimes(2)
        expect(childOptions().x).toBe(204)
        expect(childOptions().y).toBe(202)
        expectCalledWith(electron._launch, grandchildWin, 'https://grandchild.example.com', automation)

        childWin.emit('close')

        expect(grandchildWin.destroy).toHaveBeenCalledOnce()
      })
    })
  })

  describe('._setProxy', () => {
    it('sets proxy rules for webContents', () => {
      const webContents = {
        session: {
          setProxy: vi.fn().mockResolvedValue(undefined),
        },
      }

      return electron._setProxy(webContents, 'proxy rules')
      .then(() => {
        expectCalledWith(webContents.session.setProxy, {
          proxyRules: 'proxy rules',
        })
      })
    })

    it('sets configured proxy bypass rules for webContents', () => {
      const webContents = {
        session: {
          setProxy: vi.fn().mockResolvedValue(undefined),
        },
      }

      return electron._setProxy(webContents, 'proxy rules', 'localhost,example.com')
      .then(() => {
        expectCalledWith(webContents.session.setProxy, {
          proxyRules: 'proxy rules',
          proxyBypassRules: 'localhost,example.com',
        })
      })
    })
  })
})
