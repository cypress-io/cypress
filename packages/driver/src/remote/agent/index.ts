// Runs in an isolated world inside the AUT frame, injected by the server over CDP.
// It shares the AUT's DOM but not its JS globals, so it reuses the driver's own
// DOM, actionability, mouse and keyboard code against a local `Cypress` shim.
import _ from 'lodash'
import Bluebird from 'bluebird'
import { installCypressShim } from './cypress_shim'
import $ from 'jquery'
import '../../config/jquery'
import '../../config/lodash'
import $dom from '../../dom'
import $elements from '../../dom/elements'
import $selection from '../../dom/selection'
import { traverse } from '../../dom/traversal'
import { getRoleSelector } from '../../dom/accessibility'
import { describeScope, findMatches } from '../../cy/commands/querying/get_by'
import { getNotFoundHint as getLabelNotFoundHint } from '../../cy/commands/querying/get_by_label_text'
import { getNotFoundHint as getRoleNotFoundHint } from '../../cy/commands/querying/get_by_role'
import { getNotFoundHint as getTextNotFoundHint } from '../../cy/commands/querying/get_by_text'
import { LABEL_TEXT_SELECTOR, matchesLabelText } from '../../cy/commands/querying/label_match'
import { matchesRole } from '../../cy/commands/querying/role_match'
import { TEXT_SELECTOR, matchesText } from '../../cy/commands/querying/text_match'
import $LocalStorage from '../../cypress/local_storage'
import $errUtils from '../../cypress/error_utils'
import $utils from '../../cypress/utils'
import { addEventCoords, dispatch } from '../../cy/commands/actions/dispatch_event'
import { SELECT_FILE_ACTIONS, createDataTransfer } from '../../cy/commands/actions/select_file_dom'
import { findScrollableParent } from '../../cy/commands/actions/scroll_parent'
import { findAllShadowRoots } from '../../dom/elements/shadow'
import $actionability from '../../cy/actionability'
import { create as createFocused } from '../../cy/focused'
import { create as createMouse } from '../../cy/mouse'
import { Keyboard } from '../../cy/keyboard'
import { createTypeEventHandlers } from '../../cy/commands/actions/type_events'
import type { StateFunc } from '../../cypress/state'
import { delay } from '../../util/delay'
import type {
  ActionOptions,
  ActionResult,
  AgentContext,
  AgentError,
  AgentResponse,
  CheckArgs,
  ClearLocalStorageArgs,
  ClickArgs,
  ElementArgs,
  FocusArgs,
  EvaluateArgs,
  EvaluatedPath,
  EvaluateResult,
  EvaluateStep,
  HashChangeArgs,
  ScreenshotCleanupArgs,
  ScreenshotElementPosition,
  ScreenshotPrepareArgs,
  ScreenshotScrollArgs,
  ScrollIntoViewArgs,
  ScrollOptions,
  ScrollToArgs,
  SelectArgs,
  SelectFileArgs,
  TriggerArgs,
  QueryStep,
  RemoteElementProps,
  RemoteReads,
  ResolveArgs,
  ResolveResult,
  QuerySearch,
  SnapshotArgs,
  SnapshotCanvasesArgs,
  SnapshotSerializeArgs,
  SnapshotMarkArgs,
  TypeArgs,
} from '../protocol'
import { AGENT_GLOBAL, PROTOCOL_ELEMENT_ID_REQUEST, PROTOCOL_ELEMENT_ID_RESPONSE } from '../protocol'
import { REMOTE_FIELD_SET_EVENT } from '@packages/types/src/injection'
import { captureCanvases, captureForServer, isSnapshotFrameSteps, noteScrolled, serializeCapture, snapshotFrameOwner } from './snapshot'

const RETRY_INTERVAL = 16

const shim = installCypressShim()

const stateStore: Record<string, any> = {}

const state = function (key, value?) {
  if (_.isObject(key)) {
    return _.extend(stateStore, key)
  }

  if (arguments.length === 2) {
    stateStore[key] = value

    return value
  }

  return stateStore[key]
} as StateFunc

// the agent lives in the AUT frame, so the reused code's AUT window is its own
state({ window, document })

const focused = createFocused(state)
const keyboard = new Keyboard(state)

// created per call because it reads the browser from the shim when constructed
const getMouse = () => createMouse(state, keyboard, focused, shim)

// Where a query searches: a document scope becomes its <body>, as in the
// legacy driver, so nothing in <head> such as the <title> can match. A shadow
// root is a document fragment, which $dom.isDocument() also accepts, so this
// checks for a document itself.
const searchScope = ($current: JQuery<any> | null): JQuery<any> => {
  return $current ? $current.map((i, el) => (el.nodeType === Node.DOCUMENT_NODE ? el.body : el)) : $(document.body)
}

// The elements a query searches, plus every shadow root inside them when it includes shadow DOM
const withShadowRoots = (scope: Element[], includeShadowDom?: boolean) => {
  return includeShadowDom ? _.flatMap(scope, (root) => [root, ...findAllShadowRoots(root).filter($elements.isShadowRoot)]) : scope
}

type RoleStep = Extract<QueryStep, { type: 'role' }>

const roleOptions = (step: RoleStep) => {
  const name = typeof step.name === 'object' ? new RegExp(step.name.source, step.name.flags) : step.name

  return { name, hidden: step.hidden, native: step.native }
}

