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

  describe('misuse', () => {
    // Safe because the jQuery methods and the misused names are on the locator's prototype, which its type leaves out
    const asJquery = list as unknown as JQuery
    const document = createRemoteSubject([{ type: 'document' }], 'document') as unknown as Document
    const window = createWindowLocator() as unknown as Window

    it('says the locator is not the element and how to read it when a value is read with a jQuery method', () => {
      expect(() => asJquery.text()).toThrow('`.text()` can\'t be used on an element locator. With the experimental driver enabled')
      expect(() => asJquery.attr('action')).toThrow('cy.wrap($el).its(\'textContent\')')
    })

    it('points traversals to chaining the query', () => {
      expect(() => asJquery.find('button')).toThrow('`.find()` can\'t be used on an element locator')
      expect(() => asJquery.closest('form')).toThrow('Chain the query off the command instead')
    })

    it('points measurements and .css() to the element\'s own measurements and have.css', () => {
      expect(() => asJquery.offset()).toThrow('cy.wrap($el).invoke(\'getBoundingClientRect\')')
      expect(() => asJquery.css('background-color')).toThrow('should(\'have.css\'')
    })

    it('points actions and events to Cypress commands', () => {
      expect(() => asJquery.click()).toThrow('Act on it with Cypress commands instead')
      expect(() => asJquery.on('click', () => {})).toThrow('cy.wrap($el).trigger(\'mouseover\')')
    })

    it('points other jQuery methods to the element\'s own DOM methods', () => {
      expect(() => asJquery.addClass('is-active')).toThrow('cy.wrap($el).invoke(\'setAttribute\', \'aria-expanded\', \'true\')')
    })

    it('throws on indexing and .get(), which would otherwise be undefined', () => {
      expect(() => asJquery[0]).toThrow('`[0]` can\'t be used on an element locator')
      expect(() => asJquery[0]).toThrow('cy.wrap($el).eq(0).its(\'scrollWidth\')')
      expect(() => asJquery.get(0)).toThrow('`.get()` can\'t be used on an element locator')
      expect(() => asJquery.get(0)).toThrow('cy.wrap($el).should(\'have.length\', 3)')
    })

    it('throws on document properties and query methods, pointing to .its() and cy.get()', () => {
      expect(() => document.title).toThrow('`.title` can\'t be used on a document locator')
      expect(() => document.title).toThrow('cy.document().its(\'title\')')
      expect(() => document.querySelector('form')).toThrow('cy.document().find(\'form\')')
    })

    it('throws on window properties, pointing to the command that reads or changes them', () => {
      expect(() => window.location).toThrow('`.location` can\'t be used on a window locator')
      expect(() => window.location).toThrow('`cy.location()`')
      expect(() => window.scrollTo(0, 500)).toThrow('cy.window().scrollTo(0, 500)')
      expect(() => window.document).toThrow('`cy.document()`')
      expect(() => window.localStorage).toThrow('Pass it to `cy.stub()` or `cy.spy()`')
    })

    it('leaves names that only apply to another kind of locator undefined', () => {
      expect(Reflect.get(list, 'title')).toBeUndefined()
      expect(Reflect.get(document, 'localStorage')).toBeUndefined()
      expect(Reflect.get(window, '0')).toBeUndefined()
    })

    // Cypress, Bluebird, lodash, chai and JSON probe values for these, and commands shared with the legacy driver read `length` off their subject
    it.each(['then', 'toJSON', 'nodeType', 'length', 'jquery', 'window', 'defaultView', 'host', 'inspect', 'message', 'name', '_isBuffer', '_spreadArray', 'selector'])('reads `%s` without throwing', (name) => {
      for (const locator of [list, document, window]) {
        expect(() => Reflect.get(locator, name)).not.toThrow()
      }

      expect(Reflect.get(list, 'jquery')).toBeUndefined()
    })

    it('keeps the misused names off its JSON and its own keys', () => {
      expect(Object.keys(list)).toEqual(['version', '__cypressLocator', 'steps', 'selector'])
      expect(JSON.parse(JSON.stringify(window))).toEqual({ version: 1, __cypressLocator: 'window', steps: [], path: [], selector: 'window' })
    })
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
