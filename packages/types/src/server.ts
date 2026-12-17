import type { FoundBrowser } from './browser'
import type { ReceivedCypressOptions } from './config'
import type { PlatformName } from './platform'
import type { RunModeVideoApi } from './video'
import type { ProtocolManagerShape } from './protocol'
import type Protocol from 'devtools-protocol'
import type { SupportedKey } from './automation'
import type { RemoteAutScriptConfig } from './injection'

export type CdpClientShape = {
  send: (...args: any[]) => Promise<any>
  on: (...args: any[]) => void
  off: (...args: any[]) => void
}

// Releases a CdpFetchTransport attached to an extra-target (popup / `_blank`)
// CDP session. Returned by OnExtraTargetCriClientReady.
export type ExtraTargetDetach = () => Promise<void>

export type OnExtraTargetCriClientReady = (client: CdpClientShape) => Promise<ExtraTargetDetach | undefined>

/**
 * Interface for compiler error location information
 * Used across error handling systems to provide file, line, and column details
 */
export interface CompilerErrorLocation {
  filePath: string
  line: number
  column: number
}

/**
 * Interface for wrapping child processes with EventEmitter functionality
 * Used by wrapIpc() to create a communication layer between parent and child processes
 * Provides send/receive capabilities while maintaining EventEmitter event handling
 */
export interface ProcessIpcWrapper {
  send: (event: string, ...args: any[]) => void
  on: (event: string, listener: (...args: any[]) => void) => any
  removeListener: (event: string, listener: (...args: any[]) => void) => any
}

/**
 * Interface for errors that can occur during file transformation/compilation
 * Covers TransformError (tsx) and esbuild errors with location information
 */
export interface TransformError extends Error {
  name: string
  message: string
  errors?: Array<{
    location?: {
      file: string
      line: number
      column: number
    }
  }>
}

/**
 * Interface for errors that can occur during file preprocessing
 * These are typically compilation errors, file system errors, or plugin execution errors
 * Used across preprocessor packages and error handling systems
 */
export interface PreprocessorError extends Error {
  stack?: string
  annotated?: string
  message: string
  filePath?: string
  originalStack?: string
}

/**
 * Interface for IPC handlers that can send and receive messages
 * Used by plugin handlers to communicate with the main process
 */
export interface PluginIpcHandler {
  send: (event: string, ...args: any[]) => boolean
  on: (event: string, listener: (...args: any[]) => void) => this
}

export type OpenProjectLaunchOpts = {
  projectRoot: string
  shouldLaunchNewTab: boolean
  automationMiddleware: AutomationMiddleware
  videoApi?: RunModeVideoApi
  onWarning: (err: Error) => void
  onError: (err: Error) => void
  protocolManager?: ProtocolManagerShape
}