type TextStep = Extract<QueryStep, { type: 'text' }>

type LabelStep = Extract<QueryStep, { type: 'label' }>

const textMatcher = (step: TextStep | LabelStep) => {
  return typeof step.text === 'object' ? new RegExp(step.text.source, step.text.flags) : step.text
}

// What .its() and .invoke() act on: a single element, or an array of several, rather than a jQuery object,
// so `.invoke('getBoundingClientRect')` calls the element's method; like the legacy driver's cy.document(),
// a document subject is the document itself
const toEvaluationTarget = ($subject: JQuery<any>, isDocument: boolean) => {
  return isDocument ? document : $subject.length === 1 ? $subject[0] : $subject.toArray()
}

// the method an .invoke() path names, and the object it's called on
const getMethod = (target: any, path: string) => {
  const parts = path.split('.')
  const last = parts.pop() as string
  const parent = parts.length ? _.get(target, parts) : target

  return { parent, last, fn: parent?.[last] }
}

const ELEMENT_LIST_TAGS = ['NodeList', 'HTMLCollection', 'HTMLAllCollection']

// Read from the prototype chain, so subclasses such as `select.options` (HTMLOptionsCollection),
// `form.elements` (HTMLFormControlsCollection) and RadioNodeList count too
const isElementList = (value: unknown): value is ArrayLike<unknown> => {
  for (let proto = Object.getPrototypeOf(value); proto; proto = Object.getPrototypeOf(proto)) {
    if (ELEMENT_LIST_TAGS.includes(Reflect.get(proto, Symbol.toStringTag))) {
      return true
    }
  }

  return false
}

// The elements in an element, a jQuery object, a NodeList, an HTMLCollection or a non-empty array, when
// every item is one
const toElements = (value: unknown): Element[] | undefined => {
  // strict checks, since `document.all` is loosely equal to null
  if (value === null || value === undefined) {
    return undefined
  }

  const items: unknown[] | undefined = $dom.isJquery(value)
    ? value.toArray()
    : $dom.isElement(value)
      ? [value]
      // An empty list stays a value, so `.its('rows')` on an empty table still yields something that exists
      : (isElementList(value) || Array.isArray(value)) && value.length
        ? Array.from(value)
        : undefined

  const isElement = (item: unknown): item is Element => $dom.isElement(item)

  return items?.every(isElement) ? items : undefined
}

// A method that returns a promise yields no elements here, since the steps run synchronously
const runEvaluateStep = ($subject: JQuery<any>, isDocument: boolean, { kind, path, args }: EvaluateStep) => {
  const target = toEvaluationTarget($subject, isDocument)

  if (kind === 'its') {
    return $(toElements(_.get(target, path)) ?? [])
  }

  const { parent, fn } = getMethod(target, path)

  return $(typeof fn === 'function' ? toElements(fn.apply(parent, args.map(fromDriverValue))) ?? [] : [])
}

// $start is what the steps before these found, when the caller already ran them
const runSteps = (steps: readonly QueryStep[], $start: JQuery<any> | null = null): JQuery<any> => {
  let $current: JQuery<any> | null = $start

  for (const [index, step] of steps.entries()) {
    switch (step.type) {
      case 'get':
        $current = $dom.query(step.selector, step.includeShadowDom ? [...findAllShadowRoots(document), document] : document)
        break
      case 'traversal':
        $current = traverse($, step.method, !!step.includeShadowDom, $current ?? $(document), ...step.args)
        break
      case 'shadow':
        $current = ($current ?? $()).map((i, el) => el.shadowRoot).filter((i, root) => root != null)
        break
      case 'focused':
        $current = focused.getFocused(document) ?? $()
        break
      case 'document':
        $current = $(document)
        break
      case 'role': {
        const roots = withShadowRoots(searchScope($current).toArray(), step.includeShadowDom)
        const options = roleOptions(step)

        $current = $(findMatches(roots, getRoleSelector(step.role), (el, cache) => matchesRole(el, step.role, options, cache)))
        break
      }
      case 'text': {
        const roots = withShadowRoots(searchScope($current).toArray(), step.includeShadowDom)
        const text = textMatcher(step)

        $current = $(findMatches(roots, TEXT_SELECTOR, (el) => matchesText(el, text, { exact: step.exact })))
        break
      }
      case 'label': {
        const roots = withShadowRoots(searchScope($current).toArray(), step.includeShadowDom)
        const text = textMatcher(step)

        $current = $(findMatches(roots, LABEL_TEXT_SELECTOR, (el) => matchesLabelText(el, text, { exact: step.exact })))
        break
      }
      case 'contains': {
        const $scope = $current?.length ? $current : $(document.body)
        let $el = $()

        $scope.each((i, el) => {
          // shadow roots before the element itself, in the order the legacy driver's contains searches them
          $el = $el.add($dom.query(step.selector, step.includeShadowDom ? [...findAllShadowRoots(el), el] : el))
        })

        // contains also matches the scope itself when none of its descendants do
        if (!$el.length) {
          $el = $scope.filter(step.selector)
        }

        $current = $dom.getFirstDeepestElement($el)
        break
      }
      case 'value':
        $current = ($current ?? $()).filter((i, el) => step.values.includes($(el).val()))
        break
      case 'evaluate':
        $current = runEvaluateStep($current ?? $(), steps[index - 1]?.type === 'document', step)
        break
      default:
        throw new Error(`Unknown query step: ${JSON.stringify(step)}`)
    }
  }

  return $current ?? $()
}

