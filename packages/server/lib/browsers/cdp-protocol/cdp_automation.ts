/// <reference types='chrome'/>

import _ from 'lodash'
import type { Protocol } from 'devtools-protocol'
import type ProtocolMapping from 'devtools-protocol/types/protocol-mapping'
import { isLocalhost as isLocalhostNetworkTools } from '@packages/network-tools'
import debugModule from 'debug'
import { URL } from 'url'
import { performance } from 'perf_hooks'

import type { BrowserPreRequest, BrowserResponseReceived } from '@packages/proxy'
import type { CDPClient, ProtocolManagerShape, WriteVideoFrame, AutomationMiddleware, AutomationCommands, RemoteAgentRequest, RemoteAutScriptConfig, RemoteNavigation } from '@packages/types'
import type { Automation } from '../../automation'
import type { CyCookie, CyCookieFilter } from '../../automation/cookie/util'
import { cookieMatches } from '../../automation/cookie/util'
import { convertCdpCookiesToCyCookies, convertCyCookieToCdpCookie } from '../../automation/cookie/converters/cdp'
import type { CriClient } from './cri-client'
import { DEFAULT_NETWORK_ENABLE_OPTIONS } from './cri-client'
import { CDPDisconnectedError } from './cri-errors'
import { normalizeResourceType } from './normalize-resource-type'
import { cdpKeyPress } from '../../automation/commands/key_press'
import { AUT_FRAME_HEADER, getMetadataHeaderValue } from '../constants'

import { toSupportedKey, AUT_FRAME_NAME_IDENTIFIER, isRunnerFrameName } from '@packages/types'

import { cdpGetUrl } from '../../automation/commands/get_url'
import { cdpReloadFrame } from '../../automation/commands/reload_frame'
import { cdpNavigateHistory } from '../../automation/commands/navigate_history'
import { cdpGetFrameTitle } from '../../automation/commands/get_frame_title'
import { cdpActivateFrame } from '../../automation/commands/user_activation'
import { CdpRemoteAgent, CdpRemoteTabs, RemoteTabs, tabsNotSupported } from '../../automation/commands/remote_agent'
import { RemoteVisit } from '../../automation/commands/remote_visit'
import { RemotePageHooks } from '../../automation/commands/remote_page_hooks'
import type { AutScripts } from '../../automation/commands/remote_visit'
import { RemoteClock } from '../../automation/commands/remote_clock'
import { answerRemoteDialog } from '../../automation/commands/remote_dialogs'
import { REMOTE_STUB_BINDING, RemoteStubs, parseStubCall } from '../../automation/commands/remote_stubs'
import { RemoteErrorReports, cdpUncaughtException } from '../../automation/commands/remote_errors'
import { getRemoteAutScript, callRemoteAut } from '../../automation/commands/remote_aut_script'
import { evaluateInFrameContext } from '../../automation/helpers/evaluate_in_frame_context'
import type { CdpTab } from '../../automation/commands/remote_agent'

export type CdpCommand = keyof ProtocolMapping.Commands

export type CdpEvent = keyof ProtocolMapping.Events

const debug = debugModule('cypress:server:browsers:cdp_automation')
const debugVerbose = debugModule('cypress-verbose:server:browsers:cdp_automation')

// `cookies` is left out because Network.clearBrowserCookies clears every
// cookie at once, and `file_systems` because it is very slow to clear:
// https://github.com/cypress-io/cypress/pull/32703
const RESET_STORAGE_TYPES = 'indexeddb,local_storage,shader_cache,service_workers,cache_storage,interest_groups,shared_storage'

export function screencastOpts (everyNthFrame = Number(process.env.CYPRESS_EVERY_NTH_FRAME || 5)): Protocol.Page.StartScreencastRequest {
  return {
    format: 'jpeg',
    everyNthFrame,
  }
}

export type SendDebuggerCommand = <T extends CdpCommand>(message: T, data?: ProtocolMapping.Commands[T]['paramsType'][0], sessionId?: string) => Promise<ProtocolMapping.Commands[T]['returnType']>

export type OnFn = <T extends CdpEvent>(eventName: T, cb: (data: ProtocolMapping.Events[T][0], sessionId?: string) => void) => void

export type OffFn = <T extends CdpEvent>(eventName: T, cb: (data: any) => void) => void

type SendCloseCommand = (shouldKeepTabOpen: boolean) => Promise<any> | void
interface HasFrame {
  frame: Protocol.Page.Frame
  childFrames?: HasFrame[]
}

const findFrameById = (frameTree: HasFrame | undefined, frameId: string): HasFrame | undefined => {
  for (const child of frameTree?.childFrames || []) {
    if (child.frame?.id === frameId) {
      return child
    }

    const descendant = findFrameById(child, frameId)

    if (descendant) {
      return descendant
    }
  }

  return undefined
}