export type BrowserLaunchOpts = {
  browsers: FoundBrowser[]
  browser: FoundBrowser & { isHeadless: boolean }
  url: string | undefined
  proxyServer?: string
  proxyBypassList?: string
  isTextTerminal: boolean
  onBrowserClose?: (...args: unknown[]) => void
  onBrowserOpen?: (...args: unknown[]) => void
  relaunchBrowser?: () => Promise<any>
  protocolManager?: ProtocolManagerShape
  onPageCriClientReady?: (client: CdpClientShape, isAUTFrame?: (frameId: string) => Promise<boolean>, onAUTFrameNavigated?: (listener: (url: string) => void) => () => void) => Promise<void>
  /**
   * When the MITM proxy is disabled, called for each extra-target (popup /
   * `_blank`) CDP session so the CDP Fetch runtime can attach shared request
   * middleware. Returns an optional detach callback invoked when the target
   * is destroyed. Absent when the MITM proxy is enabled (header-only continue).
   */
  onExtraTargetCriClientReady?: OnExtraTargetCriClientReady
  // Only set when the MITM proxy is disabled: `hosts` is translated into
  // browser-level resolver rules instead of the Node-side DNS remap.
  hosts?: { [host: string]: string } | null
  /**
   * Whether this launch intercepts browser traffic in the browser itself (CDP
   * Fetch) instead of the HTTP/1 MITM proxy. `forceHttp1` and the browser both
   * decide it, so it is resolved once per launch (openProject.launch) and every
   * consumer reads this rather than re-deriving it.
   */
  useBrowserNetworkInterception: boolean
  /**
   * Base64 SHA-256 SPKI fingerprints of the user's `trustedCertificates`, resolved once
   * per launch. On the browser (CDP) network path these are passed via
   * `--ignore-certificate-errors-spki-list` alongside the blanket ignore flag, so a
   * declared cert's origin is genuinely trusted (and therefore cacheable) rather than
   * merely tolerated.
   */
  trustedCertificateFingerprints?: string[]
  /**
   * `--host-resolver-rules` entries steering `clientCertificates` origins at the local mTLS
   * bridge, which performs the handshake the browser cannot. Absent when no client
   * certificate is configured.
   */
  mtlsHostResolverRules?: string
  /**
   * Whether to drop the persisted service worker and cache storage of the runner's
   * origin and of every http(s) origin holding a service worker registration,
   * ahead of each runner-document navigation on the browser network path — both
   * at launch and when moving to the next spec. Resolved at launch from
   * project-level `testIsolation`, because this runs before any spec code and so
   * no suite-level override can be known yet.
   */
  shouldClearPersistedServiceWorkers?: boolean
  // From the project config, since a per-test override can't change how the browser was launched
  experimentalDriver?: boolean
  // set with experimentalDriver: configures the script added to the main world of every frame
  remoteAutScript?: RemoteAutScriptConfig
  /**
   * Source evaluated in each service worker while it is paused for the debugger,
   * ahead of its own script, on the browser network path. It replaces rewriting
   * the script body there, so the stored script matches what the origin serves
   * and Chrome's update checks do not see a changed script.
   */
  serviceWorkerInstrumentation?: string
} & Partial<OpenProjectLaunchOpts> // TODO: remove the `Partial` here by making it impossible for openProject.launch to be called w/o OpenProjectLaunchOpts
& Pick<ReceivedCypressOptions, 'userAgent' | 'proxyUrl' | 'socketIoRoute' | 'chromeWebSecurity' | 'downloadsFolder' | 'experimentalModifyObstructiveThirdPartyCode' | 'experimentalWebKitSupport'>

export type BrowserNewTabOpts = { onInitializeNewBrowserTab: () => void } & BrowserLaunchOpts

export interface LaunchArgs {
  _: [string] // Cypress App binary location
  config: Record<string, unknown>
  cwd: string
  emitWhenReady?: boolean
  browser?: string
  configFile?: string
  // Global mode is triggered by CLI via `--global` or when there is no `projectRoot` (essentially when the Cypress Config file can't be found)
  global: boolean
  project: string // projectRoot
  /**
   * in run mode, the path of the project run
   * path is relative if specified with --project,
   * absolute if implied by current working directory
   */
  runProject?: string
  projectRoot: string // same as above
  testingType: Cypress.TestingType
  invokedFromCli: boolean
  onError?: (error: Error) => void
  os: PlatformName
  exit?: boolean
  runnerUi?: boolean

  onFocusTests?: () => any
}

type NullableMiddlewareHook = ((message: unknown, data: unknown) => void) | null
interface CommandSignature<P = any, R = any> {
  dataType: P
  returnType: R
}
export interface KeyPressParams {
  key: SupportedKey
}

export interface BeforeUnloadDialogAcceptedParams {
  message: string
  url: string
}

export interface RemoteAgentFrameOwner {
  steps: unknown
  selector: string
}

export interface RemoteAgentRequest {
  method: string
  context: unknown
  args: unknown
  // iframes to enter, outermost first, before calling `method`
  frames?: RemoteAgentFrameOwner[]
  // a tab the app opened to run in, instead of the AUT
  tab?: { url?: string | { source: string, flags: string } }
  // calls a function in the page's main world with what the agent's `pageTargets` finds, instead of calling `method`
  page?: RemotePageCall
}

// A function run in the main world of the document the steps end in. Its first argument is
//   none: `args`
//   elements: the elements `steps` found, then `args`
//   document: the document, then `args`
//   window: the value at `path` on the window, then `args`
export interface RemotePageCall {
  source: string
  // JSON, with undefined tagged as stub arguments are; the driver rejects functions
  args: unknown
  hasArgs: boolean
  subject: { kind: 'none' | 'elements' | 'document' } | { kind: 'window', path: readonly string[] }
  // ms the command has left, after which the server stops waiting on the callback
  timeout: number
}

