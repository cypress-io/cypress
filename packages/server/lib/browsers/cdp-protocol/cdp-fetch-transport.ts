import type { Protocol } from 'devtools-protocol'
import debugModule from 'debug'
import { STATUS_CODES } from 'http'
import { Readable } from 'stream'
import type { ForHttpIntercept, HttpRequest } from '@packages/network-interception'
import { HttpIntercept, isRedirectStatus } from '@packages/network-interception'
import type { ResourceType } from '@packages/proxy'
import type { BodyDigest } from './body-digest'
import { digestBody } from './body-digest'
import type { ICriClient } from './cri-client'
import { createCdpFetchCodec, toUnchangedFulfilledHeaders } from './cdp-fetch-codec'
import { CDPNetworkExtraInfo } from './cdp-network-extra-info'
import { CdpBodyCapture, isProvablyFinite } from './cdp-body-capture'
import { toNetworkError } from './cdp-network-error'
import { AUT_FRAME_HEADER, EXTRA_TARGET_HEADER, getMetadataHeaderValue } from '../constants'
import { normalizeResourceType } from './normalize-resource-type'
import type { CookiesBeforeIntercept } from './cdp-set-cookie-sync'
import { planSetCookieSync } from './cdp-set-cookie-sync'
import { isTakenBodyReadError, readResponseBody } from './read-response-body'
import { errorMessage } from '../../util/error_message'

const debug = debugModule('cypress:server:browsers:cdp-fetch-transport')

// The AUT injection marks synchronous XHRs with this header (see
// packages/runner/injection/patches/xmlHttpRequest.ts).
const isSyncRequest = (event: Protocol.Fetch.RequestPausedEvent): boolean => {
  return Object.keys(event.request.headers).some((name) => name.toLowerCase() === 'x-cypress-is-sync-request')
}

type CdpFetchClient = Pick<ICriClient, 'send' | 'on' | 'off'>

type CdpFetchRequest = Protocol.Fetch.RequestPausedEvent['request']
const INVALID_INTERCEPTION_ID = /Invalid InterceptionId/

const setCookieHeaders = (headers: Protocol.Fetch.HeaderEntry[]): string[] => {
  return headers
  .filter(({ name }) => name.toLowerCase() === 'set-cookie')
  // devtools folds multiple Set-Cookie values into one newline-separated string
  .flatMap(({ value }) => value.split('\n'))
}

const hasCookieHeader = (headers: Protocol.Network.Headers): boolean => {
  return Object.keys(headers).some((name) => name.toLowerCase() === 'cookie')
}

// Shared by every session this transport enables so none of them can drift
// into pausing a different set of requests than the others.
const FETCH_PATTERNS: Protocol.Fetch.EnableRequest = {
  patterns: [{
    requestStage: 'Request',
  }, {
    requestStage: 'Response',
  }],
}

// CDP refuses Fetch.getResponseBody for a pause in the redirect-received state,
// and documents a redirect status plus a location header as the way to tell that
// state apart from response-received. Drift from MITM: redirect bodies are
// therefore empty to middleware under proxy-disabled mode — CDP cannot provide
// them — so 3xx handling differs from the MITM path, which may still surface
// whatever the origin sent. That empty buffer is also the origin digest source,
// so an untouched 3xx continues natively while a middleware that writes a body
// onto one falls back to fulfill.
const isRedirectPause = (event: Protocol.Fetch.RequestPausedEvent): boolean => {
  return isRedirectStatus(event.responseStatusCode)
    && !!event.responseHeaders?.some(({ name }) => name.toLowerCase() === 'location')
}

// Internal Cypress markers injected onto paused requests for the
// intercept/legacy pipeline. Must never be forwarded to the origin — parity
// with ExtractCypressMetadataHeaders on the MITM path.
const INTERNAL_MARKER_HEADERS = new Set([
  AUT_FRAME_HEADER.toLowerCase(),
  EXTRA_TARGET_HEADER.toLowerCase(),
])

// Splits internal Cypress markers out of a header set in a single pass,
// reporting whether any were present.
const partitionInternalMarkers = (headers: Protocol.Network.Headers) => {
  const kept: Protocol.Network.Headers = {}
  let hadMarker = false

  for (const [name, value] of Object.entries(headers)) {
    if (INTERNAL_MARKER_HEADERS.has(name.toLowerCase())) {
      hadMarker = true
    } else {
      kept[name] = value
    }
  }

  return { kept, hadMarker }
}

// Unique per transport instance in this process — only needs to disambiguate
// concurrent extra-target sessions sharing one HttpIntercept, not to be
// globally unpredictable.
let extraTargetTransportCount = 0

type CdpFetchTransportOptions = {
  isAUTFrame?: (frameId: string) => Promise<boolean>
  /**
   * When true, mark every paused request with X-Cypress-Is-From-Extra-Target
   * so ExtractCypressMetadataHeaders can restrict the legacy pipeline to the
   * minimal extra-target middleware (MaybeSetBasicAuthHeaders). Stripped
   * before Fetch.continueRequest, same as the AUT frame marker.
   */
  isFromExtraTarget?: boolean
  /**
   * Pre-register a URL that will never receive Network.requestWillBeSent
   * (download-manager pauses omit networkId). Mirrors the MITM download-click
   * path so CorrelateBrowserPreRequest resolves immediately instead of waiting
   * the full pre-request timeout.
   */
  addPendingUrlWithoutPreRequest?: (url: string) => void
  /**
   * When set for a URL, the transport releases the request pause with a
   * page-invisible `Fetch.continueRequest` url override (plus the returned
   * headers) and releases the response pause untouched. No middleware runs
   * on the CDP side. Used to send strategy:file requests and internal-route
   * reads to the Cypress origin regardless of what origin the page believes it
   * is on — the wire request lands on our Express server (which runs the
   * pipeline exactly once) while the page keeps its impersonated URL. Receives
   * the request as the middleware onion would see it. If the browser rejects
   * the override, the pause goes through the normal interception flow.
   */
  resolveOriginRedirect?: (request: HttpRequest) => { url: string, headers: Record<string, string> } | undefined
  /**
   * Called with the HttpIntercept request id when the browser cancels a
   * request that is still paused in the middleware onion, so the pipeline can
   * tear the flow down the way a closed proxy socket does on the MITM path.
   */
  onRequestCanceled?: (requestId: string) => void
  /**
   * True when a response pause should skip the eager `Fetch.getResponseBody`
   * and let the browser stream the body natively (captured separately, if at
   * all, via CdpBodyCapture); false materializes as before.
   *
   * `hasMatchingRoute` is the request-stage route-match result stashed on the
   * response-pause deferred (see the `next` callback in `interceptRequest`) —
   * the authoritative match, not a response-time re-match. `isSyncRequest` is
   * likewise read at request stage.
   */
  shouldStreamBody?: (event: Protocol.Fetch.RequestPausedEvent, context: { hasMatchingRoute: boolean, isSyncRequest: boolean }) => boolean
  /**
   * True when a body the transport reads should be read in chunks with
   * Fetch.takeResponseBodyAsStream instead of one Fetch.getResponseBody. A
   * taken body is then always fulfilled, never continued. False (the default)
   * reads it whole.
   */
  readBodyInChunks?: (event: Protocol.Fetch.RequestPausedEvent) => boolean
  /**
   * Gates whether a stream-classified response arms CdpBodyCapture. False
   * (the default) when Test Replay is not recording — arming would just pump
   * bytes nobody reads.
   */
  shouldCaptureBody?: () => boolean
}