export class CdpAutomation implements CDPClient, AutomationMiddleware {
  on: OnFn
  off: OffFn
  send: SendDebuggerCommand
  private frameTree: Protocol.Page.FrameTree | undefined
  private gettingFrameTree: Promise<void> | undefined | null
  private autFrameId: string | undefined
  private topFrameId: string | undefined
  private runnerPageUrl: URL | undefined
  // Electron accepts `beforeunload` dialogs itself, through `will-prevent-unload`,
  // before they could be accepted here, so they are only reported
  browserAcceptsBeforeUnloadDialogs = false
  private answersAutDialogs = false
  private autFrameNavigatedListener: ((url: string) => void) | undefined
  private cachedDataUrlRequestIds: Set<string> = new Set()
  private executionContexts: Map<Protocol.Runtime.ExecutionContextId, Protocol.Runtime.ExecutionContextDescription> = new Map()
  private activationWorlds: Map<Protocol.Page.FrameId, Protocol.Runtime.ExecutionContextId> = new Map()
  private remoteAgent: CdpRemoteAgent
  private remoteTabs: RemoteTabs | undefined
  private remoteVisit: RemoteVisit
  private remotePageHooks: RemotePageHooks
  private remoteClock: RemoteClock
  private remoteStubs: RemoteStubs
  private remoteErrors: RemoteErrorReports
  private evaluateInAut: (expression: string) => Promise<unknown>

  private constructor (private sendDebuggerCommandFn: SendDebuggerCommand, private onFn: OnFn, private offFn: OffFn, private sendCloseCommandFn: SendCloseCommand, private automation: Automation, private focusTabOnScreenshot: boolean = false, private bringsPageToFront: boolean = false, private storageOrigins: Set<string> = new Set()) {
    onFn('Network.requestWillBeSent', this.onNetworkRequestWillBeSent)
    onFn('Network.responseReceived', this.onResponseReceived)
    onFn('Network.requestServedFromCache', this.onRequestServedFromCache)
    onFn('Network.loadingFailed', this.onRequestFailed)
    onFn('ServiceWorker.workerRegistrationUpdated', this.onServiceWorkerRegistrationUpdated)
    onFn('ServiceWorker.workerVersionUpdated', this.onServiceWorkerVersionUpdated)

    onFn('Runtime.executionContextCreated', this.onExecutionContextCreated)
    onFn('Runtime.executionContextDestroyed', this.onExecutionContextDestroyed)
    onFn('Runtime.executionContextsCleared', this.onExecutionContextsCleared)

    onFn('Page.javascriptDialogOpening', this.onBeforeUnloadDialogOpening)

    this.on = onFn
    this.off = offFn
    this.send = sendDebuggerCommandFn
    this.remoteAgent = new CdpRemoteAgent(sendDebuggerCommandFn, this.executionContexts)
    // registered on first use, since the binding is a global on every page of the target
    let stubBinding: Promise<unknown> | undefined
    const addStubBinding = () => stubBinding ??= sendDebuggerCommandFn('Runtime.addBinding', { name: REMOTE_STUB_BINDING })

    this.remoteStubs = new RemoteStubs({
      addPreloadScript: async (source) => {
        await addStubBinding()

        const { identifier } = await sendDebuggerCommandFn('Page.addScriptToEvaluateOnNewDocument', { source: `(${source})(window.${REMOTE_STUB_BINDING})` })

        return () => sendDebuggerCommandFn('Page.removeScriptToEvaluateOnNewDocument', { identifier })
      },
      callInAut: async (source) => {
        await addStubBinding()

        const { result, exceptionDetails } = await evaluateInFrameContext(`(${source})(window.${REMOTE_STUB_BINDING})`, sendDebuggerCommandFn, this.executionContexts, await this._getAutFrame())

        if (exceptionDetails) {
          throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
        }

        return result.value
      },
    })

    const autScripts: AutScripts = {
      addPreloadScript: async (source) => {
        const { identifier } = await sendDebuggerCommandFn('Page.addScriptToEvaluateOnNewDocument', { source })

        return () => sendDebuggerCommandFn('Page.removeScriptToEvaluateOnNewDocument', { identifier })
      },
      evaluateInAut: async (expression, options) => {
        const { result, exceptionDetails } = await evaluateInFrameContext(expression, sendDebuggerCommandFn, this.executionContexts, await this._getAutFrame(), options)

        if (exceptionDetails) {
          throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
        }

        return result.value
      },
    }

    this.remoteVisit = new RemoteVisit(autScripts)
    this.remotePageHooks = new RemotePageHooks(autScripts)
    this.remoteClock = new RemoteClock(autScripts)
    this.remoteErrors = new RemoteErrorReports(autScripts.evaluateInAut)
    this.evaluateInAut = autScripts.evaluateInAut
  }

  async startVideoRecording (writeVideoFrame: WriteVideoFrame, screencastOpts) {
    this.onFn('Page.screencastFrame', async (e) => {
      writeVideoFrame(Buffer.from(e.data, 'base64'))
      try {
        await this.sendDebuggerCommandFn('Page.screencastFrameAck', { sessionId: e.sessionId })
      } catch (e) {
        // swallow this error if the CRI connection was reset - the ack racing a
        // disconnect is expected and not actionable
        if (!CDPDisconnectedError.isCDPDisconnectedError(e)) {
          throw e
        }
      }
    })

    await this.sendDebuggerCommandFn('Page.startScreencast', screencastOpts)
  }

