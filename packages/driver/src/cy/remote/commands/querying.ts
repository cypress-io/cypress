import _ from 'lodash'

import $errUtils from '../../../cypress/error_utils'
import { resolveShadowDomInclusion } from '../../../cypress/shadow_dom_utils'
import { setUpContains, setUpGet } from '../../commands/querying/querying'
import type { ContainsOptions, GetOptions } from '../../commands/querying/querying'
import { explainMiss } from '../../commands/querying/get_by'
import type { GetByQuery } from '../../commands/querying/get_by'
import { GET_BY_LABEL_TEXT, describeQuery as describeLabelQuery, setUpGetByLabelText } from '../../commands/querying/get_by_label_text'
import { GET_BY_ROLE, describeQuery as describeRoleQuery, setUpGetByRole } from '../../commands/querying/get_by_role'
import { GET_BY_TEXT, describeQuery as describeTextQuery, setUpGetByText } from '../../commands/querying/get_by_text'
import type { QuerySearch } from '../../../remote/protocol'
import { extendRemoteSubject, getRemoteWithinSubject, isRemoteSubject, throwUnsupportedOption } from '..'

// onFail can't wait on the AUT, so it explains the last search, which resolveRemoteSubject recorded on the command
const explainLastSearch = (command, query: GetByQuery<any>, description: string) => {
  command.set('onFail', (err) => {
    const search: QuerySearch | undefined = command.get('querySearch')

    explainMiss(err, query, { description, scope: search?.scope ?? '', hint: search && (() => search.hint) })
  })
}