export interface CdpFetchTransportRequest extends CdpFetchRequest {
  id: string
  // Byte-accurate body for Fetch.continueRequest when middleware set a Buffer;
  // postData is its lossy utf8 string view, kept for pause comparison.
  postDataBuffer?: Buffer
  // Byte-accurate body the pause itself carried, decoded from postDataEntries.
  // Undefined when the browser reported no bytes for it, as it does for a
  // streamed upload it never buffered — see toPausePostData.
  pausePostDataBuffer?: Buffer
  requestId?: string
  resourceType?: ResourceType
  sessionId?: string
  // Request-stage route-match result, threaded from the neutral request —
  // see the `next` callback in `interceptRequest`.
  hadMatchingRoutes?: boolean
  responseTimeout?: number
}

export interface CdpFetchTransportResponse extends CdpFetchTransportRequest {
  body?: string
  bodySkipped?: boolean
  // The body was read with Fetch.takeResponseBodyAsStream, after which Chrome
  // only accepts Fetch.fulfillRequest or Fetch.failRequest for this pause.
  bodyTaken?: boolean
  bodyStream?: Readable
  // Side-channel capture of the bytes the browser delivered for a
  // stream-classified response (origin bytes when continued, the stubbed body
  // when middleware fulfilled), armed via CdpBodyCapture — populated only when
  // options.shouldCaptureBody opts in. Handed to Test Replay by the capture
  // notification middleware (proxy/lib/adapters/network-capture.ts).
  captureStream?: Readable
  fulfilled?: boolean
  originalBodyDigest?: BodyDigest
  // Paused in the redirect-received state, where Chrome ignores
  // continueResponse overrides
  redirectPause?: boolean
  // A document, which Chrome checks against the origin's frame-blocking
  // headers whatever continueResponse overrides
  documentPause?: boolean
  // Chrome's cookie handling before cy.intercept ran: the baseline the
  // response's final Set-Cookie headers are synced against
  cookiesBeforeIntercept?: CookiesBeforeIntercept
  requestId: string
  responseCode: number
  responseStatusText?: string
  responseHeaders?: Protocol.Fetch.HeaderEntry[]
}

/**
 * `headersReady` settles once the response pause has arrived and its headers
 * are resolved. A request's `responseTimeout` is bounded on that rather than on
 * the whole response so the body transfer, which can legitimately outlast the
 * time the browser took to respond, is not charged against a pause that arrived.
 */
type ResponsePauseDeferred = PromiseWithResolvers<CdpFetchTransportResponse> & {
  headersReady: PromiseWithResolvers<void>
  // key into inFlightByNetworkId; absent when the pause carried no networkId
  networkKey?: string
  // Request-stage route-match result, stashed once the outbound request comes
  // back from the middleware onion — read by resolveResponse's shouldStreamBody
  // call so classification agrees with the interception that actually ran.
  hadMatchingRoutes?: boolean
  // Set from the request-stage headers: request middleware strips the header
  // before continuing, so the response pause no longer carries it.
  isSyncRequest?: boolean
  // Chrome's cookie store as it was when the request was continued, read for
  // requests a cy.intercept route matched. Resolves to undefined when the read
  // failed.
  cookieStoreWhenContinued?: Promise<Protocol.Network.Cookie[] | undefined>
}

// net-stubbing sets this flag on the error it throws for `forceNetworkError`, and the
// proxy copies it to the error it raises when that closes the browser connection
const isForcedNetworkError = (err: unknown): boolean => {
  return err instanceof Error && 'isForceNetworkError' in err && err.isForceNetworkError === true
}

export class CdpFetchTransport {
  private readonly inFlightRequests = new Map<string, ResponsePauseDeferred>()
  /**
   * The same flows as `inFlightRequests`, keyed by session-scoped Network
   * request id. Cancellation only ever arrives on the Network domain
   * (`Network.loadingFailed`), which knows nothing about Fetch request ids.
   */
  private readonly inFlightByNetworkId = new Map<string, ResponsePauseDeferred>()
  /**
   * Prefix for HttpIntercept / synthetic-codec request ids when this transport
   * owns an extra-target session. CDP network/request ids are only unique per
   * session; without a prefix, concurrent extra targets (or an extra target
   * overlapping the main target) would collide in the shared intercept maps.
   */
  private readonly requestIdPrefix: string

  /**
   * Fetch.requestIds this transport redirected to the Cypress origin at the
   * request stage (see `options.resolveOriginRedirect`).
   *
   * Request and response pauses arrive as separate events, so the response
   * side needs this to recognize a redirected flow:
   *
   * - `interceptRequest` adds the id when a redirect resolves, then continues
   *   the request with the url override.
   * - `resolveResponse` deletes the id and releases that pause untouched.
   *   Express already ran the pipeline for these — running it again here
   *   would double-process the response.
   * - `reset` clears the rest: a flow aborted before its response pause
   *   arrives (navigation away) has nothing else to remove its entry.
   */
  private readonly originRedirectedRequests = new Set<string>()

  // Bodies read with Fetch.takeResponseBodyAsStream, by Fetch request id, kept
  // until their pause is released: an error path that would otherwise continue
  // the response fulfills it with the origin's body instead. Not cleared by
  // reset(), since the flows reset() rejects still release their pauses after.
  private readonly takenBodies = new Map<string, { body: Buffer, event: Protocol.Fetch.RequestPausedEvent, sessionId?: string }>()

  private isStarted = false

  // Set for the duration of an in-flight start(), cleared once it settles
  // either way. attachChildSession awaits this instead of rejecting outright
  // when a child session attaches in the window before start() resolves -
  // see attachChildSession's own comment for why that window is real.
  private startPromise?: Promise<void>