  // only the experimental driver adds the script, so these stay off for the legacy driver
  async addRemoteAutScript (config: RemoteAutScriptConfig) {
    this.answersAutDialogs = true
    this.onFn('Network.requestWillBeSent', this.onAutDocumentRequest)
    this.onFn('Runtime.exceptionThrown', this.onExceptionThrown)
    this.onFn('Page.javascriptDialogOpening', this.onJavascriptDialogOpening)
    this.onFn('Runtime.bindingCalled', this.onBindingCalled)
    this.onFn('Page.frameStoppedLoading', this.onFrameStoppedLoading)
    this.onFn('Page.navigatedWithinDocument', this.onNavigatedWithinDocument)

    await this.send('Page.addScriptToEvaluateOnNewDocument', { source: await getRemoteAutScript(config, { reportErrors: false }) })

    await this.remoteAgent.preload()
  }

  useRemoteTabs (getTabs: () => CdpTab[]) {
    const cdpTabs = new CdpRemoteTabs(getTabs)

    this.remoteTabs = new RemoteTabs(() => cdpTabs.list())
  }

  /**
   * Writes a frame of what the page shows right now. The screencast only sends a frame when the
   * page repaints, so a page that has stopped changing may never send one of its final state.
   */
  async writeCurrentVideoFrame (writeVideoFrame: WriteVideoFrame) {
    await this.focusTabForScreenshot()

    const { data } = await this.sendDebuggerCommandFn('Page.captureScreenshot', { format: 'jpeg' })

    writeVideoFrame(Buffer.from(data, 'base64'))
  }

  private async focusTabForScreenshot () {
    if (!this.focusTabOnScreenshot) return

    try {
      await this.activateMainTab()
    } catch (e) {
      debugVerbose('Error while attempting to activate main tab: %o', e)
    }
  }

  /**
   * @param storageOrigins the origins the browser has sent requests to since
   * the last `reset:browser:state`. Pass the same set to every instance created
   * for one browser, so a reset clears origins that an earlier tab's instance
   * recorded.
   */
  static async create (sendDebuggerCommandFn: SendDebuggerCommand, onFn: OnFn, offFn: OffFn, sendCloseCommandFn: SendCloseCommand, automation: Automation, protocolManager?: ProtocolManagerShape, focusTabOnScreenshot: boolean = false, bringsPageToFront?: boolean, storageOrigins?: Set<string>): Promise<CdpAutomation> {
    const cdpAutomation = new CdpAutomation(sendDebuggerCommandFn, onFn, offFn, sendCloseCommandFn, automation, focusTabOnScreenshot, bringsPageToFront, storageOrigins)

    await sendDebuggerCommandFn('Network.enable', protocolManager?.networkEnableOptions ?? DEFAULT_NETWORK_ENABLE_OPTIONS)

    // known before any dialog can open, since an open dialog blocks Page.getFrameTree
    try {
      const { frame } = (await sendDebuggerCommandFn('Page.getFrameTree')).frameTree

      cdpAutomation.topFrameId = frame.id
      cdpAutomation.noteRunnerPage(frame.url)
    } catch (err) {
      debug('failed to get the top frame id: %s', err?.message)
    }

    return cdpAutomation
  }

  private async activateMainTab () {
    const ActivationTimeoutMessage = 'Unable to communicate with Cypress Extension'

    const sendActivationMessage = `
      (() => {
        if (document.defaultView !== top) { return Promise.resolve() }
        return new Promise((res) => {
          const onMessage = (ev) => {
            if (ev.data.message === 'cypress:extension:main:tab:activated') {
              window.removeEventListener('message', onMessage)
              res()
            }
          }

          window.addEventListener('message', onMessage)
          window.postMessage({ message: 'cypress:extension:activate:main:tab' })
        })
      })()`

    if (this.bringsPageToFront) {
      debugVerbose('Headless, so bringing page to front instead of negotiating with extension')
      await this.sendDebuggerCommandFn('Page.bringToFront')
    } else {
      try {
        debugVerbose('sending activation message ', sendActivationMessage)
        await Promise.race([
          this.sendDebuggerCommandFn('Runtime.evaluate', {
            expression: sendActivationMessage,
            awaitPromise: true,
          }),
          new Promise((_, reject) => {
            setTimeout(() => reject(new Error(ActivationTimeoutMessage)), 500)
          }),
        ])
      } catch (e) {
        debugVerbose('Error occurred while attempting to activate main tab: ', e)
        // If rejected due to timeout, fall back to bringing the main tab to focus -
        // this will steal window focus, so it is a last resort. If any other error
        // was thrown, re-throw as it was unexpected.
        if ((e as Error).message === ActivationTimeoutMessage) {
          await this.sendDebuggerCommandFn('Page.bringToFront')
        } else {
          throw e
        }
      }
    }
  }

