import _ from 'lodash'

import $errUtils from '../../../cypress/error_utils'
import { callAgent, extendRemoteSubject } from '..'
import { createWindowLocator } from '../locators'

type Options = Partial<Cypress.Loggable & Cypress.Timeoutable>

// the AUT is cross-origin to the spec, so these yield locators for its window, document and storage
export default (Commands, Cypress) => {
  Commands.addQuery('window', function windowFn (options: Options = {}) {
    this.set('timeout', options.timeout)
    Cypress.log({ hidden: options.log === false, timeout: options.timeout })

    const windowLocator = createWindowLocator()

    return () => windowLocator
  })

  Commands.addQuery('document', function documentFn (options: Options = {}) {
    this.set('timeout', options.timeout)
    Cypress.log({ hidden: options.log === false, timeout: options.timeout })

    return () => extendRemoteSubject('document', undefined, { type: 'document' }, 'document')
  })

  Commands.addAll({
    clearLocalStorage (keys, options: Options = {}) {
      if (_.isPlainObject(keys)) {
        options = keys
        keys = null
      }

      if (keys && !_.isString(keys) && !_.isRegExp(keys)) {
        $errUtils.throwErrByPath('clearLocalStorage.invalid_argument')
      }

      Cypress.log({ hidden: options.log === false, end: true })

      return callAgent(Cypress, 'clearLocalStorage', { steps: [], keys: _.isRegExp(keys) ? { source: keys.source, flags: keys.flags } : keys ?? null })
      .then(() => createWindowLocator([], ['localStorage']))
    },

    origin () {
      return $errUtils.throwErrByPath('experimental_driver.origin_unavailable')
    },
  })
}
