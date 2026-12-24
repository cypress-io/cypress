import { matches } from '../../../dom/accessibility'
import type { Matcher } from '../../../dom/accessibility'
import type { GetByRoot } from './get_by'

// How cy.getByLabelText decides an element matches, shared with the experimental driver's agent

// Taken from the public option types, so the runtime validation can't drift from them.
export type GetByLabelTextOptions = Partial<Pick<Cypress.GetByLabelTextOptions, 'exact'>>

// Any element can match by its `aria-label`, so every element is a candidate.
export const LABEL_TEXT_SELECTOR = '*'

// The elements a <label> can label: https://html.spec.whatwg.org/multipage/forms.html#category-label
const LABELABLE_SELECTOR = 'button, input, meter, output, progress, select, textarea'

const isElement = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE

const isTreeRoot = (node: Node): node is Document | DocumentFragment => {
  return node.nodeType === Node.DOCUMENT_NODE || node.nodeType === Node.DOCUMENT_FRAGMENT_NODE
}

const byId = (element: Element, id: string): HTMLElement | null => {
  const root = element.getRootNode()

  return isTreeRoot(root) ? root.getElementById(id) : null
}

const hasLabels = (element: Element): element is Element & { labels: NodeListOf<HTMLLabelElement> | null } => 'labels' in element

const hasSelectedOptions = (element: Element): element is Element & { selectedOptions: HTMLCollectionOf<HTMLOptionElement> } => 'selectedOptions' in element

const isTextField = (element: Element): element is HTMLInputElement | HTMLTextAreaElement => {
  return element.localName === 'input' || element.localName === 'textarea'
}

// A label's text, leaving out the controls inside it:
// `<label for="region">Country <select><option>US</option></select></label>` has the text "Country ".
// The browser's name for the #region input includes the select's "US". Leaving it out keeps the
// label's text the same when the user changes the select.
const getOwnLabelText = (node: Node): string => {
  if (!isElement(node)) {
    return node.nodeType === Node.TEXT_NODE ? node.textContent ?? '' : ''
  }

  if (node.matches(LABELABLE_SELECTOR)) {
    return ''
  }

  return Array.from(node.childNodes).map(getOwnLabelText).join('')
}

// The text a label gives the element it labels:
// - a <label>: its own text, leaving out the controls inside it
// - a <select>: what it shows, its selected options joined with spaces, each by its `label`
//   attribute or else its text
// - an <input> or <textarea>: its value
// - anything else: its text, even when it has a `value`, as a <button> or <data> can
const getLabelContent = (element: Element): string => {
  if (element.localName === 'label') {
    return getOwnLabelText(element)
  }

  if (hasSelectedOptions(element)) {
    return Array.from(element.selectedOptions, (option) => option.label).join(' ')
  }

  if (isTextField(element)) {
    return element.value
  }

  return element.textContent ?? ''
}

// `aria-labelledby` takes the place of an element's <label>s, as it does for its accessible name.
// Its ids are looked up in the element's own document or shadow root, so a label outside the
// search scope still counts. When none of them exists, the <label>s are used. The ids are split
// on ASCII whitespace, as the browser splits them, so an id that contains a non-breaking space
// stays whole.
const getLabelElements = (element: Element): Element[] => {
  const ids = element.getAttribute('aria-labelledby')?.split(/[ \t\n\f\r]+/).filter(Boolean) ?? []
  const labelledBy = ids.map((id) => byId(element, id)).filter((el): el is HTMLElement => el !== null)

  if (labelledBy.length) {
    return labelledBy
  }

  // A <label> with `for` labels only the element it names, as the browser has it:
  // `<label for="a">Nickname <input id="b"></label>` labels #a, not #b.
  return hasLabels(element) && element.labels ? Array.from(element.labels) : []
}

// With more than one label, the element matches all of them joined with spaces, each one alone,
// or, with three or more, all but one of them: labels "Start", "Date" give "Start Date", "Start"
// and "Date". These are the candidates Testing Library's queryAllByLabelText tries, the last ones
// in its `labelsFiltered.length > 1` branch:
// https://github.com/testing-library/dom-testing-library/blob/v10.4.0/src/queries/label-text.ts
const getLabelTextCandidates = (texts: string[]): string[] => {
  if (texts.length < 2) {
    return texts
  }

  const allButOne = texts.length > 2 ? texts.map((_, i) => texts.filter((_, j) => j !== i).join(' ')) : []

  return [texts.join(' '), ...texts, ...allButOne]
}

export const matchesLabelText = (element: Element, text: Matcher, { exact = true }: GetByLabelTextOptions) => {
  const isMatch = (content: string | null) => matches(content, element, text, { exact })

  if (isMatch(element.getAttribute('aria-label'))) {
    return true
  }

  const labelTexts = getLabelElements(element).map(getLabelContent).filter(Boolean)

  return getLabelTextCandidates(labelTexts).some(isMatch)
}

export type UnlabelledLabel =
  // a label whose `for` names an element that can't be labelled, such as a <section>
  | { kind: 'non_labelable', tag: string }
  // a label whose `for` names an <input type="hidden">, the one input type that can't be labelled
  | { kind: 'hidden_input' }
  // a label whose `for` names no element, or that has no `for` and no control inside it
  | { kind: 'no_control' }

// The first label with this text that labels nothing, and why, so a query can say why it found nothing
export const findUnlabelledLabel = (roots: GetByRoot[], text: Matcher, { exact = true }: GetByLabelTextOptions): UnlabelledLabel | undefined => {
  for (const root of roots) {
    for (const label of Array.from(root.querySelectorAll('label'))) {
      if (label.control || !matches(getLabelContent(label), label, text, { exact })) {
        continue
      }

      const target = label.htmlFor ? byId(label, label.htmlFor) : null

      if (!target) {
        return { kind: 'no_control' }
      }

      // `type` is checked as a property, not with instanceof, because the element belongs to the AUT's window
      if (target.localName === 'input' && 'type' in target && target.type === 'hidden') {
        return { kind: 'hidden_input' }
      }

      return { kind: 'non_labelable', tag: target.localName }
    }
  }

  return undefined
}
