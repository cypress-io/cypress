import $ from 'jquery'
import $errUtils from '../../cypress/error_utils'
import type { QueryStep } from '../../remote/protocol'

type LocatorKind = 'element' | 'document' | 'window'

interface LocatorBase<K extends LocatorKind> {
  readonly __cypressLocator: K
  readonly version: 1
  // the query steps the agent runs in the AUT to find what the locator points at
  readonly steps: readonly QueryStep[]
  // how the command log and error messages describe it
  readonly selector: string
}

// Whatever elements the steps match when a command runs them, which may be none or several
export type ElementLocator = LocatorBase<'element'>

// The document the steps end in: the AUT's, or that of the frame or tab they enter
export type DocumentLocator = LocatorBase<'document'>

// The window of the frame or tab the steps enter, or the AUT's when there are none, and a
// property path into it. Its values can't be read from the spec, so it only targets cy.stub and cy.spy.
export interface WindowLocator extends LocatorBase<'window'> {
  readonly path: readonly string[]
}

export type Locator = ElementLocator | DocumentLocator | WindowLocator

// a locator whose steps the agent resolves to elements
export type RemoteSubject = ElementLocator | DocumentLocator

const KINDS: readonly string[] = ['element', 'document', 'window']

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
      return `<${this.__cypressLocator} locator: ${this.selector}>`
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
  return typeof value === 'object' && value !== null && KINDS.includes(Reflect.get(value, '__cypressLocator'))
}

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