  constructor (
    private readonly client: CdpFetchClient,
    private readonly httpIntercept: ForHttpIntercept<CdpFetchTransportRequest, CdpFetchTransportResponse> = new HttpIntercept(createCdpFetchCodec()),
    private readonly options: CdpFetchTransportOptions = {},
    private readonly networkExtraInfo: CDPNetworkExtraInfo = new CDPNetworkExtraInfo(client),
    private readonly bodyCapture: CdpBodyCapture = new CdpBodyCapture(client),
  ) {
    this.requestIdPrefix = options.isFromExtraTarget
      ? `extra-${++extraTargetTransportCount}:`
      : ''
  }

  /**
   * Enables the Fetch domain on a single CDP session.
   *
   * `Fetch.enable` is scoped to the session it is sent on. Omitting
   * `sessionId` enables the connection's own session — the target this
   * transport was constructed for, plus its subframes — and reaches nothing
   * else. Sibling sessions on the same connection keep their own Fetch state,
   * so each one whose traffic must run the middleware onion needs its own
   * call; without it, that session's requests never pause and go straight to
   * the network.
   *
   * Only the enable is per-session. Pauses from every enabled session arrive
   * on the shared connection carrying their own `sessionId`, which
   * `interceptRequest`/`resolveResponse` thread back through each reply, so
   * one pair of handlers serves all of them.
   *
   * Within a session, enabling is not additive: the last call replaces the
   * pattern list (while `Fetch.requestPaused` handlers stack). This transport
   * must therefore be the sole owner of the Fetch domain on every session it
   * enables. Enabling alongside `cdp_automation._handlePausedRequests` on one
   * session clobbers patterns and races `continueRequest` calls, which can
   * drop the `X-Cypress-Is-AUT-Frame` header or hang document requests until
   * the response times out or the transport resets. Coordinating two owners
   * is out of scope; do not enable both on one session.
   */
  private async enableFetch (sessionId?: string): Promise<void> {
    debug('enabling CDP Fetch on session %s', sessionId ?? '<own>')

    await this.client.send('Fetch.enable', FETCH_PATTERNS, sessionId)
  }

  /**
   * Attaches the Fetch handlers and enables interception on this transport's
   * own session. Child sessions that attach later (service workers,
   * origin-isolated iframes) come through `attachChildSession`.
   */
  async start (): Promise<void> {
    if (this.isStarted) {
      debug('start skipped (already started)')

      return
    }

    debug('starting CDP Fetch transport')
    this.client.on('Fetch.requestPaused', this.interceptRequest)
    this.client.on('Fetch.requestPaused', this.resolveResponse)
    // The Fetch domain reports nothing when a paused request is canceled, so
    // the Network domain is the only signal that a flow is never coming back.
    this.client.on('Network.loadingFailed', this.onLoadingFailed)
    // Fetch response pauses carry no Set-Cookie, sent request cookies or blocked
    // Set-Cookie lines. Only the Network extraInfo events tracked here do.
    this.networkExtraInfo.start()
    this.bodyCapture.start()
    // Set ahead of the own-session enable below settling, not after - the
    // listeners just registered are live regardless, and this also lets a
    // reentrant start() call above bail out immediately rather than kick off
    // a second attempt. attachChildSession accounts for this by checking
    // startPromise first: this being true does not by itself mean the
    // transport's own Fetch.enable has resolved yet.
    this.isStarted = true

    const startPromise = this.enableFetch()
    .then(() => {
      debug('CDP Fetch transport started')
    })
    .catch((err) => {
      this.client.off('Fetch.requestPaused', this.interceptRequest)
      this.client.off('Fetch.requestPaused', this.resolveResponse)
      this.client.off('Network.loadingFailed', this.onLoadingFailed)
      this.networkExtraInfo.stop()
      this.bodyCapture.stop()
      this.isStarted = false

      throw err
    })

    // Recorded so attachChildSession can await this exact attempt, then
    // cleared regardless of outcome - once settled, isStarted alone (true or
    // still false) is what future callers should key off of.
    this.startPromise = startPromise

    try {
      await startPromise
    } finally {
      if (this.startPromise === startPromise) {
        this.startPromise = undefined
      }
    }
  }

  /**
   * Enables interception on a child session attached to this transport's
   * connection. Those targets run their network on their own session rather
   * than the page's — a service worker's script fetch and fetch handlers, an
   * out-of-process iframe's (OOPIF) subresources — so without this their
   * requests bypass the middleware onion (and `cy.intercept`) entirely and
   * escape to the real origin.
   *
   * Must run while the target is still waiting for the debugger: callers
   * (CriClient._onAttachedToTarget for a fresh attach,
   * _onChildTargetReloadedAfterCrash for a crash reload) run this before
   * whichever connection releases the debugger — the page connection never
   * sends Runtime.runIfWaitingForDebugger itself; that stays the browser
   * connection's job.
   */
  async attachChildSession (sessionId: string): Promise<void> {
    if (this.startPromise) {
      // network-runtime.ts assigns CriClient.onChildTargetAttached to call
      // this before awaiting this transport's own start(), so a service
      // worker/iframe attach can legitimately land while start() is still
      // in flight - checked ahead of isStarted below, since start() flips
      // that to true before its own session's enable actually resolves (see
      // start()'s own comment). Awaiting the in-flight attempt here, rather
      // than treating this window as failure, also keeps this child
      // session's enable from racing ahead of the transport's own.
      await this.startPromise
    }

    // Re-checked rather than an else-if on the branch above: isStarted can
    // have gone true-then-false-again while this was waiting - stop() reads
    // isStarted too (already true before the transport's own enable
    // resolves) and can tear the transport back down mid-wait. Falling
    // through to enableFetch on a stopped transport would enable a session
    // with no Fetch.requestPaused handlers registered, pausing its requests
    // forever.
    if (!this.isStarted) {
      // No start was ever begun, the one that was already settled and
      // failed, or stop() ran while this was waiting on an in-flight start -
      // either way there is nothing left to wait for.
      debug('attachChildSession rejected (transport not started): %s', sessionId)

      throw new Error('CDP Fetch transport not started; cannot attach child session')
    }

    // Network.enable must never be added here — it does not respond on a
    // debugger-paused worker, which would deadlock every #34674 hold into
    // its 4s fallback.
    await this.enableFetch(sessionId)
  }

  /**
   * Clears in-flight request correlation without disabling CDP Fetch.
   * Used between tests so the next test still receives paused traffic.
   */
  reset (): void {
    debug('resetting CDP Fetch transport (%d in-flight request(s))', this.inFlightRequests.size)
    this.rejectAll(new Error('CDP Fetch transport reset'))
    // Redirected flows aborted mid-request (navigation away) never reach a
    // response pause, so nothing else would clear them.
    this.originRedirectedRequests.clear()
    this.networkExtraInfo.flush()
    this.bodyCapture.reset()
  }

