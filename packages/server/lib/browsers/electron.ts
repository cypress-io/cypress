import _ from 'lodash'
import EE from 'events'
import path from 'path'
import Debug from 'debug'
import menu from '../gui/menu'
import * as Windows from '../gui/windows'
import { CdpAutomation, screencastOpts } from './cdp-protocol/cdp_automation'
import * as savedState from '../saved_state'
import utils from './utils'
import * as errors from '../errors'
import type { Browser, BrowserInstance, GracefulShutdownOptions } from './types'
// tslint:disable-next-line no-implicit-dependencies - electron dep needs to be defined
import type { BrowserWindow } from 'electron'
import type { Automation } from '../automation'
import type { BrowserLaunchOpts, Preferences, ProtocolManagerShape, CyPromptManagerShape, StudioManagerShape, RunModeVideoApi } from '@packages/types'
import type { CDPSocketServer } from '@packages/socket'
import memory from './memory'
import { BrowserCriClient } from './browser-cri-client'
import { getRemoteDebuggingPort } from '../util/electron-app'
import type { CriClient } from './cdp-protocol/cri-client'

// TODO: unmix these two types
type ElectronOpts = Windows.WindowOptions & BrowserLaunchOpts

const debug = Debug('cypress:server:browsers:electron')

// additional events that are nice to know about to be logged
// https://electronjs.org/docs/api/browser-window#instance-events
const ELECTRON_DEBUG_EVENTS = [
  'close',
  'responsive',
  'session-end',
  'unresponsive',
]

let instance: BrowserInstance | null = null
let browserCriClient: BrowserCriClient | null = null

// Outlives each spec's window, so the reset when the next spec launches can
// clear the origins the previous spec's window requested.
const storageOrigins = new Set<string>()

const tryToCall = function (win, method) {
  try {
    if (!win.isDestroyed()) {
      if (_.isString(method)) {
        return win[method]()
      }

      return method()
    }
  } catch (err) {
    return debug('got error calling window method:', err.stack)
  }
}

const _getAutomation = async function (win, options: BrowserLaunchOpts, parent) {
  if (!options.onError) throw new Error('Missing onError in electron#_launch')

  const port = await getRemoteDebuggingPort()

  if (!browserCriClient) {
    debug(`browser CRI is not set. Creating...`)
    browserCriClient = await BrowserCriClient.create({
      hosts: ['127.0.0.1'],
      port: Number(port),
      browserName: 'electron',
      onAsynchronousError: options.onError,
      onReconnect: () => {},
      fullyManageTabs: true,
      onServiceWorkerClientEvent: parent.onServiceWorkerClientEvent,
    })
  }

  const pageCriClient = await browserCriClient.attachToTargetUrl('about:blank')

  const sendClose = async () => {
    debug(`sendClose called, browserCriClient is set? ${!!browserCriClient}`)
    if (browserCriClient) {
      const gracefulShutdown = true

      await browserCriClient.close(gracefulShutdown)
    }

    win.destroy()
  }

  const automation = await CdpAutomation.create(pageCriClient.send, pageCriClient.on, pageCriClient.off, sendClose, parent, undefined, false, false, storageOrigins)

  automation.browserAcceptsBeforeUnloadDialogs = true

  if (options.remoteAutScript) {
    await automation.addRemoteAutScript(options.remoteAutScript)
  }

  const startCaptureScreencast = async () => {
    if (options.isTextTerminal) {
      await pageCriClient.send('Page.stopScreencast')
    }

    await pageCriClient.send('Page.startScreencast', screencastOpts())
  }

  const endCaptureScreencast = async () => {
    await pageCriClient.send('Page.stopScreencast')

    if (options.isTextTerminal) {
      await startNoopScreencast(pageCriClient)
    }
  }

  // A capture that outlives its cy.screenshot() timeout overlaps the failure screenshot, so the
  // screencast is swapped once for all captures in flight rather than per capture.
  let capturesInFlight = 0
  let screencastSwap: Promise<unknown> = Promise.resolve()

  const swapScreencast = (swap: () => Promise<void>) => {
    screencastSwap = screencastSwap.catch(_.noop).then(swap)

    return screencastSwap
  }

  automation.onRequest = _.wrap(automation.onRequest, async (fn, message, data) => {
    switch (message) {
      case 'take:screenshot': {
        if (options.videoApi) {
          return fn(message, data)
        }

        // Page.captureScreenshot waits for a new frame, and on a page that isn't changing only a
        // screencast with a real frame rate makes Electron produce one. The no-op screencast doesn't.
        if (capturesInFlight++ === 0) {
          swapScreencast(startCaptureScreencast).catch(_.noop)
        }

        try {
          await screencastSwap

          return await fn(message, data)
        } finally {
          if (--capturesInFlight === 0) {
            await swapScreencast(endCaptureScreencast)
          }
        }
      }
      case 'focus:browser:window': {
        // A headless browser window is hidden on purpose
        if (!options.browser.isHeadless) {
          win.show()
        }

        return
      }
      default: {
        return fn(message, data)
      }
    }
  })

  return automation
}