const getAttributes = (el: HTMLElement) => {
  const attributes: Record<string, string> = {}

  for (const attr of Array.from(el.attributes ?? [])) {
    attributes[attr.name] = attr.value
  }

  return attributes
}

// The agent's world can't call into the page's, but both see the element's events, and the
// capture code answers this one synchronously
const requestProtocolElementId = (el: HTMLElement): string | undefined => {
  let protocolElementId: string | undefined

  const onResponse = (event: Event) => {
    const detail = Reflect.get(event, 'detail')

    if (typeof detail === 'string') {
      protocolElementId = detail
    }
  }

  el.addEventListener(PROTOCOL_ELEMENT_ID_RESPONSE, onResponse)
  el.dispatchEvent(new Event(PROTOCOL_ELEMENT_ID_REQUEST, { bubbles: true, composed: true }))
  el.removeEventListener(PROTOCOL_ELEMENT_ID_RESPONSE, onResponse)

  return protocolElementId
}

// What a retrying assertion asked for that any node can answer. A shadow root has no computed styles.
const readNode = ($el: JQuery<HTMLElement>, reads: RemoteReads) => {
  return {
    descendants: reads.descendants.map((selector): [string, boolean] => [selector, $el.has(selector).length > 0]),
    props: reads.props.map((name): [string, unknown] => [name, toDriverValue(null, $el.prop(name), false)]),
    matches: reads.matches.map((selector): [string, boolean] => [selector, $el.is(selector)]),
  }
}

const describe = (el: HTMLElement, reads: RemoteReads | undefined, isProtocolEnabled: boolean): RemoteElementProps => {
  const $el = $(el)

  // a shadow root from .shadow() is a node but not an element
  if (!el.tagName) {
    return { node: el.nodeName, tagName: el.nodeName.toLowerCase(), id: '', classes: [], text: el.textContent ?? '', html: (el as Partial<HTMLElement>).innerHTML ?? '', value: undefined, attributes: {}, visible: true, checked: false, selected: false, disabled: false, focused: false, focusable: false, empty: !el.childNodes.length, ...(reads && readNode($el, reads)) }
  }

  const visible = $dom.isVisible(el)

  return {
    node: String($dom.stringify($el, 'short')),
    tagName: el.tagName.toLowerCase(),
    id: el.id,
    classes: Array.from(el.classList ?? []),
    text: $el.text(),
    html: $el.html(),
    value: $el.val() as RemoteElementProps['value'],
    attributes: getAttributes(el),
    visible,
    ...(!visible && { hiddenReason: $dom.getReasonIsHidden($el) }),
    checked: $el.is(':checked'),
    selected: $el.is(':selected'),
    disabled: $el.is(':disabled'),
    focused: $dom.isFocused(el),
    focusable: $dom.isFocusable($el),
    empty: $el.is(':empty'),
    ...(isProtocolEnabled && { protocolElementId: requestProtocolElementId(el) }),
    ...(reads && {
      styles: reads.styles.map((name): [string, string] => [name, $el.css(name)]),
      ...readNode($el, reads),
    }),
  }
}

const getNotFoundHint = (step: RoleStep | TextStep | LabelStep, scope: Element[]) => {
  const roots = withShadowRoots(scope, step.includeShadowDom)

  switch (step.type) {
    case 'role':
      return getRoleNotFoundHint(roots, step.role, roleOptions(step))
    case 'text':
      return getTextNotFoundHint(roots, textMatcher(step), { exact: step.exact })
    case 'label':
      return getLabelNotFoundHint(roots, textMatcher(step), { exact: step.exact })
  }
}

// Says where a query searched, and when it found nothing, why
const explainSearch = (step: RoleStep | TextStep | LabelStep, $before: JQuery<any> | null, found: boolean): QuerySearch => {
  const $scope = searchScope($before)
  const scope = describeScope($scope)

  if (found) {
    return { scope, hint: '' }
  }

  return { scope, hint: getNotFoundHint(step, $scope.toArray()) ?? '' }
}

const resolve = (context: AgentContext, { steps, reads }: ResolveArgs): ResolveResult => {
  const step = _.last(steps)
  const describeAll = ($el: JQuery<any>) => $el.toArray().map((el) => describe(el, reads, context.isProtocolEnabled))

  if (step?.type !== 'role' && step?.type !== 'text' && step?.type !== 'label') {
    return { elements: describeAll(runSteps(steps)) }
  }

  // the steps before the query run once, for both its matches and where it searched
  const $before = steps.length > 1 ? runSteps(steps.slice(0, -1)) : null
  const elements = describeAll(runSteps([step], $before))

  return { elements, querySearch: explainSearch(step, $before, elements.length > 0) }
}

// The server reads the element by reference to ask CDP which frame it owns, or
// the string as the reason there isn't one
const frameOwner = (steps: readonly QueryStep[]): Element | string => {
  // a snapshot names the cross-origin iframes it found by index
  if (isSnapshotFrameSteps(steps)) {
    return snapshotFrameOwner(steps)
  }

  const el = runSteps(steps).get(0)

  if (!el) {
    return 'found no element'
  }

  return ['iframe', 'frame'].includes(el.localName) ? el : `found <${el.localName}>, which is not an iframe`
}

