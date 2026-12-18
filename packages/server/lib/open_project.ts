import _ from 'lodash'
import Debug from 'debug'
import assert from 'assert'
import { inspect } from 'util'
import { EventEmitter } from 'events'
import { ProjectBase } from './project-base'
import browsers from './browsers'
import * as errors from './errors'
import preprocessor from './plugins/preprocessor'
import runEvents from './plugins/run_events'
import * as session from './session'
import { cookieJar } from './automation/cookie/jar'
import { getSpecUrl } from './project_utils'
import type { BrowserLaunchOpts, OpenProjectLaunchOptions, InitializeProjectOptions, OpenProjectLaunchOpts, FoundBrowser, AutomationCommands } from '@packages/types'
import type { DataContext } from '@packages/data-context'
import { getCtx } from '@packages/data-context'
import { autoBindDebug } from '@packages/data-context/src/util'
import type { BrowserInstance, Browser } from './browsers/types'
import { isBrowserNetworkMode, ensureProxyServer } from './util/network-mode'
import { GracefulExit, getPeerWaitTimeoutMs } from './util/graceful-exit'
import { translateEgressPolicyToLaunchOpts } from './util/egress-policy'
import { resolveTrustedCertificateFingerprints } from './util/spki'
import { createMtlsBridge } from './mtls'
import type { MtlsBridgeLaunchOpts } from './mtls'
import { getCypressReservedPathPrefixes } from './adapters/internal-routes'
import { getServiceWorkerInstrumentationExpression } from '@packages/proxy/lib/http/util/service-worker-injector'
import * as appData from './util/app_data'

const debug = Debug('cypress:server:open_project')

export class OpenProject extends EventEmitter {
  private projectBase: ProjectBase | null = null
  private _mtlsBridge?: MtlsBridgeLaunchOpts
  private _mtlsBridgeReady?: Promise<MtlsBridgeLaunchOpts | undefined>
  relaunchBrowser: (() => Promise<BrowserInstance | null>) = () => {
    throw new Error('bad relaunch')
  }

  constructor () {
    super()

    return autoBindDebug(this)
  }

  resetOpenProject () {
    this.projectBase?.__reset()
    this.projectBase = null
    this.relaunchBrowser = () => {
      throw new Error('bad relaunch after reset')
    }
  }

  reset () {
    cookieJar.removeAllCookies()
    session.clearSessions(true)
    this.resetOpenProject()
  }

  getConfig () {
    return this.projectBase?.getConfig()
  }

  getRemoteStates () {
    return this.projectBase?.remoteStates
  }

  getProject () {
    return this.projectBase
  }

