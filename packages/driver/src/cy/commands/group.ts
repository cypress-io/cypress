import _ from 'lodash'

import $errUtils from '../../cypress/error_utils'
import logGroup from '../logGroup'

type GroupCallback = () => unknown

export default (Commands, Cypress, cy) => {
  Commands.addAll({
    group (label: string, optionsOrFn?: Partial<Cypress.GroupOptions> | GroupCallback, fn?: GroupCallback) {
      let userOptions: Partial<Cypress.GroupOptions> = {}
      let callback = fn

      if (typeof optionsOrFn === 'function') {
        callback ??= optionsOrFn
      } else if (optionsOrFn) {
        userOptions = optionsOrFn
      }

      if (!_.isString(label)) {
        $errUtils.throwErrByPath('group.invalid_label', { args: { label } })
      }

      if (typeof callback !== 'function') {
        return $errUtils.throwErrByPath('group.invalid_fn')
      }

      // an empty displayName shows the label alone, with no "group" before it
      const options = _.defaults({}, userOptions, { log: true, collapsed: false, displayName: '' })

      const groupConfig: Cypress.LogGroup.Config = {
        name: 'group',
        displayName: options.displayName,
        message: label,
        type: 'parent',
        log: options.log,
        defaultCollapsedState: options.collapsed ? 'closed' : 'open',
        consoleProps: options.consoleProps,
        // the group command itself finishes before the commands it groups run,
        // so the log is ended by logGroup once the last of them has
        autoEnd: false,
      }

      return logGroup(Cypress, groupConfig, (log) => {
        if (log) {
          cy.on('command:failed', (command, err) => {
            if (!log.get('ended')) {
              log.error(err)
            }
          })
        }

        return callback()
      })
    },
  })
}