// a returned element can't cross to the spec, and a thrown error is passed on for the driver to report
export type RemotePageCallResult =
  | { kind: 'value', value: unknown }
  | { kind: 'elements' }
  | { kind: 'threw', error: { name?: string, message: string, stack?: string } }
  // characters of JSON past which the value isn't sent back
  | { kind: 'tooLarge', limit: number }
  // a window subject's path reached null or undefined at the last key of `path`
  | { kind: 'missingProperty', path: string[], value: 'null' | 'undefined' }
  // reading the last key of `path` threw, as a getter or a cross-origin window does
  | { kind: 'unreadableProperty', path: string[], message: string }

// cy.visit's onBeforeLoad / onLoad, serialized to run in the AUT's own window
export interface RemoteVisitCallbacks {
  token: string
  args: unknown
  onBeforeLoad?: string
  onLoad?: string
}

export interface RemoteVisitBeforeLoad extends RemoteVisitCallbacks {
  // the AUT iframe's name, which scopes the preload script to the AUT's document
  frameName: string
}

export interface RemoteVisitResult {
  beforeLoadRan: boolean
  error?: { phase: 'onBeforeLoad' | 'onLoad', name?: string, message: string, stack?: string }
}

// a window:before:load or window:load handler, serialized to run in the AUT's own window
export interface RemotePageHook {
  source: string
  args?: unknown
}

export interface RemotePageHookError {
  hook: 'window:before:load' | 'window:load'
  name?: string
  message: string
  stack?: string
}

export interface RemotePageLoadResult {
  errors: RemotePageHookError[]
  // the document unloaded while a handler awaited, so the next page's load runs them again
  navigatedAway?: boolean
}

export interface RemoteUncaughtException {
  handlerType: 'error' | 'unhandledrejection'
  error: { name?: string, message: string, stack?: string }
}

// One document's DOM for command log time-travel under the experimental driver. `html` is its
// markup with open shadow roots; `elements` holds what markup doesn't, by a number that `locate` or
// REMOTE_SNAPSHOT_ID_ATTR places.
export interface RemoteSnapshotDocument {
  html: string
  baseUri: string
  scroll: { x: number, y: number }
  elements: Record<number, RemoteSnapshotElementState>
  // the adopted stylesheets of the document (`host` -1) and of each open shadow root, by its host's position
  adoptedSheets: { host: number, css: string[] }[]
  frames: Record<number, RemoteSnapshotFrame>
  // Names `html` while a snapshot travels and is stored: the agent sends it only for markup the server
  // doesn't hold yet, and the runner fetches it by the id the server stores here.
  markup?: string
  // what changed since `html` was taken, applied to its parse in order
  changes?: RemoteSnapshotChange[]
  // where each element `elements`, `frames` and `adoptedSheets` number is, after `changes`, in place of
  // REMOTE_SNAPSHOT_ID_ATTR
  locate?: RemoteSnapshotPath[]
}

// An element's index among its parent's element children at each level from the document, with
// 'shadow' where the path steps from a host into its shadow root
export type RemoteSnapshotPath = (number | 'shadow')[]

// An element's attributes or children as they are now, or a shadow root's children when `path` ends
// in 'shadow'
export interface RemoteSnapshotChange {
  path: RemoteSnapshotPath
  attributes?: [string, string][]
  html?: string
}

export interface RemoteSnapshotElementState {
  value?: string
  checked?: boolean
  selected?: boolean
  // a <style>'s rules, or a <link rel=stylesheet>'s when the page can read them
  css?: string
  // a canvas's place in its capture's encodings, which the server collects and replaces with `canvasImage`
  canvasEncoding?: number
  canvasImage?: string
  scroll?: [number, number]
  highlight?: true
}

export type RemoteSnapshotFrame =
  | { kind: 'document', document: RemoteSnapshotDocument }
  // a cross-origin frame, which the server captures through the frame hop by its index among the frames this capture found
  | { kind: 'remote', index: number }
  | { kind: 'missing', reason: string }

