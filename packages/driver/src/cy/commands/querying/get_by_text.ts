import _ from 'lodash'

import $errUtils from '../../../cypress/error_utils'
import $utils from '../../../cypress/utils'
import { resolveShadowDomInclusion } from '../../../cypress/shadow_dom_utils'
import { describeMatcher, isValidMatcher, matches } from '../../../dom/accessibility'
import type { Matcher } from '../../../dom/accessibility'
import { describeScope, explainMiss, findMatches, logQuery, pickOptions, searchScope, validateOptions, yieldMatches } from './get_by'
import type { GetByQuery, GetByRoot, Search } from './get_by'
import { TEXT_SELECTOR, matchesText } from './text_match'
import type { GetByTextOptions } from './text_match'

export const GET_BY_TEXT: GetByQuery<GetByTextOptions> = {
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
}

function validateText (text: unknown): asserts text is Matcher {
  if (!isValidMatcher(text) || (_.isString(text) && _.isBlank(text))) {
    return $errUtils.throwErrByPath('get_by.getByText.invalid_text', {
      args: { matcher: $utils.stringifyActual(text) },
    })
  }
}

export const describeQuery = (text: Matcher, { exact = true }: GetByTextOptions) => {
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

export function setUpGetByText (command, Cypress, cy, text: unknown, userOptions: unknown) {
  validateText(text)
  validateOptions(GET_BY_TEXT, userOptions)

  const options = pickOptions(GET_BY_TEXT, userOptions)
  const includeShadowDom = resolveShadowDomInclusion(Cypress, userOptions.includeShadowDom)
  const withinSubject = cy.state('withinSubjectChain')
  const log = logQuery(command, Cypress, text, options, userOptions)

  return { text, options, includeShadowDom, withinSubject, log }
}

export default (Commands, Cypress, cy) => {
  Commands.addQuery('getByText', function getByText (textArg: unknown, userOptions: unknown = {}) {
    const { text, options, includeShadowDom, withinSubject, log } = setUpGetByText(this, Cypress, cy, textArg, userOptions)

    // Kept from the most recent attempt so a failure can describe it.
    let lastSearch: Search | undefined

    this.set('onFail', (err) => {
      explainMiss(err, GET_BY_TEXT, {
        description: describeQuery(text, options),
        scope: describeScope(lastSearch?.$scope),
        hint: () => getNotFoundHint(lastSearch?.roots ?? [], text, options),
      })
    })

    return (subject) => {
      Cypress.ensure.isType(subject, ['optional', 'element', 'window', 'document'], this.get('name'), cy)
      Cypress.ensure.commandCanCommunicateWithAUT(cy)

      const search = searchScope(cy, subject, withinSubject, includeShadowDom)
      const matched = findMatches(search.roots, TEXT_SELECTOR, (element) => matchesText(element, text, options))

      lastSearch = search

      return yieldMatches(this, cy, log, matched, { matcherLabel: 'Text', matcher: text, options, search })
    }
  })
}