  private onNetworkRequestWillBeSent = async (params: Protocol.Network.RequestWillBeSentEvent) => {
    debugVerbose('received networkRequestWillBeSent %o', params)

    const url = params.request.url

    // Filter out "data:" urls from being cached - fixes: https://github.com/cypress-io/cypress/issues/17853
    // Chrome sends `Network.requestWillBeSent` events with data urls which won't actually be fetched
    // Example data url: "data:font/woff;base64,<base64 encoded string>"
    if (url.startsWith('data:')) {
      debugVerbose('skipping data: url %s', url)
      this.cachedDataUrlRequestIds.add(params.requestId)

      return
    }

    this.recordStorageOrigin(url)

    // Firefox: https://searchfox.org/mozilla-central/rev/98a9257ca2847fad9a19631ac76199474516b31e/remote/cdp/domains/parent/Network.jsm#397
    // Firefox lacks support for urlFragment and initiator, two nice-to-haves
    const browserPreRequest: BrowserPreRequest = {
      requestId: params.requestId,
      method: params.request.method,
      url,
      headers: params.request.headers,
      resourceType: normalizeResourceType(params.type),
      originalResourceType: params.type,
      initiator: params.initiator,
      documentURL: params.documentURL,
      hasRedirectResponse: params.redirectResponse != null,
      // wallTime is in seconds: https://vanilla.aslushnikov.com/?Network.TimeSinceEpoch
      // normalize to milliseconds to be comparable to everything else we're gathering
      cdpRequestWillBeSentTimestamp: params.wallTime * 1000,
      cdpRequestWillBeSentReceivedTimestamp: performance.now() + performance.timeOrigin,
    }

    await this.automation.onBrowserPreRequest?.(browserPreRequest)
  }

  private recordStorageOrigin (url: string) {
    try {
      const { protocol, origin } = new URL(url)

      if (protocol === 'http:' || protocol === 'https:') {
        this.storageOrigins.add(origin)
      }
    } catch {
      // not a parseable URL, so it has no origin that could hold storage
    }
  }

  // Chrome rejects `origin: '*'` from version 158 on, so each origin the
  // browser has requested is cleared by name. Every clear runs even when one
  // fails, and any failure is then thrown: a spec that starts with the last
  // spec's data fails in ways that are hard to trace back to this. An origin
  // that failed is kept for the next reset.
  private async resetBrowserState () {
    const origins = [...this.storageOrigins]

    this.storageOrigins.clear()

    debug('resetting browser state for origins %o', origins)

    const clears: [string, Promise<unknown>][] = [
      ['Network.clearBrowserCookies', this.sendDebuggerCommandFn('Network.clearBrowserCookies')],
      ['Network.clearBrowserCache', this.sendDebuggerCommandFn('Network.clearBrowserCache')],
      ...origins.map((origin): [string, Promise<unknown>] => {
        return [`Storage.clearDataForOrigin for ${origin}`, this.sendDebuggerCommandFn('Storage.clearDataForOrigin', { origin, storageTypes: RESET_STORAGE_TYPES })
        .catch((err) => {
          this.storageOrigins.add(origin)
          throw err
        })]
      }),
    ]

    const results = await Promise.allSettled(clears.map(([, clear]) => clear))

    const failures = results.flatMap((result, i) => {
      return result.status === 'rejected' ? [`${clears[i][0]}: ${result.reason?.message ?? result.reason}`] : []
    })

    if (failures.length) {
      throw new Error(`Cypress could not clear the browser's state before the next spec:\n\n${failures.join('\n')}`)
    }
  }

  private onRequestServedFromCache = (params: Protocol.Network.RequestServedFromCacheEvent) => {
    debugVerbose('received onRequestServedFromCache %o', params)

    // Filter out "data:" urls; they don't have a stored browserPreRequest
    // since they're not actually fetched
    if (this.cachedDataUrlRequestIds.has(params.requestId)) {
      this.cachedDataUrlRequestIds.delete(params.requestId)
      debugVerbose('skipping data: request %s', params.requestId)

      return
    }

    this.automation.onRemoveBrowserPreRequest?.(params.requestId)
  }

  private onRequestFailed = (params: Protocol.Network.LoadingFailedEvent) => {
    this.automation.onRemoveBrowserPreRequest?.(params.requestId)
  }

  private onResponseReceived = (params: Protocol.Network.ResponseReceivedEvent) => {
    if (params.response.fromDiskCache || (params.response.fromServiceWorker && params.response.encodedDataLength <= 0)) {
      this.automation.onRemoveBrowserPreRequest?.(params.requestId)

      return
    }

    const browserResponseReceived: BrowserResponseReceived = {
      requestId: params.requestId,
      status: params.response.status,
      headers: params.response.headers,
    }

    this.automation.onRequestEvent?.('response:received', browserResponseReceived)?.catch((error) => {
      debugVerbose('error handling response:received %o', { requestId: params.requestId, error })
    })
  }

  private onServiceWorkerRegistrationUpdated = (params: Protocol.ServiceWorker.WorkerRegistrationUpdatedEvent) => {
    this.automation.onServiceWorkerRegistrationUpdated?.(params)
  }

  private onServiceWorkerVersionUpdated = (params: Protocol.ServiceWorker.WorkerVersionUpdatedEvent) => {
    this.automation.onServiceWorkerVersionUpdated?.(params)
  }

  private onExecutionContextCreated = (event: Protocol.Runtime.ExecutionContextCreatedEvent) => {
    debugVerbose('new execution context:', event)
    this.executionContexts.set(event.context.id, event.context)
  }

  private isAutMainWorld = async (executionContextId: Protocol.Runtime.ExecutionContextId) => {
    const context = this.executionContexts.get(executionContextId)

    return !!context?.auxData?.isDefault && this._isAUTFrame(context.auxData.frameId)
  }

  // the experimental driver can't listen for errors in a cross-origin AUT, so it learns of them here
  private onExceptionThrown = (event: Protocol.Runtime.ExceptionThrownEvent) => this.remoteErrors.report(this.reportException(event))

