import _ from 'lodash'

import $errUtils from '../../../cypress/error_utils'
import $utils from '../../../cypress/utils'
import { resolveShadowDomInclusion } from '../../../cypress/shadow_dom_utils'
import { describeMatcher, isValidMatcher } from '../../../dom/accessibility'
import type { Matcher } from '../../../dom/accessibility'
import { describeScope, explainMiss, findMatches, logQuery, pickOptions, searchScope, validateOptions, yieldMatches } from './get_by'
import type { GetByQuery, GetByRoot, Search } from './get_by'
import { LABEL_TEXT_SELECTOR, findUnlabelledLabel, matchesLabelText } from './label_match'
import type { GetByLabelTextOptions } from './label_match'

export const GET_BY_LABEL_TEXT: GetByQuery<GetByLabelTextOptions> = {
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
}

function validateText (text: unknown): asserts text is Matcher {
  if (!isValidMatcher(text) || (_.isString(text) && _.isBlank(text))) {
    return $errUtils.throwErrByPath('get_by.getByLabelText.invalid_text', {
      args: { matcher: $utils.stringifyActual(text) },
    })
  }
}

export const describeQuery = (text: Matcher, { exact = true }: GetByLabelTextOptions) => {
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

export function setUpGetByLabelText (command, Cypress, cy, text: unknown, userOptions: unknown) {
  validateText(text)
  validateOptions(GET_BY_LABEL_TEXT, userOptions)

  const options = pickOptions(GET_BY_LABEL_TEXT, userOptions)
  const includeShadowDom = resolveShadowDomInclusion(Cypress, userOptions.includeShadowDom)
  const withinSubject = cy.state('withinSubjectChain')
  const log = logQuery(command, Cypress, text, options, userOptions)

  return { text, options, includeShadowDom, withinSubject, log }
}

export default (Commands, Cypress, cy) => {
  Commands.addQuery('getByLabelText', function getByLabelText (textArg: unknown, userOptions: unknown = {}) {
    const { text, options, includeShadowDom, withinSubject, log } = setUpGetByLabelText(this, Cypress, cy, textArg, userOptions)

    // Kept from the most recent attempt so a failure can describe it.
    let lastSearch: Search | undefined

    this.set('onFail', (err) => {
      explainMiss(err, GET_BY_LABEL_TEXT, {
        description: describeQuery(text, options),
        scope: describeScope(lastSearch?.$scope),
        hint: () => getNotFoundHint(lastSearch?.roots ?? [], text, options),
      })
    })

    return (subject) => {
      Cypress.ensure.isType(subject, ['optional', 'element', 'window', 'document'], this.get('name'), cy)
      Cypress.ensure.commandCanCommunicateWithAUT(cy)

      const search = searchScope(cy, subject, withinSubject, includeShadowDom)
      const matched = findMatches(search.roots, LABEL_TEXT_SELECTOR, (element) => matchesLabelText(element, text, options))

      lastSearch = search

      return yieldMatches(this, cy, log, matched, { matcherLabel: 'Label Text', matcher: text, options, search })
    }
  })
}