export interface RemoteSnapshotRequest {
  context: unknown
  // where the subject's elements are, to mark them for highlighting
  highlight?: { frames: RemoteAgentFrameOwner[], steps: unknown[] }
}

export interface RemoteSnapshotResult {
  id: string
}

// what a cy.stub or cy.spy on the AUT's window does when the app calls it; `args` limits it to matching calls
export type RemoteStubBehavior = { args?: unknown[] } & (
  | { kind: 'returns' | 'resolves', value: unknown }
  | { kind: 'throws' | 'rejects', error: { name?: string, message: string } }
  // a function's source, run in the AUT
  | { kind: 'callsFake', source: string }
  | { kind: 'callThrough' }
)

export interface RemoteStubSpec {
  id: string
  type: 'spy' | 'stub'
  // property path from the AUT's window, such as ['console', 'log']
  path: string[]
  behaviors: RemoteStubBehavior[]
  // assigned to the window, as in `win.sendEvent = cy.stub()`, so it defines the method rather than replacing one
  assigned?: boolean
}

export interface RemoteStubFakeError {
  name: string
  message: string
  stack?: string
}

// A call to a remote stub or spy, or the ReferenceError a fake's promise later rejected with, which has no args
export type RemoteStubCall =
  | {
    id: string
    args: unknown[]
    returned?: unknown
    // a ReferenceError a callsFake threw, which means it read a name the AUT doesn't have, such as a test variable
    fakeError?: RemoteStubFakeError
  }
  | { id: string, fakeError: RemoteStubFakeError }

// what the AUT's current document lacks for a stub: an object on its path, or the method itself
export interface RemoteStubMissing {
  missing: 'owner' | 'method'
  // from the window, such as `app.api` or `analytics.track`
  path: string
}

export interface RemoteDialog {
  type: 'alert' | 'confirm' | 'prompt' | 'beforeunload'
  message: string
  accepted: boolean
}

// a navigation of the AUT frame: a document load starting or ending, or a URL change within the document
export type RemoteNavigation =
  | { event: 'started' }
  | { event: 'stopped' }
  | { event: 'withinDocument', source: 'hashchange' | 'history' }

// a call into the experimental driver's AUT script: a cookie command for its document.cookie jar, or pausing its timers
export type RemoteAutCall =
  | { method: 'cookies', args: ['set:cookie', unknown] | ['clear:cookie', string, { domain?: string, path?: string } | null | undefined] | ['clear:cookies'] }
  | { method: 'timers', args: ['pause', boolean] | ['reset'] }

export interface RemoteClockDetails {
  now: number
  methods: string[]
}