  async stop (): Promise<void> {
    if (!this.isStarted) {
      debug('stop skipped (not started)')

      return
    }

    debug('stopping CDP Fetch transport (%d in-flight request(s))', this.inFlightRequests.size)

    // Set here, before Fetch.disable is even sent - not in the finally
    // below. A parked attachChildSession call may be awaiting startPromise
    // and wake the moment the start it was waiting on settles, which can
    // happen while this method's own Fetch.disable is still in flight (well
    // before the finally runs). isStarted has to already read false by
    // then, or that wake finds a transport that still looks started, enables
    // Fetch on the child session, and gets its request-paused handlers torn
    // out from under it the instant Fetch.disable actually resolves - an
    // intercepting session left with no handlers, committed as handled anyway.
    this.isStarted = false
    this.startPromise = undefined

    try {
      await this.client.send('Fetch.disable')
    } finally {
      this.client.off('Fetch.requestPaused', this.interceptRequest)
      this.client.off('Fetch.requestPaused', this.resolveResponse)
      this.client.off('Network.loadingFailed', this.onLoadingFailed)
      this.rejectAll(new Error('CDP Fetch transport stopped'))
      // Fetch.disable has released every pause, taken or not.
      this.takenBodies.clear()
      this.networkExtraInfo.stop()
      this.bodyCapture.stop()
      debug('CDP Fetch transport stopped')
    }
  }

  /**
   * The browser canceling a paused request — test isolation navigating to
   * about:blank is the common case — leaves its flow with nothing to wait for:
   * CDP emits no Fetch event for an abandoned pause, and the request never
   * reaches the network, so no pre-request or response pause is ever coming.
   *
   * Propagating the cancellation lets the pipeline's existing teardown run,
   * which on the MITM path is driven by the dying proxy socket. Both halves
   * are needed and neither is a no-op for the other's case: the abort covers a
   * flow still in request middleware (typically parked in pre-request
   * correlation, whose 2s timer would otherwise expire and log a warning), the
   * rejection covers one already continued and waiting on a response pause.
   */
  private onLoadingFailed = (event: Protocol.Network.LoadingFailedEvent, sessionId?: string): void => {
    // A request that failed on the wire still gets a Fetch response pause
    // carrying its error reason — resolveResponse owns those, and treating
    // them as cancellations here would silence a real failure.
    if (!event.canceled) {
      return
    }

    const networkKey = this.getNetworkKey(event.requestId, sessionId)
    const deferred = this.inFlightByNetworkId.get(networkKey)

    if (!deferred) {
      return
    }

    debug('browser canceled in-flight request %s', networkKey)

    this.inFlightByNetworkId.delete(networkKey)
    this.options.onRequestCanceled?.(`${this.requestIdPrefix}${event.requestId}`)
    deferred.reject(new Error(`CDP Fetch request canceled by the browser: ${networkKey}`))
  }

  private getNetworkKey (networkRequestId: string, sessionId?: string): string {
    return `${sessionId ?? 'root'}:${networkRequestId}`
  }