// Stands in for `cy` inside actionability: it names the command and retries
// locally until the driver's timeout, so the checks and the events they gate
// run in one round trip.
const createActionCy = (name: string, timeout: number) => {
  const start = Date.now()

  return {
    state (key: string) {
      if (key === 'current') {
        return { get: (attr: string) => (attr === 'name' ? name : undefined) }
      }

      return undefined
    },
    subjectChain: () => [],
    retry (fn: () => any, options: { error?: any }) {
      if (options.error?.retry === false) {
        throw options.error
      }

      if (Date.now() - start + RETRY_INTERVAL >= timeout) {
        options.error.timedOut = true
        throw options.error
      }

      return Bluebird.resolve(delay(RETRY_INTERVAL)).then(fn)
    },
  }
}

const getConfig = (context: AgentContext) => (key: string) => context.config[key]

const resolveSubject = (steps: readonly QueryStep[], index: number) => runSteps(steps).eq(index)

const flagModifiers = (options: ActionOptions, press: boolean) => {
  const modifiers = { ctrlKey: 'Control', altKey: 'Alt', shiftKey: 'Shift', metaKey: 'Meta' } as const

  _.each(modifiers, (key, option) => {
    if (options[option]) {
      keyboard.flagModifier({ key }, press)
    }
  })
}

const verify = (name: string, context: AgentContext, args: ClickArgs, ensure: Record<string, boolean> | undefined, onReady: ($elToClick: JQuery<any>, coords: any) => any) => {
  const $el = resolveSubject(args.steps, args.index)
  const actionCy = createActionCy(name, args.timeout)

  return $actionability.verify(actionCy, $el, getConfig(context), { ...args.options, ...(ensure ? { ensure } : {}) }, {
    subjectFn: () => resolveSubject(args.steps, args.index),
    onScroll: _.noop,
    onReady,
  })
}

// `name` is the command that clicks, which actionability errors mention
const click = (context: AgentContext, args: ClickArgs, name: string = args.event ?? 'click'): Bluebird<ActionResult> => {
  const mouse = getMouse()

  const event = args.event ?? 'click'

  return verify(name, context, args, undefined, ($elToClick, coords) => {
    const forceEl = args.options.force && $elToClick.get(0)

    mouse.move(coords.fromElViewport, forceEl)
    flagModifiers(args.options, true)
    mouse[event](coords.fromElViewport, forceEl)
    flagModifiers(args.options, false)

    return pickCoords(coords)
  })
}

// Like the legacy driver's cy.check, an element already in that state isn't clicked, but it must
// still be visible and it leaves the indeterminate state
// https://github.com/cypress-io/cypress/issues/19098
const check = (context: AgentContext, args: CheckArgs): Bluebird<ActionResult | null> => {
  const $el = resolveSubject(args.steps, args.index)

  if ($el.prop('checked') !== (args.command === 'check')) {
    return click(context, args, args.command)
  }

  return Bluebird.try(() => {
    if (!args.options.force) {
      shim.ensure.isVisible($el, args.command, undefined)
    }

    $el.prop('indeterminate', false)

    return null
  })
}

// the keyboard reports a `{sequence}` it doesn't know while actionability retries, which can't fix it
const onNoMatchingSpecialChars = (chars: string, allChars: string) => {
  if (chars === 'tab') {
    $errUtils.throwErrByPath('type.tab', { errProps: { retry: false } })
  }

  $errUtils.throwErrByPath('type.invalid', { args: { chars: `{${chars}}`, allChars }, errProps: { retry: false } })
}

const type = (context: AgentContext, args: TypeArgs): Bluebird<ActionResult> => {
  const mouse = getMouse()
  const $subject = resolveSubject(args.steps, args.index)
  const alreadyFocused = $subject.length && $elements.isFocusedOrInFocused($subject.get(0))
  const ensure: Record<string, boolean> = alreadyFocused ? { notReadonly: true } : {
    position: true,
    visibility: true,
    notDisabled: true,
    notAnimating: true,
    notCovered: true,
    notReadonly: true,
  }

  // like the legacy driver's cy.clear, which types into text-like elements only
  if (args.clear && $subject.length && !$dom.isTextLike($subject.get(0))) {
    $errUtils.throwErrByPath('clear.invalid_element', { args: { word: $dom.isInputType($subject, 'text') ? 'input' : 'element', node: $dom.stringify($subject) } })
  }

  return verify(args.clear ? 'clear' : 'type', context, args, ensure, ($elToClick, coords) => {
    if (!$elements.isFocusedOrInFocused($elToClick.get(0))) {
      mouse.move(coords.fromElViewport, $elToClick.get(0))
      mouse.click(coords.fromElViewport, $elToClick.get(0))
    }

    const $el = resolveSubject(args.steps, args.index)
    const handlers = createTypeEventHandlers({
      $el,
      state,
      isBrowser: (name) => shim.isBrowser(name),
      submit: (form) => submitForm(form.get(0)),
    })

    return keyboard.type({
      $el,
      chars: args.chars,
      delay: args.options.delay,
      release: args.options.release,
      parseSpecialCharSequences: args.options.parseSpecialCharSequences,
      window,
      force: args.options.force,
      onNoMatchingSpecialChars,
      ...handlers,
    } as any)
    .then(() => pickCoords(coords))
  })
}