function _installExtensions (win: BrowserWindow, extensionPaths: string[], options) {
  Windows.removeAllExtensions(win)

  return Promise.all(extensionPaths.map((extensionPath) => {
    try {
      return Windows.installExtension(win, extensionPath)
    } catch (error) {
      return options.onWarning(errors.get('EXTENSION_NOT_LOADED', 'Electron', extensionPath))
    }
  }))
}

async function recordVideo (cdpAutomation: CdpAutomation, videoApi: RunModeVideoApi) {
  const { writeVideoFrame } = await videoApi.useFfmpegVideoController({
    flushFrames: (write) => cdpAutomation.writeCurrentVideoFrame(write),
  })

  await cdpAutomation.startVideoRecording(writeVideoFrame, screencastOpts())
}

// Start video legitimately if we have a video api. Otherwise, if we're in run mode, start a dummy screencast to prevent:
// https://github.com/electron/electron/issues/45398
async function handleVideo (handleVideoOptions: { pageCriClient: CriClient, cdpAutomation: CdpAutomation, videoApi?: RunModeVideoApi, options: BrowserLaunchOpts }) {
  const { pageCriClient, cdpAutomation, videoApi, options } = handleVideoOptions

  if (videoApi) {
    await recordVideo(cdpAutomation, videoApi)
  } else if (options.isTextTerminal) {
    await startNoopScreencast(pageCriClient)
  }
}

// To prevent https://github.com/electron/electron/issues/45398, we start a dummy screen cast with a quality of 0
// and only capture every 2^32 - 1 frames without listening to any frames. This is effectively a no-op, but it
// prevents the issue from occurring.
function startNoopScreencast (pageCriClient: CriClient) {
  return pageCriClient.send('Page.startScreencast', {
    format: 'jpeg',
    everyNthFrame: 2 ** 31 - 1,
    quality: 0,
  })
}

