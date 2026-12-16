import _ from 'lodash'

import $errUtils from '../../../cypress/error_utils'
import $utils from '../../../cypress/utils'
import { resolveShadowDomInclusion } from '../../../cypress/shadow_dom_utils'
import { describeMatcher, isValidMatcher, matches } from '../../../dom/accessibility'
import type { Matcher } from '../../../dom/accessibility'
import { describeScope, explainMiss, findMatches, logQuery, pickOptions, searchScope, validateOptions, yieldMatches } from './get_by'
import type { GetByQuery, GetByRoot, Search } from './get_by'

// The public option types, so the runtime validation can't drift from them.
type GetByTextOptions = Partial<Pick<Cypress.GetByTextOptions, 'exact'>>

// Text inside these is never shown, so it is never matched, as in Testing Library.
const SELECTOR = '*:not(script):not(style)'

// A button-like <input> shows its value rather than any text content.
const VALUE_AS_TEXT = 'input[type=submit], input[type=button], input[type=reset]'

const GET_BY_TEXT: GetByQuery<GetByTextOptions> = {
  name: 'getByText',
  docsUrl: 'https://on.cypress.io/getbytext',
  options: {
    exact: 'boolean',
  },
  unsupportedOptionHints: {
    selector: '`.filter()` with that selector',
    ignore: '`.not()` with that selector',
    normalizer: 'a function as the text matcher',
  },
}

// An element's own text: its direct text nodes joined, not the text of its
// children. `<button>Save <b>draft</b></button>` has the text "Save ", so a
// query for "Save draft" matches neither element. This is what Testing
// Library's ByText queries match, so migrated tests find the same elements.
const getOwnText = (element: Element): string => {
  if (element.matches(VALUE_AS_TEXT)) {
    return (element as HTMLInputElement).value
  }

  return Array.from(element.childNodes)
  .filter((node) => node.nodeType === Node.TEXT_NODE)
  .map((node) => node.textContent ?? '')
  .join('')
}

function validateText (text: unknown): asserts text is Matcher {
  if (!isValidMatcher(text) || (_.isString(text) && _.isBlank(text))) {
    return $errUtils.throwErrByPath('get_by.getByText.invalid_text', {
      args: { matcher: $utils.stringifyActual(text) },
    })
  }
}

const describeQuery = (text: Matcher, { exact = true }: GetByTextOptions) => {
  if (_.isFunction(text) || _.isRegExp(text)) {
    return `an element with text matching ${describeMatcher(text)}`
  }

  return exact ? `an element with the text ${describeMatcher(text)}` : `an element whose text contains ${describeMatcher(text)}`
}

const matchesText = (element: Element, text: Matcher, { exact = true }: GetByTextOptions) => {
  return matches(getOwnText(element), element, text, { exact })
}

// The most common miss: the text is there, but split across child elements,
// so no single element's own text matches. `cy.contains()` matches across them.
const getNotFoundHint = (roots: GetByRoot[], text: Matcher, options: GetByTextOptions) => {
  const { exact = true } = options

  const split = roots.some((root) => {
    return Array.from(root.querySelectorAll(SELECTOR)).some((element) => {
      return element.children.length > 0 && matches(element.textContent, element, text, { exact })
    })
  })

  return split ? $errUtils.errByPath('get_by.getByText.split_text_hint').message : undefined
}

function setUpGetByText (command, Cypress, cy, text: unknown, userOptions: unknown) {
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
      const matched = findMatches(search.roots, SELECTOR, (element) => matchesText(element, text, options))

      lastSearch = search

      return yieldMatches(this, cy, log, matched, { matcherLabel: 'Text', matcher: text, options, search })
    }
  })
}