// the same position the legacy driver logs, which Test Replay needs to mark where an action landed
const pickCoords = (coords): ActionResult => ({ coords: _.pick(coords.fromAutWindow, 'top', 'left', 'topCenter', 'leftCenter', 'x', 'y') })

const focus = (context: AgentContext, { steps, index, window: isWindow }: FocusArgs) => {
  if (isWindow) {
    focused.fireFocus(window, {})

    return null
  }

  const el = resolveSubject(steps, index).get(0)

  focused.fireFocus(el, {})

  if (context.browser.name === 'webkit' && ($elements.isInput(el) || $elements.isTextarea(el))) {
    $selection.moveSelectionToEnd(el, { onlyIfEmptySelection: true })
  }

  return null
}

const blur = (context: AgentContext, { steps, index, window: isWindow }: FocusArgs) => {
  focused.fireBlur(isWindow ? window : resolveSubject(steps, index).get(0))

  return null
}

const submitForm = (form: HTMLFormElement) => {
  if (form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))) {
    form.submit()
  }
}

const submit = (context: AgentContext, { steps, index }: ElementArgs) => {
  submitForm(resolveSubject(steps, index).get(0))

  return null
}

const trigger = (context: AgentContext, args: TriggerArgs) => {
  if (args.target) {
    dispatch(args.target === 'window' ? window : document, window, args.eventName, { ...args.eventOptions })

    return null
  }

  return verify('trigger', context, args, undefined, ($elToTrigger, coords) => {
    dispatch($elToTrigger.get(0), window, args.eventName, addEventCoords({ ...args.eventOptions }, coords))

    return pickCoords(coords)
  })
}

// matches options by value or index first, then by text, as the legacy driver's cy.select
const findOptions = ($select: JQuery<any>, values: (string | number)[]) => {
  const options = $select.find('option').toArray().map((el, index) => {
    return { el, index, value: $elements.getNativeProp(el, 'value'), text: $(el).text().replace(/\n/g, '').trim() }
  })

  let matches = options.filter((option) => values.some((value) => (typeof value === 'number' ? value === option.index : value === option.value)))
  let notAllUniqueValues = matches.some((option) => $select.find(`option[value="${CSS.escape(option.value)}"]`).length > 1)

  if (!matches.length) {
    matches = options.filter((option) => values.includes(option.text))
    notAllUniqueValues = new Set(options.map((option) => option.value)).size !== options.length
  }

  return { matches, notAllUniqueValues }
}

const select = (context: AgentContext, args: SelectArgs) => {
  const mouse = getMouse()

  return verify('select', context, args, undefined, (_$elToClick, coords) => {
    // the element at the click point is an <option> when a multiple select renders as a list box
    const $select = resolveSubject(args.steps, args.index)
    const select = $select.get(0)
    const { matches, notAllUniqueValues } = findOptions($select, args.values)
    const value = args.values.join(', ')

    if (!$select.prop('multiple') && matches.length > 1) {
      $errUtils.throwErrByPath('select.multiple_matches', { args: { value } })
    }

    if (!matches.length && args.values.length) {
      $errUtils.throwErrByPath('select.no_matches', { args: { value } })
    }

    matches.forEach(({ el }) => {
      if ($(el).prop('disabled')) {
        $errUtils.throwErrByPath('select.option_disabled', { args: { node: $dom.stringify(el) } })
      }

      if ($(el).closest('optgroup').prop('disabled')) {
        $errUtils.throwErrByPath('select.optgroup_disabled', { args: { node: $dom.stringify(el) } })
      }
    })

    mouse.move(coords.fromElViewport, args.options.force && select)
    mouse.click(coords.fromElViewport, args.options.force && select)

    // every option's selected state, since a multiple select can change without its selectedIndex changing
    const oldSelection = _.map(select.options, 'selected')

    $select.val(matches.map(({ value }) => value))

    if (notAllUniqueValues) {
      matches.forEach(({ el }) => $(el).prop('selected', true))
    }

    if (!_.isEqual(_.map(select.options, 'selected'), oldSelection)) {
      select.dispatchEvent(new Event('input', { bubbles: true, cancelable: false }))
      select.dispatchEvent(new Event('change', { bubbles: true, cancelable: false }))
    }

    return pickCoords(coords)
  })
}

const fromBase64 = (contents: string) => Uint8Array.from(atob(contents), (char) => char.charCodeAt(0))

const selectFile = (context: AgentContext, args: SelectFileArgs) => {
  return verify('selectFile', context, args, undefined, ($subject, coords) => {
    let $target = $subject

    if (args.action === 'select') {
      if ($target.is('label')) {
        $target = $dom.getInputFromLabel($target)
      }

      if ($target.length < 1 || !$dom.isInputType($target, 'file')) {
        $errUtils.throwErrByPath('selectFile.not_file_input', { args: { node: $dom.stringify($subject) } })
      }
    }

    if (!args.options.force && $target.is(':disabled')) {
      $errUtils.throwErrByPath('dom.disabled', { args: { cmd: 'selectFile', node: $dom.stringify($target) } })
    }

    const files = args.files.map((file) => ({ ...file, contents: fromBase64(file.contents) }))

    SELECT_FILE_ACTIONS[args.action]($target.get(0), createDataTransfer(files, $target), coords, state)

    return pickCoords(coords)
  })
}

