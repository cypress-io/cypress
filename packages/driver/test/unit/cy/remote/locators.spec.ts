/**
 * @vitest-environment jsdom
 */
import { describe, it, expect } from 'vitest'
import {
  createRemoteSubject,
  createWindowLocator,
  extendLocator,
  extendWindowLocator,
  isDocumentLocator,
  isElementLocator,
  isLocator,
  isRemoteSubject,
  isWindowLocator,
} from '../../../../src/cy/remote/locators'
import $utils from '../../../../src/cypress/utils'

describe('remote locators', () => {
  const list = createRemoteSubject([{ type: 'get', selector: '#checkout-form' }], '#checkout-form')

  it('yields an element locator for query steps and a document locator for a document step', () => {
    expect(isElementLocator(list)).toBe(true)
    expect(isDocumentLocator(createRemoteSubject([{ type: 'document' }], 'document'))).toBe(true)
  })

  it('extends into a new frozen locator, leaving the original as it was', () => {
    const button = extendLocator(list, { type: 'traversal', method: 'find', args: ['button[type=submit]'] }, 'button[type=submit]')

    expect(button.steps).toEqual([
      { type: 'get', selector: '#checkout-form' },
      { type: 'traversal', method: 'find', args: ['button[type=submit]'] },
    ])

    expect(list.steps).toHaveLength(1)
    expect(Object.isFrozen(button)).toBe(true)
  })

  it('becomes an element locator again when a document locator is searched', () => {
    const document = createRemoteSubject([{ type: 'document' }], 'document')

    expect(isElementLocator(extendLocator(document, { type: 'traversal', method: 'find', args: ['#total'] }, '#total'))).toBe(true)
  })

  it('keeps its brand through JSON, with only its metadata enumerable', () => {
    const copy = JSON.parse(JSON.stringify(list))

    expect(copy).toEqual({ __cypressLocator: 'element', version: 1, steps: [{ type: 'get', selector: '#checkout-form' }], selector: '#checkout-form' })
    expect(isLocator(copy)).toBe(true)
  })

  it('throws an error that says how to use it when a jQuery method is called on it', () => {
    // Safe because the jQuery methods are on the locator's prototype, which its type leaves out
    const asJquery = list as unknown as JQuery

    expect(() => asJquery.text()).toThrow('`.text()` can\'t be called on an element locator')
    expect(() => asJquery.text()).toThrow('Pass it to `cy.wrap()`')
    expect(Reflect.get(list, 'jquery')).toBeUndefined()
  })

  it('describes itself in logs and error messages', () => {
    expect(String(list)).toBe('<element locator: #checkout-form>')
    expect($utils.stringifyActual(list)).toBe('<element locator: #checkout-form>')
  })

  it('describes itself the same way after a JSON round trip drops its prototype', () => {
    expect($utils.stringifyActual(JSON.parse(JSON.stringify(list)))).toBe('<element locator: #checkout-form>')
  })

  it('records a property path on a window locator, which the agent can\'t resolve to elements', () => {
    const log = extendWindowLocator(extendWindowLocator(createWindowLocator(), 'console'), 'log')
    const nested = extendWindowLocator(createWindowLocator(), 'appStore.cart')

    expect(log.path).toEqual(['console', 'log'])
    expect(log.selector).toBe('window.console.log')
    expect(nested.path).toEqual(['appStore', 'cart'])
    expect(isWindowLocator(log)).toBe(true)
    expect(isRemoteSubject(log)).toBe(false)
  })

  it('does not treat other objects as locators', () => {
    expect(isLocator({ __cypressLocator: 'button', steps: [] })).toBe(false)
    expect(isLocator(null)).toBe(false)
    expect(isLocator('element')).toBe(false)
  })

  it('is false for an object whose properties throw when read, as a cross-origin window\'s do', () => {
    // jsdom has no cross-origin windows, so this stands in for one: reading most of a
    // cross-origin WindowProxy's properties throws a SecurityError DOMException.
    const crossOriginWindow = new Proxy({}, {
      get () {
        throw new DOMException('Blocked a frame with origin "http://localhost:3500" from accessing a cross-origin frame.', 'SecurityError')
      },
    })

    expect(isLocator(crossOriginWindow)).toBe(false)
  })
})