  private interceptRequest = async (event: Protocol.Fetch.RequestPausedEvent, sessionId?: string): Promise<void> => {
    if (event.responseErrorReason || typeof event.responseStatusCode === 'number') {
      return
    }

    // Fetch.requestId is unique per redirect hop and stable across that hop's
    // request-stage and response-stage pauses — it keys pause pairing only.
    // networkId (Network.requestWillBeSent id) is optional and shared across
    // hops; it joins Network-domain state (pre-requests, extraInfo), not the
    // in-flight Fetch map. Pre-request correlation is handled separately by the
    // addPendingUrlWithoutPreRequest registration below when networkId is absent.
    const fetchRequestId = event.requestId
    const networkRequestId = event.networkId ?? event.requestId

    // The request as the middleware onion sees it, so the resolver can make the
    // same decisions the middleware would.
    const request: CdpFetchTransportRequest = {
      ...event.request,
      headers: {
        ...event.request.headers,
      },
      id: `${this.requestIdPrefix}${networkRequestId}`,
      requestId: event.requestId,
      resourceType: normalizeResourceType(event.resourceType),
      sessionId,
    }

    let originRedirect: { url: string, headers: Record<string, string> } | undefined

    try {
      originRedirect = this.options.resolveOriginRedirect?.(request)
    } catch (err) {
      // A resolver failure must not strand the pause — fall through to the
      // normal interception flow.
      debug('resolveOriginRedirect failed for %s: %s', event.request.url, errorMessage(err))
    }

    // Without networkId there will never be a matching browser pre-request.
    // Register the URL so CorrelateBrowserPreRequest does not burn ~2s waiting.
    // A redirected strategy:file request needs it too: the Express-side
    // pipeline correlates the direct request, keyed on the page URL (Network
    // events report it, not the override).
    if (!event.networkId) {
      this.options.addPendingUrlWithoutPreRequest?.(event.request.url)
    }

    if (originRedirect) {
      debug('redirecting %s to the Cypress origin (%s) — page keeps its URL', event.request.url, originRedirect.url)

      this.originRedirectedRequests.add(event.requestId)

      try {
        await this.client.send('Fetch.continueRequest', {
          requestId: event.requestId,
          // The url override is not observable by the page: location, history,
          // Network events, and the HTTP cache all keep the impersonated URL.
          url: originRedirect.url,
          headers: [
            ...Object.entries(event.request.headers).map(([name, value]) => ({ name, value: String(value) })),
            ...Object.entries(originRedirect.headers).map(([name, value]) => ({ name, value })),
          ],
        }, sessionId)

        return
      } catch (err) {
        // Releasing the pause untouched would send an internal route to the
        // site under test, which cannot serve it. The normal flow answers it
        // through the middleware onion instead.
        debug('origin-redirect continueRequest failed for %s, intercepting instead: %s', event.request.url, errorMessage(err))

        this.originRedirectedRequests.delete(event.requestId)
      }
    }

    let requestContinued = false
    let response: CdpFetchTransportResponse | undefined
    let pausedResponse: CdpFetchTransportResponse | undefined
    let responseRequestId: string | undefined
    let responseSessionId: string | undefined
    let deferred: ResponsePauseDeferred | undefined

    try {
      debug('intercepting request pause %s %s (fetchRequestId=%s, networkRequestId=%s, resourceType=%s)',
        event.request.method,
        event.request.url,
        fetchRequestId,
        networkRequestId,
        event.resourceType)

      // Mark AUT documents for the intercept/legacy pipeline the same way the
      // MITM path does (header in, stripped before upstream). Never send this
      // internal marker to the origin on Fetch.continueRequest.
      const markAsAUTFrame = event.resourceType === 'Document' && event.frameId && this.options.isAUTFrame
        ? await this.options.isAUTFrame(event.frameId)
        : false

      if (markAsAUTFrame) {
        debug('marking AUT frame document %s', event.request.url)
        // Node's IncomingMessage lowercases headers on the MITM path; the
        // synthetic CDP codec does not. Use the lowercase form ExtractCypressMetadataHeaders reads.
        request.headers[AUT_FRAME_HEADER.toLowerCase()] = getMetadataHeaderValue()
      }

      // Extra-target sessions (popups / _blank) share this transport with
      // isFromExtraTarget so MaybeSetBasicAuthHeaders still runs on the browser (CDP)
      // network path (the MITM proxy never sees those requests).
      if (this.options.isFromExtraTarget) {
        debug('marking extra-target request %s', event.request.url)
        request.headers[EXTRA_TARGET_HEADER.toLowerCase()] = getMetadataHeaderValue()
      }

      const responseDeferred: ResponsePauseDeferred = {
        ...Promise.withResolvers<CdpFetchTransportResponse>(),
        headersReady: Promise.withResolvers<void>(),
        ...(event.networkId ? { networkKey: this.getNetworkKey(event.networkId, sessionId) } : {}),
        isSyncRequest: isSyncRequest(event),
      }

      // reset()/stop() may reject this before the continue callback races on
      // it (e.g. a between-tests reset while request middleware is still
      // running); observe it so that never becomes an unhandled rejection.
      // Releasing headersReady also ends a wait no pause will ever arrive for.
      responseDeferred.promise.catch((err: Error) => {
        debug('in-flight response deferred rejected for %s: %s', event.request.url, err.message)
        responseDeferred.headersReady.resolve()
      })

      deferred = responseDeferred

      this.inFlightRequests.set(fetchRequestId, deferred)

      if (deferred.networkKey) {
        this.inFlightByNetworkId.set(deferred.networkKey, deferred)
      }

      response = await this.httpIntercept.handle(request, async (outbound) => {
        // The authoritative route match: computed once, at request stage, by
        // the middleware that actually ran (SetMatchingRoutes) — read back by
        // resolveResponse instead of re-matching against a possibly
        // handler-mutated request at response time.
        responseDeferred.hadMatchingRoutes = outbound.hadMatchingRoutes

        const headers = await this.continueRequestHeaders(event, outbound)

        debug('continuing request %s %s %o',
          outbound.method ?? event.request.method,
          outbound.url,
          {
            urlChanged: outbound.url !== event.request.url,
            methodChanged: outbound.method !== event.request.method,
            postDataChanged: outbound.postData !== event.request.postData,
            postDataBufferSet: !!outbound.postDataBuffer,
            headersChanged: !!headers,
          })

        // The cookie sync restores what the origin's Set-Cookie overwrote from
        // this read. Only a cy.intercept handler can drop those lines, so it is
        // skipped when no route matched. Nothing may be awaited between the
        // read and continueRequest, or Chrome stores the response's cookies
        // before answering it.
        if (outbound.hadMatchingRoutes) {
          responseDeferred.cookieStoreWhenContinued = this.readCookieStore(outbound.sessionId)
        }

        await this.client.send('Fetch.continueRequest', {
          requestId: event.requestId,
          ...(outbound.url !== event.request.url ? { url: outbound.url } : {}),
          ...(outbound.method !== event.request.method ? { method: outbound.method } : {}),
          // Fetch.continueRequest's postData is a CDP binary param (base64
          // over JSON); the pause's event.request.postData is plaintext, so
          // only the outgoing value is encoded. Sending plaintext makes CDP
          // reject the continue ("invalid base64 string") — or worse, accept
          // base64-shaped plaintext and hand the origin corrupted bytes.
          ...(outbound.postDataBuffer || outbound.postData !== event.request.postData
            ? { postData: (outbound.postDataBuffer ?? Buffer.from(outbound.postData ?? '', 'utf8')).toString('base64') }
            : {}),
          ...(headers ? { headers } : {}),
        }, outbound.sessionId).catch((err: Error) => {
          // The page aborting a paused request drops the pause, sometimes before Network.loadingFailed arrives
          if (INVALID_INTERCEPTION_ID.test(err.message)) {
            this.options.onRequestCanceled?.(request.id)
          }

          throw err
        })

        requestContinued = true

        // Like the MITM path, only a request handler's responseTimeout bounds
        // the wait; otherwise the origin may take any time to send headers.
        // Abandoned flows settle on a canceled Network.loadingFailed (not
        // emitted for service workers or downloads) or on reset()/stop().
        let timeout: NodeJS.Timeout | undefined

        try {
          if (outbound.responseTimeout) {
            const responseTimeout = outbound.responseTimeout

            await Promise.race([
              responseDeferred.headersReady.promise,
              new Promise<never>((_resolve, reject) => {
                timeout = setTimeout(() => {
                  // The code the MITM path's upstream request fails with, which
                  // the driver reports as a responseTimeout error.
                  reject(Object.assign(new Error(`ESOCKETTIMEDOUT waiting ${responseTimeout}ms for a response to ${event.request.url}`), { code: 'ESOCKETTIMEDOUT' }))
                }, responseTimeout)
              }),
            ])
          }

          pausedResponse = await responseDeferred.promise

          responseRequestId = pausedResponse.requestId
          responseSessionId = pausedResponse.sessionId

          return pausedResponse
        } finally {
          clearTimeout(timeout)
        }
      })

      await this.syncSetCookies(response, responseDeferred.cookieStoreWhenContinued)

      if (response.fulfilled) {
        // base64 of the gzip magic bytes starts with 'H4sI' — an encoded body
        // here with no content-encoding header means mangled rendering
        debug('fulfilling %s: status %s, content-encoding %s, body prefix %s', event.request.url, response.responseCode, response.responseHeaders?.find(({ name }) => name.toLowerCase() === 'content-encoding')?.value, response.body?.slice(0, 8))

        await this.client.send('Fetch.fulfillRequest', {
          requestId: response.requestId,
          responseCode: response.responseCode,
          // CDP rejects a status code it has no built-in reason phrase for
          // ("Invalid http status code or phrase"), which turns req.reply(777)
          // into a silently released pause. Node's MITM path serves unknown
          // codes with the phrase "unknown"; mirror that.
          responsePhrase: STATUS_CODES[response.responseCode] ?? 'unknown',
          ...(response.responseHeaders ? { responseHeaders: response.responseHeaders } : {}),
          ...(response.body !== undefined
            ? { body: response.body }
            : response.bodyTaken ? { body: this.takenBodies.get(response.requestId)?.body.toString('base64') ?? '' } : {}),
        }, response.sessionId)
      } else {
        // Chrome rejects a status override sent without headers, and headers
        // sent without a status ("Cannot override only status or headers, both
        // should be provided"). So an unchanged response overrides neither, and
        // a status-only change sends the pause's own headers along with it.
        const statusChanged = pausedResponse !== undefined && response.responseCode !== pausedResponse.responseCode
        const responseHeaders = response.responseHeaders ?? (statusChanged ? pausedResponse?.responseHeaders ?? [] : undefined)

        debug('continuing response %s: status %s, headers overridden %s', event.request.url, response.responseCode, !!responseHeaders)

        await this.client.send('Fetch.continueResponse', {
          requestId: response.requestId,
          ...(responseHeaders ? {
            responseCode: response.responseCode,
            // Chrome rejects a code it has no built-in phrase for, so an
            // unknown code carries the phrase "unknown", as Node sends it on
            // the HTTP proxy path.
            ...(STATUS_CODES[response.responseCode] ? {} : { responsePhrase: 'unknown' }),
            responseHeaders,
          } : {}),
        }, response.sessionId)
      }

      this.takenBodies.delete(response.requestId)
      this.cleanup(fetchRequestId, deferred)
    } catch (err) {
      if (requestContinued) {
        deferred?.reject(err)
      }

      this.cleanup(fetchRequestId, deferred)

      if (event.networkId) {
        // an errored flow gets no more pauses, so nothing will consume its
        // extraInfo tracking — clear it here
        this.networkExtraInfo.clear(event.networkId, sessionId)
      }

      if (!requestContinued) {
        // A requested network error (cy.intercept forceNetworkError) must
        // reach the page as one — MITM resets the connection; here the pause
        // is failed. Everything else releases untouched as before.
        if (isForcedNetworkError(err)) {
          await this.safeSend('Fetch.failRequest', {
            requestId: event.requestId,
            errorReason: 'Failed',
          }, sessionId)
        } else {
          await this.safeSend('Fetch.continueRequest', {
            requestId: event.requestId,
          }, sessionId)
        }
      } else if (isForcedNetworkError(err)) {
        // A network error requested from a response handler
        // (res.send({ forceNetworkError: true })) must reach the page as one
        // too. The request stage already continued, so the pause in hand is the
        // response — fail it rather than releasing the origin's response.
        const failRequestId = response?.requestId ?? responseRequestId ?? event.requestId

        this.takenBodies.delete(failRequestId)

        await this.safeSend('Fetch.failRequest', {
          requestId: failRequestId,
          errorReason: 'Failed',
        }, response?.sessionId ?? responseSessionId ?? sessionId)
      } else {
        const continueRequestId = response?.requestId ?? responseRequestId

        if (continueRequestId) {
          await this.releaseResponseUnchanged(continueRequestId, response?.sessionId ?? responseSessionId ?? sessionId)
        }
      }

      debug('CDP Fetch transport error: %s', (err instanceof Error && err.stack) || errorMessage(err))
    }
  }