// jquery.scrollTo needs this to tell the window from an element
const asScrollContainer = (target) => {
  if (target === window) {
    Object.assign(window, { contentWindow: window })
  }

  return target
}

const runScroll = (target, to, scroll: ScrollOptions) => {
  return new Bluebird((resolve, reject) => {
    $(asScrollContainer(target)).scrollTo(to, {
      ...scroll,
      done: () => {
        const container = target === window ? undefined : $(target).get(0)

        if (container) {
          noteScrolled(container)
        }

        resolve(null)
      },
      fail: () => {
        try {
          $errUtils.throwErrByPath('scrollTo.animation_failed')
        } catch (err) {
          reject(err)
        }
      },
      always: () => {
        if (target === window) {
          Reflect.deleteProperty(window, 'contentWindow')
        }
      },
    })
  })
}

const scrollIntoView = (context: AgentContext, { steps, index, scroll }: ScrollIntoViewArgs) => {
  const $el = resolveSubject(steps, index)
  const parent = findScrollableParent($el, window)

  if (parent !== window) {
    parent[0].scrollIntoView()
  }

  return runScroll(parent, $el, scroll)
}

// waits for the target to be scrollable, as the legacy driver's cy.scrollTo retries
const scrollTo = (context: AgentContext, args: ScrollToArgs) => {
  const start = Date.now()

  const attempt = () => {
    const $target = args.window ? $(window) : runSteps(args.steps)

    try {
      if (!args.window && $target.length > 1) {
        $errUtils.throwErrByPath('scrollTo.multiple_containers', { args: { num: $target.length } })
      }

      if (args.scroll.ensureScrollable && !$dom.isScrollable(args.window ? window : $target)) {
        $errUtils.throwErrByPath('dom.not_scrollable', { args: { cmd: 'scrollTo', node: args.window ? 'window' : $dom.stringify($target) } })
      }
    } catch (err) {
      if (Date.now() - start + RETRY_INTERVAL >= args.timeout) {
        err.timedOut = true
        throw err
      }

      return Bluebird.resolve(delay(RETRY_INTERVAL)).then(attempt)
    }

    return runScroll(args.window ? window : $target.get(0), { left: args.x, top: args.y }, args.scroll)
  }

  return attempt()
}

// cy.screenshot's changes to the AUT's document, made here since the AUT is cross-origin to the runner
const screenshotPrepare = (context: AgentContext, { steps, index, element, blackout, disableAnimations }: ScreenshotPrepareArgs) => {
  const $body = $<HTMLBodyElement>('body')
  const $container = element ? resolveSubject(steps, index) : $(document.documentElement)

  if (disableAnimations) {
    $dom.addCssAnimationDisabler($body)
  }

  blackout.forEach((selector) => $dom.addBlackouts($body, $container, selector))

  return null
}

const screenshotCleanup = (context: AgentContext, { disableAnimations }: ScreenshotCleanupArgs) => {
  const $body = $<HTMLBodyElement>('body')

  if (disableAnimations) {
    $dom.removeCssAnimationDisabler($body)
  }

  $dom.removeBlackouts($body)

  return null
}

let resetScrollOverrides: (() => void) | undefined

const screenshotOverrideScroll = () => {
  const { documentElement, body } = document
  const originalOverflow = documentElement.style.overflow
  const originalBodyOverflowY = body.style.overflowY
  const { scrollX, scrollY } = window

  // overflow-y: scroll can break `window.scrollTo`
  body.style.overflowY = 'visible'
  // hide scrollbars
  documentElement.style.overflow = 'hidden'
  // lets elements that resize on scroll settle before the height is measured
  window.dispatchEvent(new Event('scroll'))

  resetScrollOverrides = () => {
    documentElement.style.overflow = originalOverflow
    body.style.overflowY = originalBodyOverflowY
    window.scrollTo(scrollX, scrollY)
  }

  return { documentHeight: $(document).height() ?? 0 }
}

const screenshotResetScroll = () => {
  resetScrollOverrides?.()
  resetScrollOverrides = undefined

  return null
}

const screenshotScrollTo = (context: AgentContext, { y }: ScreenshotScrollArgs) => {
  window.scrollTo(0, y)

  return null
}

const screenshotElementPosition = (context: AgentContext, { steps, index }: ElementArgs): ScreenshotElementPosition => {
  const rect = resolveSubject(steps, index).get(0).getBoundingClientRect()

  return {
    width: rect.width,
    height: rect.height,
    fromElViewport: { top: rect.top, left: rect.left, bottom: rect.bottom },
    fromElWindow: { top: Math.ceil(rect.top + window.scrollY) },
  }
}

const isNode = (value: object) => typeof Reflect.get(value, 'nodeType') === 'number'