  async launch (browser: FoundBrowser & Partial<{ isHeaded: boolean, isHeadless: boolean }>, spec: Cypress.Cypress['spec'], prevOptions?: OpenProjectLaunchOpts) {
    this._ctx = getCtx()

    assert(this.projectBase, 'Cannot launch runner if projectBase is undefined!')

    if (!_.isPlainObject(browser)) {
      throw new Error(`expected browser object, got ${inspect(browser)}`)
    }

    debug('resetting project state, preparing to launch browser %s for spec %o options %o',
      browser.name, spec, prevOptions)

    // reset to reset server and socket state because
    // of potential domain changes, request buffers, etc
    this.projectBase!.reset()

    const url = process.env.CYPRESS_INTERNAL_E2E_TESTING_SELF ? undefined : getSpecUrl({
      spec,
      browserUrl: this.projectBase.cfg.browserUrl,
      projectRoot: this.projectBase.projectRoot,
    })

    debug('open project url %s', url)

    const cfg = this.projectBase.getConfig()
    // The one place we decide, for this launch, whether the browser intercepts
    // its own traffic (Chrome, Chromium, and Edge) or everything is routed
    // through the HTTP/1 MITM proxy (Firefox, WebKit, Electron, or forceHttp1).
    // Everything downstream — the launch args below, the CDP wiring, and the
    // server's request-time gates — reads this resolved value rather than
    // re-deriving it from config, so the two can never disagree.
    const useBrowserNetworkInterception = isBrowserNetworkMode(cfg, browser)

    // The browser presents no client certificate of its own — CDP exposes no way to give it
    // one — so configured origins are steered at a local bridge that performs the handshake
    // from this process. Nothing starts when no certificate is configured.
    //
    // The bridge outlives this launch on purpose. Its ports reach the browser as
    // `--host-resolver-rules`, which is read once at launch, and a later spec reuses that
    // browser rather than relaunching it — so rebinding here would leave every spec after
    // the first steered at a port that no longer exists. One bridge per project keeps the
    // ports the browser was told about valid for as long as that browser runs.
    // the in-flight promise is stored, not the resolved value: two overlapping launches
    // would otherwise both pass the guard and bind a second full set of listeners, and the
    // loser would be orphaned still bound, with the browser possibly steered at it
    if (useBrowserNetworkInterception && cfg.clientCertificates?.length && !this._mtlsBridgeReady) {
      const ready = createMtlsBridge({
        clientCertificates: cfg.clientCertificates,
        caFolder: appData.path('proxy'),
      })

      this._mtlsBridgeReady = ready

      // A rejection must not be cached: a transient bind or CA failure would otherwise be
      // replayed to every later launch, so the run could never recover without reopening
      // the project. The await below still surfaces this attempt's failure to the caller.
      ready.catch(() => {
        if (this._mtlsBridgeReady === ready) {
          this._mtlsBridgeReady = undefined
        }
      })
    }

    this._mtlsBridge = await this._mtlsBridgeReady

    // The browser (CDP) path makes origin fetches itself, so certs the user has marked
    // trusted must be handed to the browser as SPKI fingerprints. A bad entry throws a
    // Cypress error naming the offending `trustedCertificates` entry.
    const trustedCertificateFingerprints = useBrowserNetworkInterception
      ? await resolveTrustedCertificateFingerprints(cfg.trustedCertificates ?? [], cfg.projectRoot)
      : undefined

    const options: BrowserLaunchOpts = {
      browser: browser as FoundBrowser & { isHeadless: boolean },
      url,
      // TODO: fix majorVersion discrepancy that causes this to be necessary
      browsers: cfg.browsers as FoundBrowser[],
      userAgent: cfg.userAgent,
      proxyUrl: cfg.proxyUrl,
      socketIoRoute: cfg.socketIoRoute,
      chromeWebSecurity: cfg.chromeWebSecurity,
      isTextTerminal: !!cfg.isTextTerminal,
      downloadsFolder: cfg.downloadsFolder,
      experimentalModifyObstructiveThirdPartyCode: cfg.experimentalModifyObstructiveThirdPartyCode,
      experimentalWebKitSupport: cfg.experimentalWebKitSupport,
      experimentalDriver: 'experimentalDriver' in cfg && cfg.experimentalDriver === true,
      // the experimental driver requires baseUrl, which the proxy keeps as the primary origin
      remoteAutScript: 'experimentalDriver' in cfg && cfg.experimentalDriver === true && cfg.baseUrl
        ? { primaryOrigin: new URL(cfg.baseUrl).origin, namespace: cfg.namespace }
        : undefined,
      ...prevOptions || {},
      useBrowserNetworkInterception,
      // proxy launch opts must win over prevOptions: args may carry a normalized
      // NO_PROXY that is wrong for the MITM path, and <-loopback> must never leak
      // onto the browser (CDP) network path (#34351).
      ...(useBrowserNetworkInterception ? {
        proxyServer: undefined,
        proxyBypassList: undefined,
        trustedCertificateFingerprints,
        mtlsHostResolverRules: this._mtlsBridge?.hostResolverRules,
        ...translateEgressPolicyToLaunchOpts(cfg.hosts, this._mtlsBridge?.origins),
        hosts: cfg.hosts,
        shouldClearPersistedServiceWorkers: cfg.testIsolation !== false,
        serviceWorkerInstrumentation: getServiceWorkerInstrumentationExpression({ reservedPathPrefixes: getCypressReservedPathPrefixes(cfg) }),
        onPageCriClientReady: (client, isAUTFrame, onAUTFrameNavigated) => {
          return this.projectBase!.server.createCdpFetchNetworkRuntime(client, isAUTFrame, onAUTFrameNavigated)
        },
        onExtraTargetCriClientReady: (client) => {
          return this.projectBase!.server.attachCdpFetchExtraTarget(client)
        },
      } : {
        proxyServer: ensureProxyServer(cfg),
        // the AUT is served over loopback by our own proxy, so subtract Chromium's
        // implicit rules to keep that traffic proxied
        // https://github.com/cypress-io/cypress/issues/1872
        proxyBypassList: '<-loopback>',
      }),
    }

    // if we don't have the isHeaded property
    // then we're in interactive mode, where
    // it is headed unless `--headless` was passed
    // TODO: we should clean this up
    if (!_.has(browser, 'isHeaded')) {
      browser.isHeadless = Boolean(this._ctx?.isHeadless)
      browser.isHeaded = !browser.isHeadless
    }

    await this.projectBase.setCurrentSpecAndBrowser(spec, browser, useBrowserNetworkInterception)

    const automation = this.projectBase.getAutomation()

    // use automation middleware if its
    // been defined here
    const am = options.automationMiddleware

    if (am) {
      automation.use(am)
    }

    if (!am || !am.onBeforeRequest) {
      automation.use({
        onBeforeRequest<T extends keyof AutomationCommands> (message: T, data: AutomationCommands[T]['dataType']): Promise<AutomationCommands[T]['returnType']> {
          if (message === 'take:screenshot') {
            data.specName = spec.name

            return data
          }

          return Promise.resolve()
        },
      })
    }

    const afterSpec = () => {
      if (!this.projectBase || cfg.isTextTerminal || !cfg.experimentalInteractiveRunEvents) {
        return Promise.resolve()
      }

      return runEvents.execute('after:spec', spec)
    }

    const { onBrowserClose } = options

    options.onBrowserClose = () => {
      if (spec && spec.absolute) {
        preprocessor.removeFile(spec.absolute, cfg)
      }

      afterSpec()
      .catch((err) => {
        this.projectBase?.options.onError?.(err)
      })

      if (onBrowserClose) {
        return onBrowserClose()
      }
    }

    options.onError = this.projectBase.options.onError

    this.relaunchBrowser = async () => {
      debug(
        'launching browser: %o, spec: %s',
        browser,
        spec.relative,
      )

      // clear cookies and all session data before each spec
      cookieJar.removeAllCookies()
      session.clearSessions()

      // TODO: Stub this so we can detect it being called
      if (process.env.CYPRESS_INTERNAL_E2E_TESTING_SELF) {
        return await browsers.connectToExisting(browser as Browser, options, automation, this._ctx?.coreData.servers.cdpSocketServer)
      }

      // if we should launch a new tab and we are not running in electron (which does not support connecting to a new spec)
      // then we can connect to the new spec
      if (options.shouldLaunchNewTab && browser.name !== 'electron') {
        const onInitializeNewBrowserTab = async () => {
          await this.resetBrowserState()
        }

        // If we do not launch the browser,
        // we tell it that we are ready
        // to receive the next spec
        return await browsers.connectToNewSpec(browser as Browser, { onInitializeNewBrowserTab, ...options }, automation, this._ctx?.coreData.servers.cdpSocketServer)
      }

      options.relaunchBrowser = this.relaunchBrowser

      return await browsers.open(browser as Browser, options, automation, this._ctx!)
    }

    return this.relaunchBrowser()
  }

