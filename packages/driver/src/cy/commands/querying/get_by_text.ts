import _ from 'lodash'

import $errUtils from '../../../cypress/error_utils'
import { describeMatcher, matches } from '../../../dom/accessibility'
import type { Matcher } from '../../../dom/accessibility'
import { addTextQuery } from './get_by'
import type { GetByRoot, TextQuery } from './get_by'
import { TEXT_SELECTOR, matchesText } from './text_match'
import type { GetByTextOptions } from './text_match'

const describeQuery = (text: Matcher, { exact = true }: GetByTextOptions) => {
  if (_.isFunction(text) || _.isRegExp(text)) {
    return `an element with text matching ${describeMatcher(text)}`
  }

  return exact ? `an element with the text ${describeMatcher(text)}` : `an element whose text contains ${describeMatcher(text)}`
}

// The most common miss: the text is there, but split across child elements,
// so no single element's own text matches. `cy.contains()` matches across them.
export const getNotFoundHint = (roots: GetByRoot[], text: Matcher, options: GetByTextOptions) => {
  const { exact = true } = options

  const split = roots.some((root) => {
    return Array.from(root.querySelectorAll(TEXT_SELECTOR)).some((element) => {
      return element.children.length > 0 && matches(element.textContent, element, text, { exact })
    })
  })

  return split ? $errUtils.errByPath('get_by.getByText.split_text_hint').message : undefined
}

export const GET_BY_TEXT: TextQuery<GetByTextOptions> = {
  name: 'getByText',
  docsUrl: 'https://on.cypress.io/getbytext',
  options: {
    exact: 'boolean',
  },
  unsupportedOptionHints: {
    container: 'chaining off that element, as in `cy.get(selector).getByText(text)`, or `.within()`',
    selector: '`.filter()` with that selector',
    ignore: '`.not()` with that selector',
    normalizer: 'a regular expression as the text, such as `/^order placed$/i`',
  },
  matcherLabel: 'Text',
  selector: TEXT_SELECTOR,
  matches: matchesText,
  describeQuery,
  getNotFoundHint,
}

export default (Commands, Cypress, cy) => {
  addTextQuery(Commands, Cypress, cy, GET_BY_TEXT)
}