// Values that cross back to the driver as JSON. Elements can't, so the ones the path or call returns are
// tagged: the subject itself (as an invoke that returns `this` yields), or other `elements` that the driver
// finds again with an EvaluateStep. Elements nested in what it returns, or that a promise resolves to and
// so can't be found again, become descriptions such as `<li#two>`.
const toDriverValue = ($subject: JQuery<any> | null, value: unknown, locatable: boolean) => {
  const seen = new Set()

  const walk = (value: unknown, depth: number) => {
    const elements = depth === 0 && locatable ? toElements(value) : undefined

    if (elements) {
      if ($subject?.length && elements.length === $subject.length && elements.every((el, index) => el === $subject[index])) {
        return { __cypressRemote: 'subject' }
      }

      return { __cypressRemote: 'elements' }
    }

    if (value === undefined) {
      return { __cypressRemote: 'undefined' }
    }

    if (typeof value === 'function') {
      return { __cypressRemote: 'function', name: value.name }
    }

    if (value === null || typeof value !== 'object') {
      return typeof value === 'number' && !Number.isFinite(value) ? String(value) : value
    }

    if ($dom.isJquery(value) || $dom.isElement(value)) {
      return String($dom.stringify($(value), 'short'))
    }

    // a DOMRect, Date or URL keeps its fields in prototype getters or internal slots, which only its toJSON() reads
    if (!Array.isArray(value) && typeof (value as { toJSON?: unknown }).toJSON === 'function') {
      return walk((value as { toJSON: () => unknown }).toJSON(), depth)
    }

    if (seen.has(value) || depth > 5) {
      return '[Circular]'
    }

    seen.add(value)

    if (Array.isArray(value)) {
      return value.map((item) => walk(item, depth + 1))
    }

    // An element list reached here is empty, nested, or holds other nodes such as text, so it comes back as an
    // array, like the legacy driver's list, rather than as an object with its inherited `length`
    if (isElementList(value)) {
      return Array.from(value, (item) => walk(item, depth + 1))
    }

    // Nodes and windows reach most of the page through their inherited properties, so only their own are kept
    if (isNode(value) || $dom.isWindow(value)) {
      return _.mapValues(value, (item) => walk(item, depth + 1))
    }

    // A DOM object such as a ValidityState, DOMTokenList or CSSStyleDeclaration keeps its fields in getters
    // on its prototype, so enumerable properties are read up the prototype chain, leaving out its methods
    const result: Record<string, unknown> = {}

    for (const key in value) {
      try {
        const item = value[key]

        if (typeof item !== 'function' || Object.prototype.hasOwnProperty.call(value, key)) {
          result[key] = walk(item, depth + 1)
        }
      } catch {
        // a getter that throws, such as one that only works on some kinds of element, has no value to copy
      }
    }

    return result
  }

  return walk(value, 0)
}

const fromDriverValue = (value: unknown) => {
  if (Array.isArray(value)) {
    return value.map(fromDriverValue)
  }

  if (_.isPlainObject(value)) {
    return Reflect.get(value as object, '__cypressRemote') === 'undefined' ? undefined : _.mapValues(value as object, fromDriverValue)
  }

  return value
}

const isElementNode = (value: unknown) => (value as Node | null | undefined)?.nodeType === Node.ELEMENT_NODE

// `.its('0.__vue_app__')` on `<div id="app">` gives `__vue_app__`. The page may have set such a name on the element
// in its own world, which this isolated world doesn't share. A leading index on a single element that has no `0`
// of its own, as a form or `<select>` does, is passed over, since the legacy driver read it off a jQuery object;
// a missing index or `length` is a mistaken shape instead.
const getMissingOnElement = (target: unknown, path: string) => {
  const parts = _.toPath(path)
  const passedOverIndex = isElementNode(target) && parts[0] === '0' && !('0' in (target as object))

  if (passedOverIndex) {
    parts.shift()
  }

  let value: any = target

  for (const part of parts) {
    if (value == null || !(part in Object(value))) {
      return isElementNode(value) && part !== 'length' && !/^\d+$/.test(part) ? { missingOnElement: part, passedOverIndex } : undefined
    }

    value = value[part]
  }

  return undefined
}

const missingPath = (target: unknown, path: string, has: boolean) => {
  return { has, ...(has ? undefined : getMissingOnElement(target, path)) }
}

const evaluatePath = async ($subject: JQuery<any> | null, target: any, { kind, path, args }: EvaluateArgs): Promise<EvaluatedPath> => {
  if (kind === 'its') {
    return { value: toDriverValue($subject, _.get(target, path), true), ...missingPath(target, path, _.hasIn(target, path)) }
  }

  const { parent, last, fn } = getMethod(target, path)

  if (typeof fn !== 'function') {
    return { value: toDriverValue($subject, fn, true), ...missingPath(target, path, parent != null && last in Object(parent)), notFunction: String($utils.stringifyFriendlyTypeof(fn)) }
  }

  const returned = fn.apply(parent, args.map(fromDriverValue))

  // The page's own report of a field a script set patches the main world, which the agent's world
  // doesn't share, so a method such as stepUp or setRangeText called here is reported here
  if (parent?.nodeType === Node.ELEMENT_NODE) {
    parent.dispatchEvent(new Event(REMOTE_FIELD_SET_EVENT, { composed: true }))
  }

  // a promise can't cross as JSON, so .invoke() yields what it resolves to
  const value = await returned

  return { value: toDriverValue($subject, value, value === returned), has: true }
}