  closeBrowser (timeoutMs?: number) {
    return browsers.close({ timeoutMs })
  }

  async resetBrowserTabsForNextSpec (shouldKeepTabOpen: boolean) {
    try {
      await this.projectBase?.resetBrowserTabsForNextSpec(shouldKeepTabOpen)
    } catch (e) {
      // If the CRI client disconnected or crashed, we want to no-op here so that anything
      // depending on resetting the browser tabs can continue with further operations
      return
    }
  }

  async resetBrowserState () {
    return this.projectBase?.resetBrowserState()
  }

  private async _closeMtlsBridge () {
    await this._mtlsBridge?.close()
    this._mtlsBridge = undefined
    this._mtlsBridgeReady = undefined
  }

  async closeOpenProjectAndBrowsers () {
    // Wait for the HTTP server to release its port before the next open
    // (cy-in-cy reopens on hardcoded 4455; Windows is especially sensitive).
    try {
      await this.projectBase?.close()
    } catch (e) {
      this._ctx?.logTraceError(e)
    }

    await this._closeMtlsBridge()

    this.resetOpenProject()

    // The browser is signalled either way; this only decides how long we wait for its process to be
    // gone. A browser with several renderers takes seconds to reap on a loaded machine, and on the way
    // out that wait sits inside the exit budget every teardown step shares, so bound it there.
    return this.closeBrowser(GracefulExit.isShuttingDown ? getPeerWaitTimeoutMs() : undefined)
  }