export interface AutomationCommands {
  'take:screenshot': CommandSignature
  'get:cookies': CommandSignature
  'get:cookie': CommandSignature
  'set:cookie': CommandSignature
  'set:cookies': CommandSignature
  'add:cookies': CommandSignature
  'clear:cookies': CommandSignature
  'clear:cookie': CommandSignature
  'change:cookie': CommandSignature
  'create:download': CommandSignature
  'canceled:download': CommandSignature
  'complete:download': CommandSignature
  'get:heap:size:limit': CommandSignature
  'collect:garbage': CommandSignature
  'reset:browser:tabs:for:next:spec': CommandSignature
  'reset:browser:state': CommandSignature
  'focus:browser:window': CommandSignature
  'is:automation:client:connected': CommandSignature
  'remote:debugger:protocol': CommandSignature
  'response:received': CommandSignature
  'key:press': CommandSignature<KeyPressParams, void>
  'perform:user:gesture': CommandSignature<Record<string, never>, void>
  'activate:aut:frame': CommandSignature<Record<string, never>, void>
  'beforeunload:dialog:accepted': CommandSignature<BeforeUnloadDialogAcceptedParams, BeforeUnloadDialogAcceptedParams>
  'get:aut:url': CommandSignature<void, string>
  'reload:aut:frame': CommandSignature<{ forceReload: boolean }, void>
  'navigate:aut:history': CommandSignature<{ historyNumber: number }, void>
  'get:aut:title': CommandSignature<void, string>
  'remote:agent': CommandSignature<RemoteAgentRequest, unknown>
  'remote:snapshot': CommandSignature<RemoteSnapshotRequest, RemoteSnapshotResult>
  'remote:snapshot:settle': CommandSignature<RemoteSnapshotResult, void>
  'remote:snapshots:clear': CommandSignature<Record<string, never>, void>
  'remote:snapshots:delete': CommandSignature<{ ids: string[] }, void>
  'remote:visit:before:load': CommandSignature<RemoteVisitBeforeLoad, void>
  'remote:visit:on:load': CommandSignature<RemoteVisitCallbacks, RemoteVisitResult>
  'remote:uncaught:exception': CommandSignature<RemoteUncaughtException, void>
  'remote:window:before:load': CommandSignature<{ url: string }, void>
  'remote:page:hook:errors': CommandSignature<{ errors: RemotePageHookError[] }, void>
  'remote:page:hooks:before:load': CommandSignature<{ hooks: RemotePageHook[] }, void>
  'remote:page:hooks:on:load': CommandSignature<{ hooks: RemotePageHook[] }, RemotePageLoadResult>
  'remote:stub:add': CommandSignature<RemoteStubSpec, RemoteStubMissing | undefined>
  'remote:stub:update': CommandSignature<Pick<RemoteStubSpec, 'id' | 'behaviors'>, RemoteStubMissing | undefined>
  'remote:stubs:reset': CommandSignature<void, void>
  'remote:stub:call': CommandSignature<RemoteStubCall, void>
  'remote:dialog': CommandSignature<RemoteDialog, void>
  'remote:navigation': CommandSignature<RemoteNavigation, void>
  'remote:errors:flush': CommandSignature<Record<string, never>, void>
  'remote:aut:call': CommandSignature<RemoteAutCall, void>
  'remote:clock:install': CommandSignature<{ now?: number, methods?: string[] }, RemoteClockDetails>
  'remote:clock:tick': CommandSignature<{ ms: number }, RemoteClockDetails>
  'remote:clock:set:system:time': CommandSignature<{ now: number }, RemoteClockDetails>
  'remote:clock:restore': CommandSignature<Record<string, never>, void>
}

export type OnRequestEvent = <T extends keyof AutomationCommands>(message: T, data: AutomationCommands[T]['dataType']) => Promise<AutomationCommands[T]['returnType']>

export type OnServiceWorkerRegistrationUpdated = (data: Protocol.ServiceWorker.WorkerRegistrationUpdatedEvent) => void

export type OnServiceWorkerVersionUpdated = (data: Protocol.ServiceWorker.WorkerVersionUpdatedEvent) => void

export type OnServiceWorkerClientSideRegistrationUpdated = (data: { scriptURL: string, initiatorOrigin: string }) => void

export interface AutomationMiddleware {
  onPush?: NullableMiddlewareHook
  onBeforeRequest?: OnRequestEvent | null
  onRequest?: OnRequestEvent | null
  onResponse?: NullableMiddlewareHook
  onAfterResponse?: ((eventName: string, data: any, resp: any) => void) | null
}

type WebSocketOptionsCallback = (...args: any[]) => any

export interface OpenProjectLaunchOptions {
  args?: LaunchArgs
  /**
   * Whether to skip the plugin initialization, useful when
   * we're using Cypress to test Cypress
   */
  skipPluginInitializeForTesting?: boolean

  configFile?: string

  // spec pattern to use when launching from CLI
  spec?: string

  // Callback to reload the Desktop GUI when cypress.config.{js,ts,mjs,cjs,mts,cts} is changed.
  onSettingsChanged?: false | (() => void)
  browsers?: FoundBrowser[]

  // Optional callbacks used for triggering events via the web socket
  onReloadBrowser?: WebSocketOptionsCallback
  onFocusTests?: WebSocketOptionsCallback
  onSpecChanged?: WebSocketOptionsCallback
  onSavedStateChanged?: WebSocketOptionsCallback
  onChange?: WebSocketOptionsCallback
  onError?: (err: Error) => void

  // Manager used to communicate with the Cloud protocol
  protocolManager?: ProtocolManagerShape

  [key: string]: any
}

export interface AddProject {
  open?: boolean | null
  path: string
}