  private reportException = async ({ exceptionDetails }: Protocol.Runtime.ExceptionThrownEvent) => {
    try {
      if (!exceptionDetails.executionContextId || !(await this.isAutMainWorld(exceptionDetails.executionContextId))) {
        return
      }

      await this.automation.push('remote:uncaught:exception', await cdpUncaughtException(this.sendDebuggerCommandFn, exceptionDetails))
    } catch (err) {
      debugVerbose('failed to report AUT exception: %s', err?.message)
    }
  }

  private onBindingCalled = async ({ name, payload, executionContextId }: Protocol.Runtime.BindingCalledEvent) => {
    if (name !== REMOTE_STUB_BINDING) {
      return
    }

    try {
      if (await this.isAutMainWorld(executionContextId)) {
        await this.automation.push('remote:stub:call', parseStubCall(payload))
      }
    } catch (err) {
      debugVerbose('failed to report a stub call: %s', err?.message)
    }
  }

  private onJavascriptDialogOpening = async ({ type, message }: Protocol.Page.JavascriptDialogOpeningEvent) => {
    try {
      await answerRemoteDialog(this.automation, type, message, (accept) => this.sendDebuggerCommandFn('Page.handleJavaScriptDialog', { accept }))
    } catch (err) {
      debugVerbose('failed to report dialog: %s', err?.message)
    }
  }

  private pushAutNavigation = async (frameId: string, navigation: RemoteNavigation) => {
    try {
      if (await this._isAUTFrame(frameId)) {
        await this.automation.push('remote:navigation', navigation)
      }
    } catch (err) {
      debugVerbose('failed to report AUT navigation: %s', err?.message)
    }
  }

  // a document request that starts its own loader is a cross-document navigation
  private onAutDocumentRequest = async ({ type, frameId, requestId, loaderId }: Protocol.Network.RequestWillBeSentEvent) => {
    if (type === 'Document' && frameId && requestId === loaderId) {
      await this.pushAutNavigation(frameId, { event: 'started' })
    }
  }

  private onFrameStoppedLoading = ({ frameId }: Protocol.Page.FrameStoppedLoadingEvent) => this.pushAutNavigation(frameId, { event: 'stopped' })

  private onNavigatedWithinDocument = ({ frameId, navigationType }: Protocol.Page.NavigatedWithinDocumentEvent) => {
    return this.pushAutNavigation(frameId, { event: 'withinDocument', source: navigationType === 'fragment' ? 'hashchange' : 'history' })
  }

  private onExecutionContextDestroyed = (event: Protocol.Runtime.ExecutionContextDestroyedEvent) => {
    debugVerbose('removing execution context', event)
    if (this.executionContexts.has(event.executionContextId)) {
      this.executionContexts.delete(event.executionContextId)
    }

    for (const [frameId, contextId] of this.activationWorlds) {
      if (contextId === event.executionContextId) {
        this.activationWorlds.delete(frameId)
      }
    }
  }

  // Chromium clears every context when the top frame navigates, taking the isolated
  // worlds with them
  private onExecutionContextsCleared = () => {
    this.activationWorlds.clear()
  }

  // A page with sticky user activation can open a "Leave site?" dialog from a `beforeunload`
  // handler. Nobody answers it during a run, so navigation would wait on it forever. Accept
  // the dialog so the navigation goes ahead, as it would if the page had no handler.
  // Other dialog types come from the AUT's alert/confirm/prompt, which the driver stubs.
  // A dialog from the top frame is the runner's own, such as Studio's unsaved changes
  // warning, and is left for the user to answer. The experimental driver answers every
  // dialog itself.
  private onBeforeUnloadDialogOpening = async (params: Protocol.Page.JavascriptDialogOpeningEvent) => {
    if (params.type !== 'beforeunload' || this.answersAutDialogs) {
      return
    }

    if (this.isFromTopFrame(params)) {
      debug('leaving beforeunload dialog from the top frame %o', { url: params.url })

      return
    }

    debug('accepting beforeunload dialog %o', { url: params.url, frameId: params.frameId })

    if (!this.browserAcceptsBeforeUnloadDialogs) {
      try {
        await this.sendDebuggerCommandFn('Page.handleJavaScriptDialog', { accept: true })
      } catch (err) {
        debug('failed to accept beforeunload dialog: %s', err?.message)

        return
      }
    }

    await this.automation.push('beforeunload:dialog:accepted', { message: params.message, url: params.url }).catch((err) => {
      debug('failed to report accepted beforeunload dialog: %s', err?.message)
    })
  }

  private isFromTopFrame (params: Protocol.Page.JavascriptDialogOpeningEvent) {
    // A tab's top frame keeps its id across navigations, unlike its url, which
    // starts as about:blank before the runner loads.
    const topFrameId = this.topFrameId ?? this.frameTree?.frame.id

    if (params.frameId !== undefined && topFrameId !== undefined) {
      return params.frameId === topFrameId
    }

    // Without both frame ids, the frame's url tells: the runner's page, once Cypress
    // has seen it, or before that, Cypress's `/__/` route that serves the runner.
    try {
      const url = new URL(params.url)

      if (this.runnerPageUrl) {
        return url.origin === this.runnerPageUrl.origin && url.pathname === this.runnerPageUrl.pathname
      }

      return url.pathname.startsWith('/__/')
    } catch {
      return false
    }
  }

