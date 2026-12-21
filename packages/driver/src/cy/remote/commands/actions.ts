import _ from 'lodash'

import $errUtils from '../../../cypress/error_utils'
import $actionability from '../../actionability'
import { getCheckArgs } from '../../commands/actions/check'
import { normalizeValues, setUpSelect } from '../../commands/actions/select'
import { createCollectFiles, setUpSelectFile } from '../../commands/actions/selectFile'
import { setUpScrollIntoView, setUpScrollTo } from '../../commands/actions/scroll'
import { setUpTrigger } from '../../commands/actions/trigger'
import { getClearOptions, setUpType } from '../../commands/actions/type'
import { isRemoteSubject } from '..'
import { isDocumentLocator, isWindowLocator } from '../locators'
import type { RemoteSubject } from '../locators'
import {
  remoteBlur,
  remoteBlurWindow,
  remoteCheck,
  remoteClear,
  remoteClick,
  remoteFocus,
  remoteFocusWindow,
  remoteScrollIntoView,
  remoteScrollTo,
  remoteSelect,
  remoteSelectFile,
  remoteSubmit,
  remoteTrigger,
  remoteTriggerOnPage,
  remoteType,
} from '../actions'

const ensureRemoteSubject: (subject: unknown, name: string) => asserts subject is RemoteSubject = (subject, name) => {
  if (!isRemoteSubject(subject)) {
    $errUtils.throwErrByPath('experimental_driver.not_remote_subject', { args: { cmd: name } })
  }
}

const scrollOptions = (options) => _.pick(options, 'axis', 'duration', 'easing')

// the remote action takes the "before" snapshot once it has resolved the subject
const LEAVE_SNAPSHOT = { snapshotBefore: false }

export default (Commands, Cypress, cy, state, config) => {
  const { keyboard } = cy.devices
  const collectFiles = createCollectFiles(Cypress, cy)

  const mouseAction = (eventName: 'click' | 'dblclick' | 'rightclick') => {
    return (subject, positionOrX, y, userOptions = {}) => {
      ensureRemoteSubject(subject, eventName)

      const args = $actionability.getPositionFromArguments(positionOrX, y, userOptions)

      return remoteClick(Cypress, cy, subject, { position: args.position, x: args.x, y: args.y, ...args.options }, eventName)
    }
  }

  Commands.addAll({ prevSubject: 'element' }, {
    click: mouseAction('click'),
    dblclick: mouseAction('dblclick'),
    rightclick: mouseAction('rightclick'),

    check (subject, values, userOptions) {
      ensureRemoteSubject(subject, 'check')

      const { values: checked, options } = getCheckArgs(subject, values, userOptions)

      return remoteCheck(Cypress, cy, 'check', subject, checked, options)
    },

    uncheck (subject, values, userOptions) {
      ensureRemoteSubject(subject, 'uncheck')

      const { values: unchecked, options } = getCheckArgs(subject, values, userOptions)

      return remoteCheck(Cypress, cy, 'uncheck', subject, unchecked, options)
    },

    select (subject, valueOrTextOrIndex, userOptions = {}) {
      ensureRemoteSubject(subject, 'select')

      const { options } = setUpSelect(Cypress, subject, valueOrTextOrIndex, userOptions, LEAVE_SNAPSHOT)

      return remoteSelect(Cypress, cy, subject, normalizeValues(valueOrTextOrIndex), options)
    },

    submit (subject, userOptions = {}) {
      ensureRemoteSubject(subject, 'submit')

      return remoteSubmit(Cypress, cy, subject, _.defaults({}, userOptions, { log: true, $el: subject }))
    },

    scrollIntoView (subject, userOptions = {}) {
      ensureRemoteSubject(subject, 'scrollIntoView')

      const options = setUpScrollIntoView(subject, userOptions, state)

      return remoteScrollIntoView(Cypress, cy, subject, { ...scrollOptions(options), offset: options.offset }, options)
    },

    async selectFile (subject, files, userOptions) {
      ensureRemoteSubject(subject, 'selectFile')

      const options = setUpSelectFile(Cypress, subject, userOptions, LEAVE_SNAPSHOT)
      const filesArray = await collectFiles(files, options)

      // the agent builds the files in the AUT, so their contents cross as base64
      const remoteFiles = filesArray.map(({ contents, fileName, mimeType, lastModified }) => {
        const bytes = ArrayBuffer.isView(contents) ? Cypress.Buffer.from(contents.buffer, contents.byteOffset, contents.byteLength) : Cypress.Buffer.from(contents)

        return { contents: bytes.toString('base64'), fileName, mimeType, lastModified }
      })

      return remoteSelectFile(Cypress, cy, subject, remoteFiles, options.action === 'drag-drop' ? 'drag-drop' : 'select', options)
    },

    type (subject, chars, userOptions = {}) {
      ensureRemoteSubject(subject, 'type')

      const { options, chars: typed } = setUpType(Cypress, state, config, keyboard, subject, chars, userOptions, LEAVE_SNAPSHOT)

      return remoteType(Cypress, cy, subject, typed, options)
    },

    clear (subject, userOptions = {}) {
      ensureRemoteSubject(subject, 'clear')

      return remoteClear(Cypress, cy, subject, getClearOptions(config, userOptions))
    },
  })

  Commands.addAll({ prevSubject: ['element', 'window'] }, {
    focus (subject, userOptions = {}) {
      if (isWindowLocator(subject)) {
        return remoteFocusWindow(Cypress, cy, subject, _.defaults({}, userOptions, { log: true }))
      }

      ensureRemoteSubject(subject, 'focus')

      return remoteFocus(Cypress, cy, subject, _.defaults({}, userOptions, { $el: subject, error: true, log: true, verify: true }))
    },

    blur (subject, userOptions = {}) {
      if (isWindowLocator(subject)) {
        return remoteBlurWindow(Cypress, cy, subject, _.defaults({}, userOptions, { log: true }))
      }

      ensureRemoteSubject(subject, 'blur')

      return remoteBlur(Cypress, cy, subject, _.defaults({}, userOptions, { log: true, force: false }))
    },
  })

  Commands.addAll({ prevSubject: ['element', 'window', 'document'] }, {
    trigger (subject, eventName, positionOrX, y, userOptions = {}) {
      if (isWindowLocator(subject) || isDocumentLocator(subject)) {
        const { options, event } = setUpTrigger(Cypress, config, subject, eventName, positionOrX, y, userOptions)

        return remoteTriggerOnPage(Cypress, cy, subject, eventName, event.options, options)
      }

      ensureRemoteSubject(subject, 'trigger')

      const { options, event } = setUpTrigger(Cypress, config, subject, eventName, positionOrX, y, userOptions, LEAVE_SNAPSHOT)

      return remoteTrigger(Cypress, cy, subject, eventName, event.options, options)
    },
  })

  Commands.addAll({ prevSubject: ['optional', 'element', 'window'] }, {
    scrollTo (subject, xOrPosition, yOrOptions, userOptions = {}) {
      // with no subject or a window locator it scrolls the window
      if (subject != null && !isWindowLocator(subject)) {
        ensureRemoteSubject(subject, 'scrollTo')
      }

      const { options } = setUpScrollTo(Cypress, subject, xOrPosition, yOrOptions, userOptions)

      return remoteScrollTo(Cypress, cy, subject ?? undefined, options.x, options.y, { ...scrollOptions(options), ensureScrollable: options.ensureScrollable }, options)
    },
  })
}
