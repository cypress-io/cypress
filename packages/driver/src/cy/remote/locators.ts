import $ from 'jquery'
import $errUtils from '../../cypress/error_utils'
import { markAutRead } from './aut_reads'
import type { QueryStep } from '../../remote/protocol'
import type { DocumentLocator, ElementLocator, Locator, LocatorKind, RemoteSubject, WindowLocator } from './locator_types'

export type { DocumentLocator, ElementLocator, Locator, RemoteSubject, WindowLocator }

const KINDS: readonly LocatorKind[] = ['element', 'document', 'window']

// Which alternative the error for a misused name points to. jQuery methods that no group lists are `other`.
const ELEMENT_GROUPS = {
  traversal: ['find', 'children', 'parent', 'parents', 'parentsUntil', 'closest', 'siblings', 'next', 'nextAll', 'nextUntil', 'prev', 'prevAll', 'prevUntil', 'filter', 'not', 'has', 'eq', 'first', 'last', 'even', 'odd', 'slice', 'add', 'addBack', 'contents', 'offsetParent', 'end'],
  measurement: ['css', 'width', 'height', 'innerWidth', 'innerHeight', 'outerWidth', 'outerHeight', 'offset', 'position', 'scrollTop', 'scrollLeft'],
  action: ['click', 'dblclick', 'contextmenu', 'trigger', 'triggerHandler', 'focus', 'focusin', 'focusout', 'blur', 'submit', 'change', 'select', 'keydown', 'keypress', 'keyup', 'mousedown', 'mouseup', 'mousemove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave', 'hover', 'scroll', 'resize', 'on', 'one', 'off', 'bind', 'unbind', 'delegate', 'undelegate'],
  index: ['get', 'toArray', 'each', 'map', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'],
  read: ['text', 'html', 'val', 'attr', 'prop', 'data', 'is', 'hasClass', 'index', 'serialize', 'serializeArray'],
}

const DOCUMENT_GROUPS = {
  document_query: ['querySelector', 'querySelectorAll', 'getElementById', 'getElementsByClassName', 'getElementsByTagName', 'getElementsByName'],
  document_property: ['title', 'body', 'head', 'documentElement', 'cookie', 'URL', 'location', 'readyState', 'activeElement', 'forms', 'images', 'links', 'referrer', 'createElement', 'hasFocus'],
}

const WINDOW_GROUPS = {
  window_location: ['location'],
  window_document: ['document'],
  window_scroll: ['scrollTo', 'scroll', 'scrollBy', 'scrollX', 'scrollY'],
  window_property: ['localStorage', 'sessionStorage', 'innerWidth', 'innerHeight', 'navigator', 'history', 'alert', 'confirm', 'prompt', 'open', 'getComputedStyle', 'fetch'],
}

const toGroupMap = (groups: Record<string, string[]>) => new Map(Object.entries(groups).flatMap(([group, names]) => names.map((name) => [name, group] as const)))

const GROUPS_BY_KIND: Record<LocatorKind, Map<string, string>> = {
  element: toGroupMap(ELEMENT_GROUPS),
  document: toGroupMap(DOCUMENT_GROUPS),
  window: toGroupMap(WINDOW_GROUPS),
}

// only methods, so `jquery` stays undefined and a locator is never mistaken for a jQuery object
const JQUERY_METHODS = new Set(Object.keys($.fn).filter((name) => typeof $.fn[name] === 'function'))

const describeUse = (name: string, isMethod: boolean) => {
  if (/^\d+$/.test(name)) {
    return `[${name}]`
  }

  return isMethod ? `.${name}()` : `.${name}`
}

const misuse = (locator: Locator, name: string, group: string, isMethod: boolean) => {
  return markAutRead($errUtils.cypressErrByPath('experimental_driver.locator_misuse', {
    args: { what: describeUse(name, isMethod), name, group, kind: locator.__cypressLocator },
    errProps: { retry: false },
  }))
}

// Shared by every locator. Its members aren't enumerable, so JSON, deep equality and the
// console only show a locator's own metadata.
const LOCATOR_PROTO = Object.create(Object.prototype, {
  toString: {
    value (this: Locator) {
      return describeLocator(this)
    },
  },
})

// Reading one of these names, or calling a jQuery method, fails with an error that says what
// to use instead of yielding `undefined` or failing with `x is not a function`. Only names
// user code reaches for are listed: Cypress, Bluebird and lodash probe values for names such
// as `then`, `nodeType`, `toJSON` and `window`, and commands shared with the legacy driver read
// `length` off their subject, so reading an unlisted name has to stay harmless.
const MISUSED_NAMES = new Set([...JQUERY_METHODS, ...Object.values(GROUPS_BY_KIND).flatMap((groups) => [...groups.keys()])])

MISUSED_NAMES.forEach((name) => {
  if (name in LOCATOR_PROTO) {
    return
  }

  Object.defineProperty(LOCATOR_PROTO, name, {
    get (this: Locator) {
      const kind = this.__cypressLocator

      // read off the prototype itself, as a console may do
      if (!kind) {
        return undefined
      }

      const group = GROUPS_BY_KIND[kind].get(name)

      // a method stays a function, so only calling it fails
      if (JQUERY_METHODS.has(name) && (kind === 'element' || !group)) {
        return () => {
          throw misuse(this, name, group ?? 'other', true)
        }
      }

      if (!group) {
        return undefined
      }

      throw misuse(this, name, group, false)
    },
  })
})

const create = <L extends Locator>(props: Omit<L, 'version'>): L => {
  return Object.freeze(Object.assign(Object.create(LOCATOR_PROTO), { version: 1, ...props }))
}

export const isLocator = (value: unknown): value is Locator => {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  // Reading a property of a cross-origin window, or of a Proxy with a throwing get trap,
  // throws, and this runs on subjects from both drivers.
  try {
    return KINDS.includes(Reflect.get(value, '__cypressLocator'))
  } catch {
    return false
  }
}

// `<element locator: #two>`. Built from the locator's fields rather than its prototype, so a
// locator that lost the prototype in a JSON round trip, such as through cy.task, reads the same.
export const describeLocator = (locator: Locator) => `<${locator.__cypressLocator} locator: ${locator.selector}>`

export const isElementLocator = (value: unknown): value is ElementLocator => isLocator(value) && value.__cypressLocator === 'element'

export const isDocumentLocator = (value: unknown): value is DocumentLocator => isLocator(value) && value.__cypressLocator === 'document'

export const isWindowLocator = (value: unknown): value is WindowLocator => isLocator(value) && value.__cypressLocator === 'window'

export const isRemoteSubject = (value: unknown): value is RemoteSubject => isElementLocator(value) || isDocumentLocator(value)

// A `document` step yields a document; every other step yields elements
export const createRemoteSubject = (steps: readonly QueryStep[], selector: string): RemoteSubject => {
  const kind = steps[steps.length - 1]?.type === 'document' ? 'document' : 'element'

  return create<RemoteSubject>({ __cypressLocator: kind, steps, selector })
}

export const extendLocator = (locator: RemoteSubject, step: QueryStep, selector: string) => {
  return createRemoteSubject([...locator.steps, step], selector)
}

type WindowAssignmentHandler = (locator: WindowLocator, prop: string, value: unknown) => void

let onWindowAssignment: WindowAssignmentHandler | undefined

// cy.stub and cy.spy handle `win.sendEvent = cy.stub()`, which defines `sendEvent` in the AUT
export const setWindowAssignmentHandler = (handler: WindowAssignmentHandler) => {
  onWindowAssignment = handler
}

export const createWindowLocator = (steps: readonly QueryStep[] = [], path: readonly string[] = []): WindowLocator => {
  const locator = create<WindowLocator>({
    __cypressLocator: 'window',
    steps,
    path,
    selector: ['window', ...path].join('.'),
  })

  // Only a name the locator doesn't have is forwarded, and nothing is added to the frozen locator itself,
  // so assigning to one of its own fields still fails as it would on any frozen object.
  return new Proxy(locator, {
    set (target, prop, value, receiver) {
      if (typeof prop !== 'string' || Object.prototype.hasOwnProperty.call(target, prop) || !onWindowAssignment) {
        return Reflect.set(target, prop, value, receiver)
      }

      onWindowAssignment(receiver, prop, value)

      return true
    },
  })
}

export const extendWindowLocator = (locator: WindowLocator, path: string) => {
  return createWindowLocator(locator.steps, [...locator.path, ...path.split('.')])
}
