import _ from 'lodash'

import $errUtils from '../../../cypress/error_utils'
import { describeMatcher } from '../../../dom/accessibility'
import type { Matcher } from '../../../dom/accessibility'
import { addTextQuery } from './get_by'
import type { GetByRoot, TextQuery } from './get_by'
import { LABEL_TEXT_SELECTOR, findUnlabelledLabel, matchesLabelText } from './label_match'
import type { GetByLabelTextOptions } from './label_match'

const describeQuery = (text: Matcher, { exact = true }: GetByLabelTextOptions) => {
  if (_.isFunction(text) || _.isRegExp(text)) {
    return `an element with a label matching ${describeMatcher(text)}`
  }

  return exact ? `an element with the label ${describeMatcher(text)}` : `an element with a label containing ${describeMatcher(text)}`
}

export const getNotFoundHint = (roots: GetByRoot[], text: Matcher, options: GetByLabelTextOptions) => {
  const unlabelled = findUnlabelledLabel(roots, text, options)

  if (!unlabelled) {
    return undefined
  }

  switch (unlabelled.kind) {
    case 'non_labelable':
      return $errUtils.errByPath('get_by.getByLabelText.non_labelable_hint', { tag: unlabelled.tag }).message
    case 'hidden_input':
      return $errUtils.errByPath('get_by.getByLabelText.hidden_input_hint').message
    default:
      return $errUtils.errByPath('get_by.getByLabelText.no_control_hint').message
  }
}

export const GET_BY_LABEL_TEXT: TextQuery<GetByLabelTextOptions> = {
  name: 'getByLabelText',
  docsUrl: 'https://on.cypress.io/getbylabeltext',
  options: {
    exact: 'boolean',
  },
  unsupportedOptionHints: {
    selector: '`.filter()` with that selector',
    container: 'chaining off that element, as in `cy.get(selector).getByLabelText(text)`, or `.within()`',
    normalizer: 'a regular expression as the label text, such as `/^full name$/i`',
  },
  matcherLabel: 'Label Text',
  selector: LABEL_TEXT_SELECTOR,
  matches: matchesLabelText,
  describeQuery,
  getNotFoundHint,
}

export default (Commands, Cypress, cy) => {
  addTextQuery(Commands, Cypress, cy, GET_BY_LABEL_TEXT)
}
