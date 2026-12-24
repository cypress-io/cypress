// Shared between the driver and the agent the server injects into the AUT frame.
// Everything here crosses the automation protocol, so it must stay JSON-serializable.
import type { RemoteSnapshotDocument } from '@packages/types'

export type QueryStep =
  | { type: 'get', selector: string, includeShadowDom?: boolean }
  // a jQuery traversal such as find, eq, closest or nextAll, run like the legacy driver's
  | { type: 'traversal', method: string, args: (string | number)[], includeShadowDom?: boolean }
  | { type: 'contains', selector: string, includeShadowDom?: boolean }
  // the shadow roots of the elements before it
  | { type: 'shadow' }
  // the focused element, or nothing
  | { type: 'focused' }
  // the AUT's document, which .its() and .invoke() read directly rather than through jQuery
  | { type: 'document' }
  // cy.getByRole's matches within the elements before it, or the body
  | { type: 'role', role: string, name?: JsonMatcher, hidden?: boolean, native?: boolean, includeShadowDom?: boolean }
  // cy.getByText's matches within the elements before it, or the body
  | { type: 'text', text: JsonMatcher, exact?: boolean, includeShadowDom?: boolean }
  // cy.getByLabelText's matches within the elements before it, or the body
  | { type: 'label', text: JsonMatcher, exact?: boolean, includeShadowDom?: boolean }
  // enters the document of the iframe the steps before it found
  | { type: 'frame', selector: string }
  // starts the steps in another tab instead of the AUT
  | { type: 'tab', url?: TabUrl }
  // the elements before it whose `value` property, not attribute, is one of `values`, as cy.check(values) yields
  | { type: 'value', values: unknown[] }
  | EvaluateStep

// reruns an .its() path or an .invoke() call against the elements the steps before it find, and keeps
// the elements it returns, so an element that .its() or .invoke() yields is found again on each use
export interface EvaluateStep {
  type: 'evaluate'
  kind: 'its' | 'invoke'
  path: string
  // invoke's arguments, as values that survive JSON
  args: unknown[]
}

// A RegExp doesn't survive JSON, so its parts are sent instead
type JsonRegExp = { source: string, flags: string }

export type TabUrl = string | JsonRegExp

// cy.getByRole's name, or cy.getByText's or cy.getByLabelText's text
type JsonMatcher = string | number | JsonRegExp

// The steps that find one iframe, run in the frame that contains it
export interface FrameOwner {
  steps: readonly QueryStep[]
  selector: string
}

// Test Replay's capture code in the AUT's main world answers this event, dispatched on an element,
// with the ID it gave that element, so the agent's elements can be highlighted in a replay
export const PROTOCOL_ELEMENT_ID_REQUEST = 'cypress:protocol:element-id'

export const PROTOCOL_ELEMENT_ID_RESPONSE = 'cypress:protocol:element-id:response'

export interface AgentContext {
  browser: Cypress.Browser
  // whether Test Replay is recording, so elements carry their protocolElementId
  isProtocolEnabled: boolean
  // the running test attempt, so state the agent keeps across calls, such as modifiers
  // held by cy.type({ release: false }), starts fresh in each test as the legacy driver's does
  testAttempt?: string
  config: {
    visibilityStrategy: Cypress.Config['visibilityStrategy']
    scrollBehavior: Cypress.Config['scrollBehavior']
  }
}

export interface RemoteElementProps {
  node: string
  tagName: string
  id: string
  classes: string[]
  text: string
  html: string
  value: string | number | string[] | undefined
  attributes: Record<string, string>
  visible: boolean
  checked: boolean
  selected: boolean
  disabled: boolean
  focused: boolean
  focusable: boolean
  empty: boolean
  // why the element isn't visible, for a failed visibility assertion's message
  hiddenReason?: string
  // the ID Test Replay gave the element, while it's recording
  protocolElementId?: string
  // only what a retrying assertion asked for in RemoteReads
  styles?: ReadEntries<string>
  descendants?: ReadEntries<boolean>
  // tagged as in stub_values, so an undefined property survives JSON
  props?: ReadEntries<unknown>
  matches?: ReadEntries<boolean>
}