  // The top frame is about:blank until the runner loads, which isn't the runner's page.
  private noteRunnerPage (url: string | undefined) {
    try {
      const pageUrl = new URL(url ?? '')

      if (pageUrl.protocol === 'http:' || pageUrl.protocol === 'https:') {
        this.runnerPageUrl = pageUrl
      }
    } catch {
      debugVerbose('top frame url is not a page url: %s', url)
    }
  }

  private getAllCookies = async (filter: CyCookieFilter) => {
    const result: Protocol.Network.GetAllCookiesResponse = await this.sendDebuggerCommandFn('Network.getAllCookies')

    return convertCdpCookiesToCyCookies(result.cookies)
    .filter((cookie: CyCookie) => {
      const matches = cookieMatches(cookie, filter)

      debugVerbose('cookie matches filter? %o', { matches, cookie, filter })

      return matches
    })
  }

  private getCookiesByUrl = async (url): Promise<CyCookie[]> => {
    const result: Protocol.Network.GetCookiesResponse = await this.sendDebuggerCommandFn('Network.getCookies', {
      urls: [url],
    })

    const isLocalhost = isLocalhostNetworkTools(new URL(url))

    return convertCdpCookiesToCyCookies(result.cookies)
    .filter((cookie) => {
      // Chrome returns all cookies for a URL, even if they wouldn't normally
      // be sent with a request. This standardizes it by filtering out ones
      // that are secure but not on a secure context

      // localhost is considered a secure context (even when http:)
      // and it's required for cross origin support when visiting a secondary
      // origin so that all its cookies are sent.
      return !(cookie.secure && url.startsWith('http:') && !isLocalhost)
    })
  }

  private getCookie = async (filter: CyCookieFilter): Promise<CyCookie | null> => {
    const cookies = await this.getAllCookies(filter)

    return _.get(cookies, 0, null)
  }

  private _updateFrameTree = (client: CriClient, eventName) => {
    return async () => {
      debugVerbose(`update frame tree for ${eventName}`)

      this.gettingFrameTree = (async () => {
        try {
          this.frameTree = (await client.send('Page.getFrameTree')).frameTree
          debugVerbose('frame tree updated')
        } catch (err) {
          debugVerbose('failed to update frame tree:', err.stack)
        } finally {
          this.gettingFrameTree = null
        }
      })()
    }
  }

  private _continueRequest = (client, params, header?) => {
    const details: Protocol.Fetch.ContinueRequestRequest = {
      requestId: params.requestId,
    }

    if (header) {
    // headers are received as an object but need to be an array
    // to modify them
      const currentHeaders = _.map(params.request.headers, (value, name) => ({ name, value }))

      details.headers = [
        ...currentHeaders,
        header,
      ]
    }

    debugVerbose('continueRequest: %o', details)

    client.send('Fetch.continueRequest', details).catch((err) => {
    // swallow this error so it doesn't crash Cypress.
    // an "Invalid InterceptionId" error can randomly happen in the driver tests
    // when testing the redirection loop limit, when a redirect request happens
    // to be sent after the test has moved on. this shouldn't crash Cypress, in
    // any case, and likely wouldn't happen for standard user tests, since they
    // will properly fail and not move on like the driver tests
      debugVerbose('continueRequest failed, url: %s, error: %s', params.request.url, err?.stack || err)
    })
  }

  /**
   * Locates the AUT frame within a frame tree. The runner seeds the AUT
   * iframe's window.name with AUT_FRAME_NAME_IDENTIFIER, but the AUT can
   * overwrite window.name at any point, so the id of the frame we last matched
   * by name is remembered and reused for as long as that frame is attached —
   * ids are stable for the lifetime of the iframe element.
   */
  private _findAutFrame = (frameTree: HasFrame | undefined): HasFrame | undefined => {
    const isAutName = (item: HasFrame) => !!item.frame?.name?.startsWith(AUT_FRAME_NAME_IDENTIFIER)

    let frame = _.find(frameTree?.childFrames || [], isAutName) as HasFrame | undefined

    // Cy-in-cy nests the real AUT under the outer AUT frame
    if (process.env.CYPRESS_INTERNAL_E2E_TESTING_SELF && frame) {
      frame = _.find(frame.childFrames || [], isAutName) as HasFrame | undefined
    }

    if (frame) {
      this.autFrameId = frame.frame.id

      return frame
    }

    return this.autFrameId ? findFrameById(frameTree, this.autFrameId) : undefined
  }

  private _isAUTFrame = async (frameId: string) => {
    debugVerbose('need frame tree')

    // the request could come in while in the middle of getting the frame tree,
    // which is asynchronous, so wait for it to be fetched
    if (this.gettingFrameTree) {
      debugVerbose('awaiting frame tree')

      await this.gettingFrameTree
    }

    const autFrame = this._findAutFrame(this.frameTree)

    return !!autFrame && autFrame.frame.id === frameId
  }

  isAUTFrame = (frameId: string) => {
    return this._isAUTFrame(frameId)
  }

