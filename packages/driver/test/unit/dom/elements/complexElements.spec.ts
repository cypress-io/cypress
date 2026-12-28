import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import _ from '../../../../src/config/lodash'
import { canReceiveFocus, canSetSelectionRangeElement, getFirstFixedOrStickyPositionParent } from '../../../../src/dom/elements/complexElements'

describe('dom/elements/complexElements', () => {
  // jQuery's patched `matchesSelector` calls the `_` global, which Cypress sets in the browser
  beforeAll(() => {
    vi.stubGlobal('_', _)
  })

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  describe('canSetSelectionRangeElement', () => {
    afterEach(() => {
      document.body.innerHTML = ''
    })

    const createInput = (type: string, value: string) => {
      const input = document.createElement('input')

      input.setAttribute('type', type)
      input.value = value
      document.body.appendChild(input)

      return input
    }

    it.each([
      ['text', 'Jane Doe'],
      ['search', 'wireless headphones'],
      ['url', 'https://www.example.com/profile/jane-doe'],
      ['tel', '+1 555 010 0199'],
      ['password', 'c0rrect-h0rse-battery'],
      // the type property is lowercase whatever the attribute's case
      ['TEXT', 'Jane Doe'],
      ['URL', 'https://www.example.com/profile/jane-doe'],
    ])('returns true for input[type=%s]', (type, value) => {
      expect(canSetSelectionRangeElement(createInput(type, value))).toBe(true)
    })

    it.each([
      ['email', 'jane.doe@example.com'],
      ['number', '42'],
      ['date', '2024-01-02'],
      ['checkbox', 'on'],
    ])('returns false for input[type=%s]', (type, value) => {
      expect(canSetSelectionRangeElement(createInput(type, value))).toBe(false)
    })

    it('returns true for textarea', () => {
      const textarea = document.createElement('textarea')

      textarea.value = 'Shipping notes for Jane Doe'
      document.body.appendChild(textarea)

      expect(canSetSelectionRangeElement(textarea)).toBe(true)
    })

    it('returns false for non-input elements', () => {
      const div = document.createElement('div')

      document.body.appendChild(div)

      expect(canSetSelectionRangeElement(div)).toBe(false)
    })
  })

  describe('canReceiveFocus', () => {
    // jsdom doesn't implement `isContentEditable`, and the driver throws when
    // it can't read it. Report every element as not editable, so these tests
    // cover only the focusable selectors. The `.type()` specs cover editable
    // elements in a real browser.
    beforeAll(() => {
      Object.defineProperty(HTMLElement.prototype, 'isContentEditable', {
        configurable: true,
        get: () => false,
      })
    })

    afterAll(() => {
      Reflect.deleteProperty(HTMLElement.prototype, 'isContentEditable')
    })

    afterEach(() => {
      document.body.innerHTML = ''
    })

    const render = (html: string) => {
      document.body.innerHTML = html

      return document.body.firstElementChild as HTMLElement
    }

    it.each([
      ['an input', '<input name="full-name">'],
      ['a select', '<select name="country"><option>Canada</option></select>'],
      ['a textarea', '<textarea name="shipping-notes"></textarea>'],
      ['a button', '<button type="submit">Place order</button>'],
      ['a link with an href', '<a href="https://www.example.com/orders/1042">Order 1042</a>'],
      ['an element with a tabindex', '<div role="combobox" tabindex="0">Choose a size</div>'],
      ['an element with a negative tabindex', '<div role="dialog" tabindex="-1">Confirm your order</div>'],
    ])('returns true for %s', (_description, html) => {
      expect(canReceiveFocus(render(html))).toBe(true)
    })

    it.each([
      ['a disabled input', '<input name="full-name" disabled>'],
      ['a disabled button', '<button type="submit" disabled>Place order</button>'],
      ['a link without an href', '<a>Order 1042</a>'],
      ['a plain div', '<div>Signed by Jane Doe</div>'],
      ['a contenteditable="false" element', '<div contenteditable="false">Signed by Jane Doe</div>'],
    ])('returns false for %s', (_description, html) => {
      expect(canReceiveFocus(render(html))).toBe(false)
    })
  })

  describe('getFirstFixedOrStickyPositionParent', () => {
    beforeEach(() => {
      document.body.innerHTML = '<div id="outer"><div id="parent"><span id="child"></span></div></div>'
    })

    const setPosition = (id: string, position: string) => {
      document.getElementById(id)!.style.position = position
    }

    const getParentId = () => getFirstFixedOrStickyPositionParent(document.getElementById('child'))?.attr('id')

    it.each(['fixed', 'sticky', '-webkit-sticky'])('finds an ancestor with position %s', (position) => {
      setPosition('parent', position)

      expect(getParentId()).toBe('parent')
    })

    it('returns the element itself when it is fixed', () => {
      setPosition('child', 'fixed')

      expect(getParentId()).toBe('child')
    })

    it('finds the closest of several fixed or sticky ancestors', () => {
      setPosition('outer', 'fixed')
      setPosition('parent', 'sticky')

      expect(getParentId()).toBe('parent')
    })

    it.each(['absolute', 'relative', 'static'])('ignores an ancestor with position %s', (position) => {
      setPosition('parent', position)

      expect(getParentId()).toBeUndefined()
    })
  })
})