// What the agent read for each name or selector, as pairs rather than an object, since Playwright's
// serializer drops an object key named `__proto__`, which would leave that read missing on every retry
export type ReadEntries<T> = [string, T][]

export interface AgentError {
  name: string
  message: string
  retry?: boolean
  type?: string
  timedOut?: boolean
}

// computed styles, descendant selectors, properties and selectors to match that a snapshot can't answer
// without reading the AUT
export interface RemoteReads {
  styles: string[]
  descendants: string[]
  props: string[]
  matches: string[]
}

export interface ResolveArgs {
  steps: readonly QueryStep[]
  reads?: RemoteReads
}

// Where a query's last search looked, and why it found nothing, for its failure to explain as the legacy driver's does
export interface QuerySearch {
  // such as ` within the element: <form#login>`, or '' for the body
  scope: string
  // what a "never found" error adds after its first line, such as the roles that are present;
  // '' when the query found something, or found nothing but has nothing useful to add
  hint: string
}

export interface ResolveResult {
  elements: RemoteElementProps[]
  querySearch?: QuerySearch
}

export interface ActionOptions {
  force?: boolean
  position?: string
  x?: number
  y?: number
  scrollBehavior?: Cypress.scrollBehaviorOptions
  waitForAnimations?: boolean
  animationDistanceThreshold?: number
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  metaKey?: boolean
}

export interface TypeOptions extends ActionOptions {
  delay?: number
  release?: boolean
  parseSpecialCharSequences?: boolean
}

export interface ClickArgs extends ResolveArgs {
  index: number
  timeout: number
  options: ActionOptions
  // the mouse action to perform; a plain click when unset
  event?: 'click' | 'dblclick' | 'rightclick'
}

export interface CheckArgs extends ClickArgs {
  command: 'check' | 'uncheck'
}

export interface TypeArgs extends ClickArgs {
  chars: string
  options: TypeOptions
  // cy.clear, which only acts on text-like elements
  clear?: boolean
}

export interface ElementArgs extends ResolveArgs {
  index: number
}

export interface TriggerArgs extends ClickArgs {
  eventName: string
  eventOptions: Record<string, unknown>
  // dispatches on the window or document of the frame or tab the steps enter, without waiting for actionability
  target?: 'window' | 'document'
}

export interface FocusArgs extends ElementArgs {
  // focuses or blurs the window of the frame or tab the steps enter
  window?: boolean
}

export interface SelectArgs extends ClickArgs {
  values: (string | number)[]
}

export interface SelectFileArgs extends ClickArgs {
  action: 'select' | 'drag-drop'
  // contents cross as base64
  files: { contents: string, fileName?: string, mimeType?: string, lastModified?: number }[]
}

// cy.scrollTo / cy.scrollIntoView options the driver has already validated, passed to jquery.scrollTo
export interface ScrollOptions {
  axis: string
  duration?: number | string
  easing?: string
  offset?: object
  ensureScrollable?: boolean
}

export interface ScrollIntoViewArgs extends ElementArgs {
  scroll: ScrollOptions
}

export interface ScrollToArgs extends ResolveArgs {
  // scrolls the window instead of the elements the steps find
  window: boolean
  x: number | string
  y: number | string
  timeout: number
  scroll: ScrollOptions
}

// a RegExp crosses as its parts, like a tab's URL
export interface ClearLocalStorageArgs extends ResolveArgs {
  keys: string | { source: string, flags: string } | null
}

// what cy.screenshot does to the AUT's document around a capture
export interface ScreenshotPrepareArgs extends ResolveArgs {
  // blackouts are scoped to the subject element, or to the whole document when there's none
  element: boolean
  index: number
  blackout: string[]
  disableAnimations: boolean
}

export interface ScreenshotCleanupArgs extends ResolveArgs {
  disableAnimations: boolean
}

export interface ScreenshotScrollArgs extends ResolveArgs {
  y: number
}

// the parts of an element's positioning cy.screenshot reads, relative to the AUT's viewport and window
export interface ScreenshotElementPosition {
  width: number
  height: number
  fromElViewport: { top: number, left: number, bottom: number }
  fromElWindow: { top: number }
}