  /**
   * Notifies the listener with the committed URL when the AUT frame
   * navigates. Protocol-neutral surface: the consumer (the CDP Fetch network
   * runtime's simulated-top tracking) gets the fact of an AUT document
   * commit without referencing CDP events or frame ids.
   */
  onAUTFrameNavigated = (listener: (url: string) => void): (() => void) => {
    this.autFrameNavigatedListener = listener

    return () => {
      // only clear our own subscription — a stale unsubscribe (e.g. a
      // stopped runtime) must not wipe a successor's
      if (this.autFrameNavigatedListener === listener) {
        this.autFrameNavigatedListener = undefined
      }
    }
  }

  private _onFrameNavigated = async (params: Protocol.Page.FrameNavigatedEvent) => {
    // a frame without a parent is the runner's page, so a failed frame tree lookup doesn't leave it unknown
    if (!params.frame.parentId) {
      this.topFrameId = params.frame.id
      this.noteRunnerPage(params.frame.url)
    }

    if (!this.autFrameNavigatedListener) {
      return
    }

    try {
      if (await this._isAUTFrame(params.frame.id)) {
        this.autFrameNavigatedListener?.(params.frame.url)
      }
    } catch (err) {
      debugVerbose('frameNavigated AUT lookup failed: %s', err?.message)
    }
  }

  private _getAutFrame = async () => {
    try {
      if (this.gettingFrameTree) {
        debugVerbose('awaiting frame tree')

        await this.gettingFrameTree
      }

      const frameTree = (await this.send('Page.getFrameTree')).frameTree

      this.topFrameId = frameTree?.frame?.id ?? this.topFrameId
      this.noteRunnerPage(frameTree?.frame?.url)

      let frame = this._findAutFrame(frameTree)

      if (!frame) {
        // if for whatever reason we cannot identify the AUT frame, fall back to the first child
        // frame that is not one of the runner's own iframes — the AUT is the only child of top
        // that the runner does not name itself
        debugVerbose('could not identify AUT frame, falling back to the first non-runner child frame %o', { childFrameNames: frameTree?.childFrames?.map((item) => item.frame?.name) })

        frame = _.find(frameTree?.childFrames || [], (item: HasFrame) => {
          return !isRunnerFrameName(item.frame?.name)
        }) as HasFrame | undefined

        if (!frame) {
          throw new Error('Could not find AUT frame')
        }
      }

      return frame.frame
    } catch (err) {
      debugVerbose('failed to get aut frame:', err.stack)

      throw new Error('Could not find AUT frame', { cause: err })
    }
  }

  _handlePausedRequests = async (client: CriClient) => {
    // NOTE: only supported in chromium based browsers
    await client.send('Fetch.enable', {
      // only enable request pausing for documents to determine the AUT iframe
      patterns: [{
        resourceType: 'Document',
      }],
    })

    // adds a header to the request to mark it as a request for the AUT frame
    // itself, so the proxy can utilize that for injection purposes
    client.on('Fetch.requestPaused', async (params: Protocol.Fetch.RequestPausedEvent) => {
      if (await this._isAUTFrame(params.frameId)) {
        debugVerbose('add X-Cypress-Is-AUT-Frame header to: %s', params.request.url)

        return this._continueRequest(client, params, {
          name: AUT_FRAME_HEADER,
          value: getMetadataHeaderValue(),
        })
      }

      return this._continueRequest(client, params)
    })
  }

  // we can't get the frame tree during the Fetch.requestPaused event, because
  // the CDP is tied up during that event and can't be utilized. so we maintain
  // a reference to it that's updated when it's likely to have been changed
  _listenForFrameTreeChanges = (client: CriClient) => {
    debugVerbose('listen for frame tree changes')

    client.on('Page.frameAttached', this._updateFrameTree(client, 'Page.frameAttached'))
    client.on('Page.frameDetached', this._updateFrameTree(client, 'Page.frameDetached'))
    client.on('Page.frameNavigated', this._onFrameNavigated)
  }

  /**
   * Fetch and cache the current frame tree. Needed when attaching to an
   * already-loaded page (e.g. cy-in-cy connectToExisting) where frameAttached
   * will not fire for existing frames.
   */
  seedFrameTree = async (client: CriClient) => {
    await this._updateFrameTree(client, 'seedFrameTree')()
  }