  private resolveResponse = async (event: Protocol.Fetch.RequestPausedEvent, sessionId?: string): Promise<void> => {
    if (!event.responseErrorReason && typeof event.responseStatusCode !== 'number') {
      return
    }

    if (this.originRedirectedRequests.delete(event.requestId)) {
      debug('releasing redirected response pause for %s', event.request.url)

      // Nothing consumes extraInfo tracking for a redirected flow.
      if (event.networkId) {
        this.networkExtraInfo.clear(event.networkId, sessionId)
      }

      if (event.responseErrorReason) {
        await this.safeSend('Fetch.failRequest', {
          requestId: event.requestId,
          errorReason: event.responseErrorReason,
        }, sessionId)
      } else {
        await this.safeSend('Fetch.continueResponse', {
          requestId: event.requestId,
        }, sessionId)
      }

      return
    }

    // Same Fetch.requestId as the request-stage pause for this hop.
    const fetchRequestId = event.requestId
    const networkRequestId = event.networkId ?? event.requestId
    const deferred = this.inFlightRequests.get(fetchRequestId)

    if (!deferred) {
      // No flow ever consumes extraInfo tracking for an unmatched pause —
      // drop it here or it lingers until the next reset/stop.
      if (event.networkId) {
        this.networkExtraInfo.clear(event.networkId, sessionId)
      }

      if (event.responseErrorReason) {
        debug('failing unmatched response error pause: %s', event.request.url)
        await this.safeSend('Fetch.failRequest', {
          requestId: event.requestId,
          errorReason: event.responseErrorReason,
        }, sessionId)
      } else {
        debug('continuing unmatched response pause: %O', event)
        await this.safeSend('Fetch.continueResponse', {
          requestId: event.requestId,
        }, sessionId)
      }

      return
    }

    if (event.responseErrorReason) {
      debug('response error pause for matched request %s: %s', event.request.url, event.responseErrorReason)
      deferred.reject(toNetworkError(event.request.url, event.responseErrorReason))

      await this.safeSend('Fetch.failRequest', {
        requestId: event.requestId,
        errorReason: event.responseErrorReason,
      }, sessionId)

      return
    }

    if (typeof event.responseStatusCode !== 'number') {
      debug('response pause missing status code for matched request %s', event.request.url)
      deferred.reject(new Error(`CDP Fetch response did not include a status code for ${event.request.url}`))

      await this.safeSend('Fetch.continueResponse', {
        requestId: event.requestId,
      }, sessionId)

      return
    }

    debug('response pause for %s: status %s, header names %o', event.request.url, event.responseStatusCode, event.responseHeaders?.map(({ name }) => name))

    const { responseHeaders, cookiesBeforeIntercept } = await this.resolveCookieHeaders(event, sessionId)

    deferred.headersReady.resolve()

    // no predicate composed → materialize everything
    const bodySkipped = this.options.shouldStreamBody?.(event, { hasMatchingRoute: deferred.hadMatchingRoutes ?? false, isSyncRequest: deferred.isSyncRequest ?? false }) ?? false
    const redirectPause = isRedirectPause(event)
    let originalBody: Buffer
    let bodyTaken = false
    let captureStream: Readable | undefined

    if (bodySkipped) {
      debug('skipping eager body fetch for stream-shaped response %s (resourceType=%s)', event.request.url, event.resourceType)

      // Arming precedes releasing the pause: nothing flows over
      // Network.dataReceived until Fetch.continueResponse, so the pump must
      // already be listening before that happens or its opening bytes are lost.
      // Redirect pauses never arm: their hop emits no loadingFinished, so an
      // armed entry would sit unread until the transport resets.
      if (event.networkId && !redirectPause && this.options.shouldCaptureBody?.()) {
        captureStream = await this.bodyCapture.arm(event.networkId, sessionId, { capped: !isProvablyFinite(event) })

        // The flow may have been rejected while arming awaited CDP, by
        // reset()/stop() or by a browser cancel. Those leave different traces:
        // reset clears both maps, while onLoadingFailed only drops the network
        // key — so a cancel is invisible to the fetch-id check alone. Either
        // way the freshly armed capture entry has no owner: release it, or the
        // pump keeps pushing browser bytes into a stream nobody will read.
        const ownerLost = this.inFlightRequests.get(fetchRequestId) !== deferred ||
          (deferred.networkKey !== undefined && this.inFlightByNetworkId.get(deferred.networkKey) !== deferred)

        if (ownerLost) {
          this.bodyCapture.release(event.networkId, sessionId)
          debug('releasing response pause rejected while arming body capture: %s', event.request.url)
          await this.safeSend('Fetch.continueResponse', {
            requestId: event.requestId,
          }, sessionId)

          return
        }
      }

      // Stand in an empty body: its digest matches the empty body the
      // middleware materializes, so an untouched response takes
      // continueResponse and the browser reads the origin stream directly.
      // Middleware that sets a body still diffs against this digest and
      // fulfills.
      originalBody = Buffer.alloc(0)
    } else {
      try {
        ({ body: originalBody, taken: bodyTaken } = await this.fetchResponseBody(event, redirectPause, sessionId))
      } catch (err) {
        deferred.reject(new Error(`CDP Fetch response body unavailable for ${event.request.url}: ${errorMessage(err)}`))

        if (isTakenBodyReadError(err)) {
          await this.safeSend('Fetch.failRequest', {
            requestId: event.requestId,
            errorReason: 'Failed',
          }, sessionId)
        } else {
          await this.safeSend('Fetch.continueResponse', {
            requestId: event.requestId,
          }, sessionId)
        }

        return
      }

      if (bodyTaken) {
        this.takenBodies.set(event.requestId, { body: originalBody, event, sessionId })
      }
    }

    // reset() or a browser cancel may have rejected this flow while the awaits
    // above were pending. The resolve below would be a no-op and nothing else
    // owns this pause — release it, or the browser stays paused (reset keeps
    // Fetch enabled) and a taken body stays in takenBodies. A cancel only drops
    // the network key, and the fetch-id entry lingers until the proxy's error
    // stage finishes. `.has` rather than `!== deferred`, because redirect hops
    // share a network id and a newer hop's entry replaces an older hop's.
    if (this.inFlightRequests.get(fetchRequestId) !== deferred ||
      (deferred.networkKey !== undefined && !this.inFlightByNetworkId.has(deferred.networkKey))) {
      debug('releasing response pause rejected while awaiting CDP: %s', event.request.url)
      await this.releaseResponseUnchanged(event.requestId, sessionId)

      return
    }

    debug('resolved response pause for %s: status %s, set-cookie count %d',
      event.request.url,
      event.responseStatusCode,
      responseHeaders?.filter(({ name }) => name.toLowerCase() === 'set-cookie').length ?? 0)

    deferred.resolve({
      ...event.request,
      id: `${this.requestIdPrefix}${networkRequestId}`,
      requestId: event.requestId,
      responseCode: event.responseStatusCode,
      responseStatusText: event.responseStatusText ?? '',
      responseHeaders,
      bodyStream: Readable.from(originalBody.length ? [originalBody] : []),
      originalBodyDigest: digestBody(originalBody),
      ...(cookiesBeforeIntercept ? { cookiesBeforeIntercept } : {}),
      sessionId,
      ...(bodySkipped ? { bodySkipped: true } : {}),
      ...(bodyTaken ? { bodyTaken: true } : {}),
      ...(redirectPause ? { redirectPause: true } : {}),
      ...(event.resourceType === 'Document' ? { documentPause: true } : {}),
      ...(captureStream ? { captureStream } : {}),
    })
  }