  close () {
    debug('closing opened project')

    return this.closeOpenProjectAndBrowsers()
  }

  async connectProtocolToBrowser (options) {
    await browsers.connectProtocolToBrowser(options)
  }

  async connectCyPromptToBrowser (options) {
    await browsers.connectCyPromptToBrowser(options)
  }

  changeUrlToSpec (spec: Cypress.Spec) {
    if (!this.projectBase) {
      debug('No projectBase, cannot change url')

      return
    }

    const newSpecUrl = getSpecUrl({
      projectRoot: this.projectBase.projectRoot,
      spec,
    })

    debug(`New url is ${newSpecUrl}`)

    this.projectBase.server.socket.changeToUrl(newSpecUrl)
  }

  changeUrlToDebug (runNumber: number) {
    if (!this.projectBase) {
      debug('No projectBase, cannot change url')

      return
    }

    const params = JSON.stringify({ from: 'notification', runNumber })

    const newUrl = `#/redirect?name=Debug&params=${params}`

    debug(`New url is ${newUrl}`)

    this.projectBase.server.socket.changeToUrl(newUrl)
  }

  /**
   * Sends the new telemetry context to the browser
   * @param context - telemetry context string
   * @returns
   */
  updateTelemetryContext (context: string) {
    return this.projectBase?.server.socket.updateTelemetryContext(context)
  }

  // close existing open project if it exists, for example
  // if you are switching from CT to E2E or vice versa.
  // used by launchpad
  async closeActiveProject () {
    await this.closeOpenProjectAndBrowsers()
  }

  _ctx?: DataContext

  async create (path: string, args: InitializeProjectOptions, options: OpenProjectLaunchOptions) {
    // ensure switching to a new project in cy-in-cy tests and from the launchpad starts with a clean slate
    // — including any bridge, whose listeners stand for the previous project's origins
    await this._closeMtlsBridge()
    this.reset()
    this._ctx = getCtx()
    debug('open_project create %s', path)

    _.defaults(options, {
      onReloadBrowser: () => {
        if (this.relaunchBrowser) {
          return this.relaunchBrowser()
        }

        return
      },
    })

    if (!_.isUndefined(args.configFile) && !_.isNull(args.configFile)) {
      options.configFile = args.configFile
    }

    options = _.extend({}, args.config, options, { args })

    // open the project and return
    // the config for the project instance
    debug('opening project %s', path)
    debug('and options %o', options)

    assert(args.testingType)

    const testingType = args.testingType === 'component' ? 'component' : 'e2e'

    this._ctx.lifecycleManager.runModeExitEarly = options.onError ?? undefined

    // store the currently open project
    this.projectBase = new ProjectBase({
      testingType,
      projectRoot: path,
      options: {
        ...options,
        testingType,
      },
    })

    // This was previously in the ProjectBase constructor but is now async
    await this._ctx.lifecycleManager.setCurrentProject(path)

    try {
      await this.projectBase.initializeConfig()

      await this.projectBase.open()
    } catch (err: any) {
      if (err.isCypressErr && err.portInUse) {
        errors.throwErr(err.type, err.port)
      } else {
        // rethrow and handle elsewhere
        throw (err)
      }
    }

    this.emit('ready')

    return this
  }

  // for testing purposes
  __reset () {
    this.resetOpenProject()
  }

  async sendFocusBrowserMessage () {
    const isRunnerConnected = this.projectBase?.isRunnerSocketConnected()

    // If the runner's socket is active and connected, we focus the active window
    if (isRunnerConnected) {
      return this.projectBase?.sendFocusBrowserMessage()
    }

    // Otherwise, we relaunch the app in the current browser
    if (this.relaunchBrowser) {
      return this.relaunchBrowser()
    }
  }
}

export const openProject = new OpenProject()