  onRequest = async <T extends keyof AutomationCommands>(message: T, data: AutomationCommands[T]['dataType']): Promise<AutomationCommands[T]['returnType']> => {
    let setCookie

    switch (message) {
      case 'get:cookies':
        if (data.url) {
          return this.getCookiesByUrl(data.url)
        }

        return this.getAllCookies(data)
      case 'get:cookie':
        return this.getCookie(data)
      case 'set:cookie': {
        setCookie = convertCyCookieToCdpCookie(data)

        const result: Protocol.Network.SetCookieResponse = await this.sendDebuggerCommandFn('Network.setCookie', setCookie)

        if (!result.success) {
          // i wish CDP provided some more detail here, but this is really it in v1.3
          // @see https://chromedevtools.github.io/devtools-protocol/tot/Network/#method-setCookie
          throw new Error(`Network.setCookie failed to set cookie: ${JSON.stringify(setCookie)}`)
        }

        return this.getCookie(data)
      }

      case 'add:cookies':
        setCookie = data.map((cookie) => convertCyCookieToCdpCookie(cookie)) as Protocol.Network.SetCookieRequest[]

        return this.sendDebuggerCommandFn('Network.setCookies', { cookies: setCookie })

      case 'set:cookies':
        setCookie = data.map((cookie) => convertCyCookieToCdpCookie(cookie))

        await this.sendDebuggerCommandFn('Network.clearBrowserCookies')

        return this.sendDebuggerCommandFn('Network.setCookies', { cookies: setCookie })

      case 'clear:cookie': {
        // always resolve with the value of the removed cookie. also, getting
        // the cookie via CDP first will ensure that we send a cookie `domain`
        // to CDP that matches the cookie domain that is really stored
        const cookieToBeCleared = await this.getCookie(data)

        if (!cookieToBeCleared) {
          return cookieToBeCleared
        }

        await this.sendDebuggerCommandFn('Network.deleteCookies', _.pick(cookieToBeCleared, 'name', 'domain'))

        return cookieToBeCleared
      }

      case 'clear:cookies': {
        const clearedCookies: CyCookie[] = []

        for (const cookie of data as CyCookieFilter[]) {
          // resolve with the value of the removed cookie
          // also, getting the cookie via CDP first will ensure that we send a cookie `domain` to CDP
          // that matches the cookie domain that is really stored
          const cookieToBeCleared = await this.getCookie(cookie)

          // if the cookie no longer exists, there is nothing to clear or report back
          if (!cookieToBeCleared) {
            continue
          }

          await this.sendDebuggerCommandFn('Network.deleteCookies', _.pick(cookieToBeCleared, 'name', 'domain'))

          clearedCookies.push(cookieToBeCleared)
        }

        return clearedCookies
      }

      case 'is:automation:client:connected':
        return true
      case 'remote:debugger:protocol':
        return this.sendDebuggerCommandFn(data.command, data.params, data.sessionId)
      case 'take:screenshot': {
        debugVerbose('capturing screenshot')

        await this.focusTabForScreenshot()

        let screenshot: Protocol.Page.CaptureScreenshotResponse

        try {
          screenshot = await this.sendDebuggerCommandFn('Page.captureScreenshot', { format: 'png' })
        } catch (err) {
          throw new Error(`The browser responded with an error when Cypress attempted to take a screenshot.\n\nDetails:\n${err.message}`, { cause: err })
        }

        return `data:image/png;base64,${screenshot.data}`
      }
      case 'reset:browser:state':
        return this.resetBrowserState()
      case 'reset:browser:tabs:for:next:spec':
        return this.sendCloseCommandFn(data.shouldKeepTabOpen)
      case 'focus:browser:window':
        return this.sendDebuggerCommandFn('Page.bringToFront')
      case 'get:heap:size:limit':
        return this.sendDebuggerCommandFn('Runtime.evaluate', { expression: 'performance.memory.jsHeapSizeLimit' })
      case 'collect:garbage':
        return this.sendDebuggerCommandFn('HeapProfiler.collectGarbage')
      case 'key:press':
        return cdpKeyPress(toSupportedKey(data.key), this.sendDebuggerCommandFn, this.executionContexts, (await this.send('Page.getFrameTree')).frameTree)
      case 'get:aut:url':
        return cdpGetUrl(this.sendDebuggerCommandFn, this.executionContexts, await this._getAutFrame())
      case 'reload:aut:frame':
        return cdpReloadFrame(this.sendDebuggerCommandFn, this.executionContexts, await this._getAutFrame(), data.forceReload)
      case 'navigate:aut:history':
        return cdpNavigateHistory(this.sendDebuggerCommandFn, this.executionContexts, await this._getAutFrame(), data.historyNumber)
      case 'get:aut:title':
        return cdpGetFrameTitle(this.sendDebuggerCommandFn, this.executionContexts, await this._getAutFrame())
      case 'activate:aut:frame':
        return cdpActivateFrame(this.sendDebuggerCommandFn, this.activationWorlds, await this._getAutFrame())
      case 'remote:agent':
      {
        const request: RemoteAgentRequest = data
        const callInAut = async () => this.remoteAgent.call(await this._getAutFrame(), request)

        if (!this.remoteTabs) {
          return request.tab ? tabsNotSupported('Electron') : callInAut()
        }

        return this.remoteTabs.call(request, callInAut)
      }
      case 'remote:stub:add':
        return this.remoteStubs.add(data)
      case 'remote:stub:update':
        return this.remoteStubs.update(data)
      case 'remote:stubs:reset':
        return this.remoteStubs.reset()
      case 'remote:clock:install':
        return this.remoteClock.install(data)
      case 'remote:clock:tick':
        return this.remoteClock.tick(data)
      case 'remote:clock:set:system:time':
        return this.remoteClock.setSystemTime(data)
      case 'remote:clock:restore':
        return this.remoteClock.restore()
      case 'remote:errors:flush':
        return this.remoteErrors.flush()
      case 'remote:aut:call':
        return callRemoteAut(this.evaluateInAut, data)
      case 'remote:visit:before:load':
        return this.remoteVisit.beforeLoad(data)
      case 'remote:visit:on:load':
        return this.remoteVisit.onLoad(data)
      case 'remote:page:hooks:before:load':
        return this.remotePageHooks.setBeforeLoad(data.hooks)
      case 'remote:page:hooks:on:load':
        return this.remotePageHooks.onLoad(data.hooks)
      default:
        throw new Error(`No automation handler registered for: '${message}'`)
    }
  }
}