  private resolveCookieHeaders = async (event: Protocol.Fetch.RequestPausedEvent, sessionId?: string): Promise<{
    responseHeaders?: Protocol.Fetch.HeaderEntry[]
    cookiesBeforeIntercept?: CookiesBeforeIntercept
  }> => {
    const extraInfo = event.networkId
      ? await this.networkExtraInfo.responseExtraInfo(event.networkId, sessionId)
      : undefined

    // Without extraInfo there's no record of what Chrome stored from the origin.
    // An empty baseline would write every handler cookie past Chrome's checks,
    // blocked ones included. HTTP-cache and service-worker responses never get
    // extraInfo, so a Set-Cookie a handler adds to one is stored only if the
    // handler fulfills the response, not if it continues it.
    if (!extraInfo) {
      return { responseHeaders: event.responseHeaders }
    }

    const setCookieHeadersFromOrigin = setCookieHeaders(Object.entries(extraInfo.headers).map(([name, value]) => ({ name, value })))

    const cookiesBeforeIntercept: CookiesBeforeIntercept = {
      setCookieHeadersFromOrigin,
      setCookieHeadersBlockedByChrome: extraInfo.blockedCookies?.map(({ cookieLine }) => cookieLine) ?? [],
      ...(extraInfo.cookiePartitionKey && !extraInfo.cookiePartitionKeyOpaque
        ? { partitionKey: extraInfo.cookiePartitionKey }
        : {}),
    }

    if (!setCookieHeadersFromOrigin.length) {
      return { responseHeaders: event.responseHeaders, cookiesBeforeIntercept }
    }

    debug('merged %d set-cookie header(s) from Network extraInfo for %s', setCookieHeadersFromOrigin.length, event.request.url)

    return {
      responseHeaders: [
        ...(event.responseHeaders ?? []).filter(({ name }) => name.toLowerCase() !== 'set-cookie'),
        ...setCookieHeadersFromOrigin.map((value) => ({ name: 'set-cookie', value })),
      ],
      cookiesBeforeIntercept,
    }
  }

