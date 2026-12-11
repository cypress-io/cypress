import $ from 'jquery'
import $errUtils from '../../cypress/error_utils'
import type { QueryStep } from '../../remote/protocol'
import type { DocumentLocator, ElementLocator, Locator, LocatorKind, RemoteSubject, WindowLocator } from './locator_types'

export type { DocumentLocator, ElementLocator, Locator, RemoteSubject, WindowLocator }

const KINDS: readonly LocatorKind[] = ['element', 'document', 'window']

const misuse = (locator: Locator, what: string) => {
  return $errUtils.cypressErrByPath('experimental_driver.locator_misuse', {
    args: { what, kind: locator.__cypressLocator },
    errProps: { retry: false },
  })
}

// Shared by every locator. It's not enumerable, so JSON, deep equality and the console only
// show a locator's own metadata, while calling a jQuery method on one fails with an error
// that says how to use it instead of `x is not a function`.
const LOCATOR_PROTO = Object.create(Object.prototype, {
  toString: {
    value (this: Locator) {
      return describeLocator(this)
    },
  },
})

Object.keys($.fn).forEach((name) => {
  // only methods, so `jquery` stays undefined and a locator is never mistaken for a jQuery object
  if (typeof $.fn[name] !== 'function' || name in LOCATOR_PROTO) {
    return
  }

  Object.defineProperty(LOCATOR_PROTO, name, {
    value (this: Locator) {
      throw misuse(this, `.${name}()`)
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

export const createWindowLocator = (steps: readonly QueryStep[] = [], path: readonly string[] = []): WindowLocator => {
  return create<WindowLocator>({
    __cypressLocator: 'window',
    steps,
    path,
    selector: ['window', ...path].join('.'),
  })
}

export const extendWindowLocator = (locator: WindowLocator, path: string) => {
  return createWindowLocator(locator.steps, [...locator.path, ...path.split('.')])
}