export default (Commands, Cypress, cy) => {
  const getWithinSubject = (withinSubject, cmd: string) => getRemoteWithinSubject(() => cy.getSubjectFromChain(withinSubject), cmd)

  Commands.addQuery('get', function get (selector, userOptions: GetOptions = {}) {
    const { aliasQuery } = setUpGet.call(this, Cypress, cy, selector, userOptions)

    if (aliasQuery) {
      return aliasQuery
    }

    if (userOptions.withinSubject !== undefined) {
      throwUnsupportedOption('get', 'within')
    }

    const withinSubject = cy.state('withinSubjectChain')
    const includeShadowDom = resolveShadowDomInclusion(Cypress, userOptions.includeShadowDom)

    return () => {
      if (withinSubject) {
        return extendRemoteSubject('get', getWithinSubject(withinSubject, 'get'), { type: 'traversal', method: 'find', args: [selector], includeShadowDom }, selector)
      }

      return extendRemoteSubject('get', undefined, { type: 'get', selector, includeShadowDom }, selector)
    }
  })

  Commands.addQuery('contains', function contains (filter, text, userOptions: ContainsOptions = {}) {
    // the options can come as the text argument, so they're read from what setUpContains parsed
    const { selector, displayName, getOptions } = setUpContains.call(this, Cypress, cy, filter, text, userOptions)
    const withinSubject = cy.state('withinSubjectChain')
    const includeShadowDom = resolveShadowDomInclusion(Cypress, getOptions.includeShadowDom)

    return (subject) => {
      const scope = subject ?? (withinSubject ? getWithinSubject(withinSubject, 'contains') : undefined)

      return extendRemoteSubject('contains', scope, { type: 'contains', selector, includeShadowDom }, displayName)
    }
  })

  Commands.addQuery('root', function root (options: Partial<Cypress.LogTimeoutOptions> = {}) {
    Cypress.log({ timeout: options.timeout, hidden: options.log === false })

    this.set('timeout', options.timeout)

    const withinSubject = cy.state('withinSubjectChain')

    return () => {
      if (withinSubject) {
        return getWithinSubject(withinSubject, 'root')
      }

      return extendRemoteSubject('root', undefined, { type: 'get', selector: 'html' }, 'root')
    }
  })

  Commands.addQuery('focused', function focused (options: Partial<Cypress.Loggable & Cypress.Timeoutable> = {}) {
    Cypress.log({ timeout: options.timeout, hidden: options.log === false })

    this.set('timeout', options.timeout)

    return () => extendRemoteSubject('focused', undefined, { type: 'focused' }, 'focused')
  })

  // the matching runs in the AUT, so the name has to cross as JSON
  Commands.addQuery('getByRole', function getByRole (roleArg: unknown, userOptions: unknown = {}) {
    const { role, options, includeShadowDom, withinSubject } = setUpGetByRole(this, Cypress, cy, roleArg, userOptions)

    explainLastSearch(this, GET_BY_ROLE, describeRoleQuery(role, options))

    const { name: matcher } = options

    if (typeof matcher === 'function') {
      return $errUtils.throwErrByPath('experimental_driver.unsupported_argument', { args: { cmd: 'getByRole' } })
    }

    const name = _.isRegExp(matcher) ? { source: matcher.source, flags: matcher.flags } : matcher

    return (subject) => {
      const scope = subject ?? (withinSubject ? getWithinSubject(withinSubject, 'getByRole') : undefined)

      return extendRemoteSubject('getByRole', scope, { type: 'role', role, name, hidden: options.hidden, native: options.native, includeShadowDom }, describeRoleQuery(role, options))
    }
  })

  // the matching runs in the AUT, so the text has to cross as JSON
  Commands.addQuery('getByText', function getByText (textArg: unknown, userOptions: unknown = {}) {
    const { text: matcher, options, includeShadowDom, withinSubject } = setUpGetByText(this, Cypress, cy, textArg, userOptions)
    const description = describeTextQuery(matcher, options)

    explainLastSearch(this, GET_BY_TEXT, description)

    if (typeof matcher === 'function') {
      return $errUtils.throwErrByPath('experimental_driver.function_argument', { args: { cmd: 'getByText' } })
    }

    const text = _.isRegExp(matcher) ? { source: matcher.source, flags: matcher.flags } : matcher

    return (subject) => {
      const scope = subject ?? (withinSubject ? getWithinSubject(withinSubject, 'getByText') : undefined)

      return extendRemoteSubject('getByText', scope, { type: 'text', text, exact: options.exact, includeShadowDom }, description)
    }
  })

  // the matching runs in the AUT, so the label text has to cross as JSON
  Commands.addQuery('getByLabelText', function getByLabelText (textArg: unknown, userOptions: unknown = {}) {
    const { text: matcher, options, includeShadowDom, withinSubject } = setUpGetByLabelText(this, Cypress, cy, textArg, userOptions)
    const description = describeLabelQuery(matcher, options)

    explainLastSearch(this, GET_BY_LABEL_TEXT, description)

    if (typeof matcher === 'function') {
      return $errUtils.throwErrByPath('experimental_driver.function_argument', { args: { cmd: 'getByLabelText' } })
    }

    const text = _.isRegExp(matcher) ? { source: matcher.source, flags: matcher.flags } : matcher

    return (subject) => {
      const scope = subject ?? (withinSubject ? getWithinSubject(withinSubject, 'getByLabelText') : undefined)

      return extendRemoteSubject('getByLabelText', scope, { type: 'label', text, exact: options.exact, includeShadowDom }, description)
    }
  })

  Commands.addQuery('tab', function tab (url?: string | RegExp, userOptions: Partial<Cypress.LogTimeoutOptions> = {}) {
    const displayName = url === undefined ? 'a tab' : `a tab matching ${String(url)}`

    if (userOptions.log !== false) {
      Cypress.log({ message: url === undefined ? '' : String(url), timeout: userOptions.timeout })
    }

    this.set('timeout', userOptions.timeout)

    const tabUrl = _.isRegExp(url) ? { source: url.source, flags: url.flags } : url

    return () => extendRemoteSubject('tab', undefined, { type: 'tab', url: tabUrl }, displayName)
  })

  Commands.addQuery('frame', function frame (userOptions: Partial<Cypress.LogTimeoutOptions> = {}) {
    const log = userOptions.log !== false && Cypress.log({ timeout: userOptions.timeout })

    this.set('timeout', userOptions.timeout)

    return (subject) => {
      if (!isRemoteSubject(subject)) {
        $errUtils.throwErrByPath('experimental_driver.unsupported_subject', { onFail: log, args: { cmd: 'frame' } })
      }

      return extendRemoteSubject('frame', subject, { type: 'frame', selector: subject.selector }, `${subject.selector} (frame)`)
    }
  })
}
