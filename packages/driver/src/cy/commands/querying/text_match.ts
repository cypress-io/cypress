import { matches } from '../../../dom/accessibility'
import type { Matcher } from '../../../dom/accessibility'

// How cy.getByText decides an element matches, shared with the experimental driver's agent

// The public option types, so the runtime validation can't drift from them.
export type GetByTextOptions = Partial<Pick<Cypress.GetByTextOptions, 'exact'>>

// Text inside these is never shown, so it is never matched, as in Testing Library.
export const TEXT_SELECTOR = '*:not(script):not(style)'

// A button-like <input> shows its value rather than any text content.
const VALUE_AS_TEXT = 'input[type=submit], input[type=button], input[type=reset]'

// An element's own text: its direct text nodes joined, not the text of its
// children. `<button>Save <b>draft</b></button>` has the text "Save ", so a
// query for "Save draft" matches neither element. This is what Testing
// Library's ByText queries match, so migrated tests find the same elements.
const getOwnText = (element: Element): string => {
  if (element.matches(VALUE_AS_TEXT) && 'value' in element) {
    return String(element.value)
  }

  return Array.from(element.childNodes)
  .filter((node) => node.nodeType === Node.TEXT_NODE)
  .map((node) => node.textContent ?? '')
  .join('')
}

export const matchesText = (element: Element, text: Matcher, { exact = true }: GetByTextOptions) => {
  return matches(getOwnText(element), element, text, { exact })
}