const evaluate = async (context: AgentContext, evaluateArgs: EvaluateArgs): Promise<EvaluateResult> => {
  const { steps, multiple } = evaluateArgs
  const $subject = runSteps(steps)
  const target = toEvaluationTarget($subject, _.last(steps)?.type === 'document')

  const isArray = Array.isArray(target)

  if (!multiple) {
    return { isArray, results: [await evaluatePath($subject, target, evaluateArgs)] }
  }

  // an element one item returns doesn't stand for the whole subject, so it's never tagged as the subject
  return { isArray, results: isArray ? await Promise.all(target.map((item) => evaluatePath(null, item, evaluateArgs))) : [] }
}

// the agent shares the AUT's origin, and so its localStorage
const clearLocalStorage = (context: AgentContext, { keys }: ClearLocalStorageArgs) => {
  $LocalStorage.setStorages(null, window.localStorage)
  $LocalStorage.clear(keys === null || typeof keys === 'string' ? keys : new RegExp(keys.source, keys.flags))
  $LocalStorage.unsetStorages()

  return null
}

let hashChange: Promise<null> | undefined

// Listens before the driver changes the hash, since the event can fire before another call reaches the agent.
// The app's listeners were added first, so they've run by the time this one does. Only the change to `url`
// counts: the app can change the hash before the driver does, or rewrite it afterwards.
const listenForHashChange = (context: AgentContext, { url }: HashChangeArgs) => {
  const target = new URL(url, location.href).href

  hashChange = new Promise((resolve) => {
    const onHashChange = (event: HashChangeEvent) => {
      if (event.newURL === target) {
        window.removeEventListener('hashchange', onHashChange)
        resolve(null)
      }
    }

    window.addEventListener('hashchange', onHashChange)
  })

  return null
}

const waitForHashChange = () => {
  const change = hashChange ?? null

  hashChange = undefined

  return change
}

const serializeError = (err: any): AgentError => {
  return {
    name: err?.name ?? 'Error',
    message: err?.message ?? String(err),
    retry: err?.retry,
    type: err?.type,
    timedOut: err?.timedOut,
  }
}

// A subject inside an iframe below the AUT, which the server marks before a snapshot so the
// capture of its frame can highlight it. Keyed by mark, since a capture can start while an earlier
// one is still reaching this frame.
const KEPT_MARKS = 8
const snapshotMarks = new Map<string, Element[]>()

// the subject was found with these steps just before, so failing now only costs the highlight
const subjectElements = (steps: QueryStep[]) => {
  try {
    return runSteps(steps).toArray()
  } catch (err) {
    return []
  }
}

const snapshot = (context: AgentContext, { capture, steps, mark }: SnapshotArgs) => {
  const highlight = new Set<Element>(steps?.length ? subjectElements(steps) : [])

  if (mark) {
    snapshotMarks.get(mark)?.forEach((el) => highlight.add(el))
    snapshotMarks.delete(mark)
  }

  return captureForServer(capture, highlight, mark)
}

const snapshotMark = (context: AgentContext, { steps, mark }: SnapshotMarkArgs) => {
  snapshotMarks.set(mark, subjectElements(steps))

  // a capture that never reached this frame leaves its mark behind
  for (const old of snapshotMarks.keys()) {
    if (snapshotMarks.size <= KEPT_MARKS) break

    snapshotMarks.delete(old)
  }

  return null
}

const methods = {
  resolve: (context: AgentContext, args: ResolveArgs) => resolve(context, args),
  snapshot,
  snapshotMark,
  snapshotSerialize: (context: AgentContext, { capture, known }: SnapshotSerializeArgs) => serializeCapture(capture, known),
  snapshotCanvases: (context: AgentContext, { capture }: SnapshotCanvasesArgs) => captureCanvases(capture),
  click: (context: AgentContext, args: ClickArgs) => click(context, args),
  check,
  type,
  clearLocalStorage,
  focus,
  blur,
  submit,
  trigger,
  select,
  selectFile,
  scrollIntoView,
  scrollTo,
  screenshotPrepare,
  screenshotCleanup,
  screenshotOverrideScroll,
  screenshotResetScroll,
  screenshotScrollTo,
  screenshotElementPosition,
  evaluate,
  listenForHashChange,
  waitForHashChange,
}

let testAttempt: string | undefined

const prepare = (context: AgentContext) => {
  shim.setContext(context)

  if (context.testAttempt !== testAttempt) {
    testAttempt = context.testAttempt
    state('keyboardModifiers', null)
  }
}

const call = async (method: keyof typeof methods, context: AgentContext, args: any): Promise<AgentResponse<unknown>> => {
  prepare(context)

  // the driver hears about the navigation from the browser too, but only after the next command may have started
  let navigating = false
  const onBeforeUnload = () => {
    navigating = true
  }

  window.addEventListener('beforeunload', onBeforeUnload)

  try {
    return { ok: true, value: await methods[method](context, args), navigating }
  } catch (err) {
    return { ok: false, error: serializeError(err), navigating }
  } finally {
    window.removeEventListener('beforeunload', onBeforeUnload)
  }
}

// The server passes these by reference to a function in the page's main world: the document,
// which picks the frame to run in, then what the steps found
const pageTargets = (context: AgentContext, steps: readonly QueryStep[]): Node[] => {
  prepare(context)

  return [document, ...runSteps(steps).toArray()]
}

window[AGENT_GLOBAL] = { call, frameOwner, pageTargets }