  /**
   * Syncs Chrome's cookie store to the response's final Set-Cookie headers
   * before the response is released, so the page and any following redirect
   * hop already see the result.
   */
  private syncSetCookies = async (
    response: CdpFetchTransportResponse,
    cookieStoreWhenContinued?: Promise<Protocol.Network.Cookie[] | undefined>,
  ): Promise<void> => {
    // Skip the sync in two cases:
    // - No cookiesBeforeIntercept: there's no safe baseline to compare against
    //   (see resolveCookieHeaders).
    // - No responseHeaders: the codec leaves them unset when no response
    //   middleware (a cy.intercept handler or Cypress's own) changed a header.
    //   What Chrome stored from the origin's cookies is already correct.
    if (!response.cookiesBeforeIntercept || !response.responseHeaders) {
      return
    }

    // The URL Chrome actually fetched (after any request-handler rewrite), taken
    // from the response pause and passed through the middleware unchanged. Chrome
    // stored the cookies against it.
    const { url } = response
    // Awaited here, so a read that never answers only holds up responses that
    // sync. No read means no route matched, so there is nothing to restore. A
    // failed read skips the sync, since removing the origin's cookie without
    // the one it overwrote would delete a cookie the page still has.
    const cookiesWhenRequestSent = cookieStoreWhenContinued ? await cookieStoreWhenContinued : []

    if (!cookiesWhenRequestSent) {
      debug('set-cookie sync for %s skipped, could not read Chrome\'s cookie store when the request was continued', url)

      return
    }

    const commands = await planSetCookieSync({
      url,
      cookiesWhenRequestSent,
      cookiesBeforeIntercept: response.cookiesBeforeIntercept,
      setCookieHeadersAfterIntercept: setCookieHeaders(response.responseHeaders),
      includeWrites: !response.fulfilled,
      getChromeCookieStore: async () => {
        try {
          const { cookies } = await this.client.send('Network.getAllCookies', undefined, response.sessionId)

          return cookies
        } catch (err) {
          // an empty store makes the planner skip every write and removal it would
          // need the store to verify
          debug('set-cookie sync for %s skipped, could not read Chrome\'s cookie store (only cookies the origin expired are restored): %s', url, errorMessage(err))

          return []
        }
      },
    })

    for (const { method, params } of commands) {
      debug('syncing set-cookie for %s with %s: %o', url, method, { name: params.name, domain: params.domain, path: params.path, partitioned: !!params.partitionKey })

      await this.safeSend(method, params, response.sessionId)
    }
  }

  // Not async: the read must be sent before this returns, so it reaches Chrome
  // ahead of the caller's continueRequest.
  private readCookieStore (sessionId?: string): Promise<Protocol.Network.Cookie[] | undefined> {
    return this.client.send('Network.getAllCookies', undefined, sessionId).then(({ cookies }) => cookies, (err) => {
      debug('could not read Chrome\'s cookie store when continuing the request: %s', errorMessage(err))

      return undefined
    })
  }

  private fetchResponseBody = async (event: Protocol.Fetch.RequestPausedEvent, redirectPause: boolean, sessionId?: string): Promise<{ body: Buffer, taken: boolean }> => {
    if (redirectPause) {
      return { body: Buffer.alloc(0), taken: false }
    }

    return readResponseBody(this.client, event, { inChunks: this.options.readBodyInChunks?.(event) ?? false, sessionId })
  }

  /**
   * Releases a response pause without the middleware's changes: continued, or,
   * when its body was taken, fulfilled with the origin's body and headers.
   */
  private releaseResponseUnchanged = async (requestId: string, sessionId?: string): Promise<void> => {
    const taken = this.takenBodies.get(requestId)

    if (!taken) {
      await this.safeSend('Fetch.continueResponse', { requestId }, sessionId)

      return
    }

    this.takenBodies.delete(requestId)

    await this.safeSend('Fetch.fulfillRequest', {
      requestId,
      responseCode: taken.event.responseStatusCode ?? 200,
      responsePhrase: STATUS_CODES[taken.event.responseStatusCode ?? 200] ?? 'unknown',
      ...(taken.event.responseHeaders ? { responseHeaders: toUnchangedFulfilledHeaders(taken.event.responseHeaders) } : {}),
      body: taken.body.toString('base64'),
    }, taken.sessionId ?? sessionId)
  }

  private toContinueRequestHeaders (headers: Protocol.Network.Headers): Protocol.Fetch.HeaderEntry[] {
    return Object.entries(headers).map(([name, value]) => {
      return {
        name,
        value,
      }
    })
  }

  private headersChanged (left: Protocol.Network.Headers, right: Protocol.Network.Headers): boolean {
    // Compare case-insensitively — the synthetic Express path lowercases keys
    // like Node IncomingMessage, while CDP pause events keep browser casing.
    const normalize = (headers: Protocol.Network.Headers) => {
      return Object.fromEntries(
        Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
      )
    }

    const leftNorm = normalize(left)
    const rightNorm = normalize(right)
    const leftKeys = Object.keys(leftNorm)
    const rightKeys = Object.keys(rightNorm)

    if (leftKeys.length !== rightKeys.length) {
      return true
    }

    return leftKeys.some((key) => leftNorm[key] !== rightNorm[key])
  }

  private safeSend = async (...args: Parameters<CdpFetchClient['send']>): Promise<void> => {
    try {
      await this.client.send(...args)
    } catch (err) {
      debug('CDP Fetch send failed: %s', errorMessage(err))
    }
  }

  /**
   * Builds continueRequest headers when outbound headers differ from the pause,
   * excluding internal Cypress markers (see partitionInternalMarkers).
   */
  private continueRequestHeaders = async (
    event: Protocol.Fetch.RequestPausedEvent,
    outbound: CdpFetchTransportRequest,
  ): Promise<Protocol.Fetch.HeaderEntry[] | undefined> => {
    const original = partitionInternalMarkers(event.request.headers)
    const withoutMarkers = partitionInternalMarkers(outbound.headers ?? {})

    // No meaningful header mutations and nothing to strip — omit headers from
    // continueRequest so CDP keeps the browser's original set.
    if (!this.headersChanged(withoutMarkers.kept, original.kept) && !original.hadMarker && !withoutMarkers.hadMarker) {
      return
    }

    const headers = this.toContinueRequestHeaders(withoutMarkers.kept)

    // Chrome adds its stored cookies back when Cookie is missing from the list,
    // so an empty value is the only way to send the request without them. The
    // first check is that Chrome was going to send cookies, and the second is
    // that a request handler deleted them. A request that had no cookies leaves
    // Chrome none to add back, so it gets no empty header.
    if (hasCookieHeader(original.kept) && !hasCookieHeader(withoutMarkers.kept)) {
      headers.push({ name: 'Cookie', value: '' })
    }

    return headers
  }

  // Must NOT clear extraInfo tracking on success — the next response under a
  // reused network id may already be tracked, and CDPNetworkExtraInfo manages
  // its own lifecycle. Errored and unmatched flows clear at their own sites.
  private cleanup (fetchRequestId: string, deferred?: ResponsePauseDeferred): void {
    if (deferred && this.inFlightRequests.get(fetchRequestId) !== deferred) {
      return
    }

    this.inFlightRequests.delete(fetchRequestId)

    if (deferred?.networkKey && this.inFlightByNetworkId.get(deferred.networkKey) === deferred) {
      this.inFlightByNetworkId.delete(deferred.networkKey)
    }
  }

  private rejectAll (err: Error): void {
    if (!this.inFlightRequests.size) {
      return
    }

    debug('rejecting %d in-flight request(s): %s', this.inFlightRequests.size, err.message)

    for (const [fetchRequestId, deferred] of this.inFlightRequests) {
      deferred.reject(err)
      this.cleanup(fetchRequestId, deferred)
    }
  }
}