// the URL a hash-only cy.visit goes to, whose hashchange it waits for
export interface HashChangeArgs extends ResolveArgs {
  url: string
}

// .its() / .invoke() run against the jQuery object a remote subject's steps find
export interface EvaluateArgs extends ResolveArgs, Omit<EvaluateStep, 'type'> {
  // evaluate the path on each element of an array subject
  multiple: boolean
}

export interface EvaluatedPath {
  // JSON, with undefined and functions tagged as in stub_values. Elements are tagged too: the subject's
  // own as `subject`, and any others the path or call returns as `elements`, which the driver re-finds
  // with an EvaluateStep.
  value: unknown
  // whether the path exists, which the legacy errors tell apart from a null value
  has: boolean
  // for invoke, the friendly type of a path that isn't a function
  notFunction?: string
  // for a path that doesn't exist, the name it breaks at when what lacks that name is an element
  missingOnElement?: string
  // whether a leading `0` on a single element that has no `0` of its own was passed over to reach that name
  passedOverIndex?: boolean
}

export interface EvaluateResult {
  isArray: boolean
  // one per element with `multiple`, which leaves it empty for a subject that isn't an array; otherwise one for the subject
  results: EvaluatedPath[]
}

export interface ActionResult {
  coords: { top: number, left: number, topCenter: number, leftCenter: number, x: number, y: number }
}

// `steps` finds the subject in this frame; `mark` names a subject the server marked in it beforehand
export interface SnapshotArgs {
  // names the capture, for its frame hops and canvases
  capture: string
  steps?: QueryStep[]
  mark?: string
}

// for the calls that read back what a capture kept: its serialized document and its canvases
export interface SnapshotCanvasesArgs {
  steps?: never
  capture: string
}

export interface SnapshotSerializeArgs extends SnapshotCanvasesArgs {
  // the markup the server already holds, which the agent sends by name only
  known?: string[]
}

export interface SnapshotMarkArgs {
  steps: QueryStep[]
  mark: string
}

export type AgentMethods = {
  resolve: (args: ResolveArgs) => ResolveResult
  // copies the page; the server reads the copy with snapshotSerialize after the test moves on
  snapshot: (args: SnapshotArgs) => { remoteFrames: number }
  snapshotSerialize: (args: SnapshotSerializeArgs) => RemoteSnapshotDocument
  snapshotMark: (args: SnapshotMarkArgs) => null
  snapshotCanvases: (args: SnapshotCanvasesArgs) => (string | undefined)[]
  click: (args: ClickArgs) => ActionResult
  // null when the element is already in that state
  check: (args: CheckArgs) => ActionResult | null
  type: (args: TypeArgs) => ActionResult
  clearLocalStorage: (args: ClearLocalStorageArgs) => null
  focus: (args: FocusArgs) => null
  blur: (args: FocusArgs) => null
  submit: (args: ElementArgs) => null
  trigger: (args: TriggerArgs) => ActionResult | null
  select: (args: SelectArgs) => ActionResult
  selectFile: (args: SelectFileArgs) => ActionResult
  scrollIntoView: (args: ScrollIntoViewArgs) => null
  scrollTo: (args: ScrollToArgs) => null
  screenshotPrepare: (args: ScreenshotPrepareArgs) => null
  screenshotCleanup: (args: ScreenshotCleanupArgs) => null
  screenshotOverrideScroll: (args: ResolveArgs) => { documentHeight: number }
  screenshotResetScroll: (args: ResolveArgs) => null
  screenshotScrollTo: (args: ScreenshotScrollArgs) => null
  screenshotElementPosition: (args: ElementArgs) => ScreenshotElementPosition
  evaluate: (args: EvaluateArgs) => EvaluateResult
  listenForHashChange: (args: HashChangeArgs) => null
  waitForHashChange: (args: ResolveArgs) => null
}

export type AgentResponse<T> = ({ ok: true, value: T } | { ok: false, error: AgentError }) & { navigating?: boolean }

export const AGENT_GLOBAL = '__cypressAgent'

// the Symbol.for() key the cy.clock bundle keeps its controls under in the AUT's main world
export const REMOTE_CLOCK_GLOBAL = 'cypress:remote:clock'