export = {
  _defaultOptions (projectRoot: string | undefined, state: Preferences, options: BrowserLaunchOpts, automation: Automation): ElectronOpts {
    // onNewWindow's own `this` is the window that opened the child, so it
    // reaches this module through launchChild
    const launchChild = (url: string, parent: BrowserWindow) => this._launchChild(url, parent, projectRoot, state, options, automation)

    const defaults: Windows.WindowOptions = {
      x: state.browserX || undefined,
      y: state.browserY || undefined,
      width: state.browserWidth || 1280,
      height: state.browserHeight || 720,
      minWidth: 100,
      minHeight: 100,
      devTools: state.isBrowserDevToolsOpen || undefined,
      contextMenu: true,
      partition: this._getPartition(options),
      trackState: {
        width: 'browserWidth',
        height: 'browserHeight',
        x: 'browserX',
        y: 'browserY',
        devTools: 'isBrowserDevToolsOpen',
      },
      webPreferences: {
        sandbox: true,
      },
      show: !options.browser.isHeadless,
      // prevents a tiny 1px padding around the window
      // causing screenshots/videos to be off by 1px
      resizable: !options.browser.isHeadless,
      async onCrashed () {
        // Synchronously mark sibling CRI clients (which share the same targetId)
        // as crashed. Each sibling has its own websocket and its own listener for
        // Target.targetCrashed, but those listeners fire when Chromium happens
        // to deliver the event on that connection — which can be after spec
        // cleanup runs. Without this propagation, the protocol's `afterSpec`
        // hook can call `cdpClient.send` on a crashed page and hang forever.
        // See the chrome.ts handler for the analogous case.
        browserCriClient?.currentlyAttachedProtocolTarget?.markCrashed()
        browserCriClient?.currentlyAttachedCyPromptTarget?.markCrashed()
        browserCriClient?.currentlyAttachedStudioTarget?.markCrashed()

        const err = errors.get('RENDERER_CRASHED', 'Electron')

        await memory.endProfiling()

        if (!options.onError) {
          errors.log(err)
          throw new Error('Missing onError in onCrashed')
        }

        options.onError(err)
      },
      onFocus () {
        if (!options.browser.isHeadless) {
          return menu.set({ withInternalDevTools: true })
        }
      },
      async onNewWindow (this: BrowserWindow, { url }) {
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- nulled once the window closes, which `this` can't be
        let _win: BrowserWindow | null = this

        _win.on('closed', () => {
          // in some cases, the browser/test will close before _launchChild completes, leaving a destroyed/stale window object.
          // in these cases, we want to proceed to the next test/open window without critically failing
          _win = null
        })

        try {
          const child = await launchChild(url, _win)

          // close child on parent close
          _win.on('close', () => {
            if (!child.isDestroyed()) {
              child.destroy()
            }
          })

          // add this pid to list of pids
          tryToCall(child, () => {
            if (instance && instance.pid) {
              if (!instance.allPids) throw new Error('Missing allPids!')

              instance.allPids.push(child.webContents.getOSProcessId())
            }
          })
        } catch (e) {
          // sometimes the launch fails first before the closed event is emitted on the window object
          // in this case, check to see if the load failed with error code -2 or if the object (window) was destroyeds
          if (_win === null || e.message.includes('Object has been destroyed') || (e?.errno === -2 && e?.code === 'ERR_FAILED')) {
            debug(`The window was closed while launching the child process. This usually means the browser or test errored before fully completing the launch process. Cypress will proceed to the next test`)
          } else {
            throw e
          }
        }
      },
    }

    return _.defaultsDeep({}, options, defaults)
  },

  _getAutomation,

  async _render (url: string, automation: Automation, preferences, options: ElectronOpts, cdpSocketServer?: any) {
    const win = Windows.create(options.projectRoot, preferences)

    if (preferences.browser.isHeadless) {
      // seemingly the only way to force headless to a certain screen size
      // electron BrowserWindow constructor is not respecting width/height preferences
      win.setSize(preferences.width, preferences.height)
    } else if (options.isTextTerminal) {
      // we maximize in headed mode as long as it's run mode
      // this is consistent with chrome+firefox headed
      win.maximize()
    }

    return await this._launch(win, url, automation, preferences, options.videoApi, options.protocolManager, cdpSocketServer)
  },

  _launchChild (url, parent, projectRoot, state, options, automation) {
    const [parentX, parentY] = parent.getPosition()

    const electronOptions = this._defaultOptions(projectRoot, state, options, automation)

    _.extend(electronOptions, {
      x: parentX + 100,
      y: parentY + 100,
      trackState: false,
      // in run mode, force new windows to automatically open with show: false
      // this prevents window.open inside of javascript client code to cause a new BrowserWindow instance to open
      // https://github.com/cypress-io/cypress/issues/123
      // A headless browser's windows stay hidden in open mode too
      show: !options.isTextTerminal && !options.browser.isHeadless,
    })

    const win = Windows.create(projectRoot, electronOptions)

    return this._launch(win, url, automation, electronOptions)
  },

  async _launch (win: BrowserWindow, url: string, automation: Automation, options: ElectronOpts, videoApi?: RunModeVideoApi, protocolManager?: ProtocolManagerShape, cdpSocketServer?: CDPSocketServer) {
    if (options.show) {
      menu.set({ withInternalDevTools: true })
    }

    ELECTRON_DEBUG_EVENTS.forEach((e) => {
      // @ts-expect-error mapping strings to event names is failing typecheck
      win.on(e, () => {
        debug('%s fired on the BrowserWindow %o', e, { browserWindowUrl: url })
      })
    })

    // When the page under test registers a `beforeunload` handler that requests a
    // confirmation prompt (e.g. `window.onbeforeunload = () => 'msg'` or setting
    // `event.returnValue`), Electron fires `will-prevent-unload` instead of showing
    // the native panel. Cypress always proceeds with navigation during a test run,
    // so we preventDefault here to dismiss the would-be prompt and allow the unload.
    // Without this, the prompt is never answered, the page never unloads, and
    // navigation hangs until pageLoadTimeout. This is scoped to the AUT/test
    // browser windows (`_launch` runs for the main window and child windows) so
    // the Cypress GUI window created via `Windows.create` is left untouched.
    // @see https://github.com/cypress-io/cypress/issues/2118
    win.webContents.on('will-prevent-unload', (event) => {
      event.preventDefault()
    })

    let cdpAutomation

    // If the cdp socket server is not present, this is a child window and we don't want to bind or listen to anything
    if (cdpSocketServer) {
      await win.loadURL('about:blank')
      cdpAutomation = await this._getAutomation(win, options, automation)

      automation.use(cdpAutomation)
    }

    const ua = options.userAgent

    if (ua) {
      this._setUserAgent(win.webContents, ua)
      // @see https://github.com/cypress-io/cypress/issues/22953
    } else if (options.experimentalModifyObstructiveThirdPartyCode) {
      const userAgent = this._getUserAgent(win.webContents)
      // replace any obstructive electron user agents that contain electron or cypress references to appear more chrome-like
      const modifiedNonObstructiveUserAgent = userAgent.replace(/Cypress.*?\s|[Ee]lectron.*?\s/g, '')

      this._setUserAgent(win.webContents, modifiedNonObstructiveUserAgent)
    }

    const setProxy = () => {
      const ps = options.proxyServer

      if (ps) {
        return this._setProxy(win.webContents, ps, options.proxyBypassList)
      }
    }

    await Promise.all([
      setProxy(),
      this._clearCache(win.webContents),
    ])

    if (cdpAutomation) {
      const browserCriClient = this._getBrowserCriClient()
      const pageCriClient = browserCriClient?.currentlyAttachedTarget

      if (!pageCriClient) throw new Error('Missing pageCriClient in _launch')

      await Promise.all([
        pageCriClient.send('Page.enable'),
        pageCriClient.send('ServiceWorker.enable'),
        this.connectProtocolToBrowser({ protocolManager }),
        cdpSocketServer?.attachCDPClient(cdpAutomation),
        handleVideo({ pageCriClient, cdpAutomation, videoApi, options }),
        this._handleDownloads(win, options.downloadsFolder, automation),
        utils.initializeCDP(pageCriClient, automation, options.useBrowserNetworkInterception),
        // Ensure to clear browser state in between runs. This is handled differently in browsers when we launch new tabs, but we don't have that concept in electron.
        // The session clear reaches every origin, including ones left by an earlier `cypress open`,
        // but has no option for interest groups or shared storage, which the per-origin reset covers.
        this._clearStorageData(win.webContents),
        cdpAutomation.onRequest('reset:browser:state', undefined),
      ])
    }

    // enabling can only happen once the window has loaded
    await this._enableDebugger()

    // Note that these calls have to happen before we load the page so that we don't miss out on any events that happen quickly
    if (cdpAutomation) {
      const pageCriClient = browserCriClient?.currentlyAttachedTarget

      if (pageCriClient) {
        // These calls need to happen prior to loading the URL so we can be sure to get the frames as they come in
        await cdpAutomation._handlePausedRequests(pageCriClient)
        cdpAutomation._listenForFrameTreeChanges(pageCriClient)
      }
    }

    await win.loadURL(url)

    return win
  },

  _enableDebugger () {
    debug('debugger: enable Console and Network')
    const browserCriClient = this._getBrowserCriClient()

    return browserCriClient?.currentlyAttachedTarget?.send('Console.enable')
  },

  _handleDownloads (win, dir, automation) {
    const onWillDownload = (_event, downloadItem) => {
      const savePath = path.join(dir, downloadItem.getFilename())

      automation.push('create:download', {
        id: downloadItem.getETag(),
        filePath: savePath,
        mime: downloadItem.getMimeType(),
        url: downloadItem.getURL(),
      })

      downloadItem.once('done', (_event, state) => {
        if (state === 'completed') {
          return automation.push('complete:download', {
            id: downloadItem.getETag(),
          })
        }

        automation.push('canceled:download', {
          id: downloadItem.getETag(),
        })
      })
    }

    const { session } = win.webContents

    session.on('will-download', onWillDownload)

    // avoid adding redundant `will-download` handlers if session is reused for next spec
    win.on('closed', () => session.removeListener('will-download', onWillDownload))

    const browserCriClient = this._getBrowserCriClient()

    return browserCriClient?.currentlyAttachedTarget?.send('Page.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: dir,
    })
  },

  _getPartition (options) {
    if (options.isTextTerminal) {
      // create dynamic persisted run
      // to enable parallelization
      return `persist:run-${process.pid}`
    }

    // we're in interactive mode and always
    // use the same session
    return 'persist:interactive'
  },

  _clearCache (webContents) {
    debug('clearing cache')

    return webContents.session.clearCache()
  },

  _clearStorageData (webContents) {
    debug('clearing storage data')

    // Clears every origin in the session, which Chrome's CDP no longer allows
    // in one call. `filesystem` is left out because it is very slow to clear:
    // https://github.com/cypress-io/cypress/pull/32703
    return webContents.session.clearStorageData({
      storages: ['cookies', 'indexdb', 'localstorage', 'shadercache', 'serviceworkers', 'cachestorage'],
    })
  },

  _getUserAgent (webContents) {
    const userAgent = webContents.session.getUserAgent()

    debug('found user agent: %s', userAgent)

    return userAgent
  },

  _setUserAgent (webContents, userAgent) {
    debug('setting user agent to:', userAgent)
    // set both because why not
    webContents.userAgent = userAgent

    const browserCriClient = this._getBrowserCriClient()

    // In addition to the session, also set the user-agent optimistically through CDP. @see https://github.com/cypress-io/cypress/issues/23597
    browserCriClient?.currentlyAttachedTarget?.send('Network.setUserAgentOverride', {
      userAgent,
    }).catch((error) => {
      debug('failed to set user agent through CDP, relying on the session %o', { error })
    })

    return webContents.session.setUserAgent(userAgent)
  },

  _setProxy (webContents, proxyServer, proxyBypassList?: string) {
    return webContents.session.setProxy({
      proxyRules: proxyServer,
      // without any rules, Chromium's implicit rules keep loopback off the proxy
      ...(proxyBypassList ? { proxyBypassRules: proxyBypassList } : {}),
    })
  },

  _getBrowserCriClient () {
    return browserCriClient
  },

  /**
   * Clear instance state for the electron instance, this is normally called on kill or on exit, for electron there isn't any state to clear.
   */
  clearInstanceState (options: GracefulShutdownOptions = {}) {
    // in the case of orphaned browser clients, we should preserve the CRI client as it is connected
    // to the same host regardless of window
    debug('clearInstanceState called with options', { options })
    if (!options.shouldPreserveCriClient) {
      debug('closing remote interface client')
      // Do nothing on failure here since we're shutting down anyway
      browserCriClient?.close(options.gracefulShutdown).catch(() => {})
      browserCriClient = null
    }
  },

  markBrowserCrashed () {
    browserCriClient?.markCrashed()
  },

  connectToNewSpec (browser: Browser, options: ElectronOpts, automation: Automation) {
    throw new Error('Attempting to connect to a new spec is not supported for electron, use open instead')
  },

  connectToExisting () {
    throw new Error('Attempting to connect to existing browser for Cypress in Cypress which is not yet implemented for electron')
  },

  async connectProtocolToBrowser (options: { protocolManager?: ProtocolManagerShape }) {
    const browserCriClient = this._getBrowserCriClient()

    if (!browserCriClient?.currentlyAttachedTarget) throw new Error('Missing pageCriClient in connectProtocolToBrowser')

    // Clone the target here so that we separate the protocol client and the main client.
    // This allows us to close the protocol client independently of the main client
    // which we do when we exit out of studio in open mode.
    if (!browserCriClient.currentlyAttachedProtocolTarget) {
      browserCriClient.currentlyAttachedProtocolTarget = await browserCriClient.currentlyAttachedTarget.clone()
    }

    await options.protocolManager?.connectToBrowser(browserCriClient.currentlyAttachedProtocolTarget)
  },

  async connectCyPromptToBrowser (options: { cyPromptManager?: CyPromptManagerShape }) {
    const browserCriClient = this._getBrowserCriClient()

    if (!browserCriClient?.currentlyAttachedTarget) throw new Error('Missing pageCriClient in connectCyPromptToBrowser')

    // Clone the target here so that we separate the cy prompt client and the main client.
    if (!browserCriClient.currentlyAttachedCyPromptTarget) {
      browserCriClient.currentlyAttachedCyPromptTarget = await browserCriClient.currentlyAttachedTarget.clone()
    }

    await options.cyPromptManager?.connectToBrowser(browserCriClient.currentlyAttachedCyPromptTarget)
  },

  async connectStudioToBrowser (options: { studioManager?: StudioManagerShape }) {
    const browserCriClient = this._getBrowserCriClient()

    if (!browserCriClient?.currentlyAttachedTarget) throw new Error('Missing pageCriClient in connectStudioToBrowser')

    // Clone the target here so that we separate the studio client and the main client.
    if (!browserCriClient.currentlyAttachedStudioTarget) {
      browserCriClient.currentlyAttachedStudioTarget = await browserCriClient.currentlyAttachedTarget.clone()
    }

    await options.studioManager?.connectToBrowser(browserCriClient.currentlyAttachedStudioTarget)
  },

  async closeProtocolConnection () {
    const browserCriClient = this._getBrowserCriClient()

    if (browserCriClient?.currentlyAttachedProtocolTarget) {
      await browserCriClient.currentlyAttachedProtocolTarget.close()
      browserCriClient.currentlyAttachedProtocolTarget = undefined
    }
  },

  validateLaunchOptions (launchOptions: typeof utils.defaultLaunchOptions) {
    const options: string[] = []

    if (Object.keys(launchOptions.env).length > 0) options.push('env')

    if (launchOptions.args.length > 0) options.push('args')

    if (options.length > 0) {
      errors.warning('BROWSER_UNSUPPORTED_LAUNCH_OPTION', 'electron', options)
    }
  },

  async open (browser: Browser, url: string, options: BrowserLaunchOpts, automation: Automation, cdpSocketServer?: any) {
    debug('open %o', { browser, url })

    const State = await savedState.create(options.projectRoot, options.isTextTerminal)
    const state = await State.get()

    debug('received saved state %o', state)

    // get our electron default options
    const electronOptions: ElectronOpts = Windows.defaults(
      this._defaultOptions(options.projectRoot, state, options, automation),
    )

    debug('browser window options %o', _.omitBy(electronOptions, _.isFunction))

    const defaultLaunchOptions = utils.getDefaultLaunchOptions({
      preferences: electronOptions,
    })

    const launchOptions = await utils.executeBeforeBrowserLaunch(browser, defaultLaunchOptions, electronOptions)

    this.validateLaunchOptions(launchOptions)

    const { preferences } = launchOptions

    debug('launching browser window to url: %s', url)

    const win = await this._render(url, automation, preferences, electronOptions, cdpSocketServer)

    await _installExtensions(win, launchOptions.extensions, electronOptions)

    // cause the webview to receive focus so that
    // native browser focus + blur events fire correctly
    // https://github.com/cypress-io/cypress/issues/1939
    tryToCall(win, 'focusOnWebView')

    const events = new EE()

    win.once('closed', () => {
      debug('closed event fired')

      Windows.removeAllExtensions(win)

      return events.emit('exit')
    })

    const mainPid: number = tryToCall(win, () => {
      return win.webContents.getOSProcessId()
    })

    const clearInstanceState = this.clearInstanceState

    instance = _.extend(events, {
      pid: mainPid,
      allPids: [mainPid],
      browserWindow: win,
      kill (this: BrowserInstance) {
        clearInstanceState({ gracefulShutdown: true, shouldPreserveCriClient: this.isOrphanedBrowserProcess })

        if (this.isProcessExit) {
          // if the process is exiting, all BrowserWindows will be destroyed anyways
          return
        }

        return tryToCall(win, 'destroy')
      },
      removeAllListeners () {
        return tryToCall(win, 'removeAllListeners')
      },
    }) as BrowserInstance

    await utils.executeAfterBrowserLaunch(browser, {
      webSocketDebuggerUrl: browserCriClient!.getWebSocketDebuggerUrl(),
    })

    return instance
  },

  async closeExtraTargets () {
    return browserCriClient?.closeExtraTargets()
  },
}
