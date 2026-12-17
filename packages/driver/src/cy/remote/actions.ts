import _ from 'lodash'
import Promise from 'bluebird'
import $errUtils from '../../cypress/error_utils'
import type { $Cy } from '../../cypress/cy'
import type { ICypress } from '../../cypress'
import type { Log } from '../../cypress/log'
import type { ActionOptions, ActionResult, ScrollOptions, SelectFileArgs, TypeOptions } from '../../remote/protocol'
import { callAgent, resolveRemoteSubject } from './index'
import type { ElementSnapshot } from './element_snapshot'
import { extendLocator } from './locators'
import type { DocumentLocator, RemoteSubject, WindowLocator } from './locators'

const ACTION_OPTIONS = ['force', 'position', 'x', 'y', 'scrollBehavior', 'shiftKey'] as const
const TYPE_OPTIONS = ['delay', 'release', 'parseSpecialCharSequences'] as const

// Without a threshold the agent's actionability never sees an element as animating
const toActionOptions = (Cypress: ICypress, options: Record<string, any>): ActionOptions => {
  return {
    ..._.pick(options, ACTION_OPTIONS),
    waitForAnimations: options.waitForAnimations ?? Cypress.config('waitForAnimations'),
    animationDistanceThreshold: options.animationDistanceThreshold ?? Cypress.config('animationDistanceThreshold'),
    ctrlKey: options.ctrlKey || options.controlKey,
    altKey: options.altKey || options.optionKey,
    metaKey: options.metaKey || options.commandKey || options.cmdKey,
  }
}

const toTypeOptions = (Cypress: ICypress, options: Record<string, any>): TypeOptions => {
  return { ...toActionOptions(Cypress, options), ..._.pick(options, TYPE_OPTIONS) }
}

interface RemoteActionArgs {
  Cypress: ICypress
  cy: $Cy
  name: string
  subject: RemoteSubject
  options: Record<string, any>
  log?: Log
  // Takes the log's "before" snapshot once the subject is resolved, so the log carries the
  // resolved elements' Test Replay IDs, which Test Replay reads as it takes the snapshot
  snapshotBefore?: boolean
  // checks the resolved elements before any is acted on
  validate?: (resolved: ElementSnapshot) => void
  // resolves with no result when it skips the element
  perform: (index: number, timeout: number, resolved: ElementSnapshot) => Promise<ActionResult | null>
  // what the command yields, when it isn't the subject
  yields?: RemoteSubject
  consoleProps?: () => Record<string, unknown>
}

// Runs one action per element through the agent, which retries actionability
// itself until `timeout`, then verifies upcoming assertions against freshly
// resolved elements.
const runRemoteAction = ({ Cypress, cy, name, subject, options, log, snapshotBefore, validate, perform, yields = subject, consoleProps }: RemoteActionArgs) => {
  const timeout = options.timeout ?? Cypress.config('defaultCommandTimeout')

  // the agent enforces `timeout`, so the runnable's own timer must not race it
  cy.clearTimeout()

  return resolveRemoteSubject(Cypress, subject)
  .then((resolved) => {
    // highlight what the action acts on now, not what an earlier query found
    log?.set({ $el: resolved })

    if (snapshotBefore) {
      log?.snapshot('before', { next: 'after' })
    }

    if (!resolved.length) {
      $errUtils.throwErrByPath('subject.not_element_empty_subject', {
        onFail: log,
        args: { name, subjectChain: cy.subjectChain() },
      })
    }

    if (['click', 'dblclick', 'rightclick'].includes(name) && options.multiple !== true && resolved.length > 1) {
      $errUtils.throwErrByPath('click.multiple_elements', {
        onFail: log,
        args: { cmd: name, num: resolved.length },
      })
    }

    if (name === 'type' && resolved.length > 1) {
      $errUtils.throwErrByPath('type.multiple_elements', {
        onFail: log,
        args: { num: resolved.length },
      })
    }

    validate?.(resolved)

    return Promise.mapSeries(_.range(resolved.length), (index) => perform(index, timeout, resolved))
    .then((performed) => {
      const results = _.compact(performed)

      log?.set({
        coords: _.last(results)?.coords,
        consoleProps: () => {
          return {
            'Applied To': resolved.node,
            'Elements': resolved.length,
            'Coords': _.map(results, 'coords'),
            ...consoleProps?.(),
          }
        },
      })
    })
  })
  .catch((err) => $errUtils.throwErr(err, { onFail: log }))
  .then(() => {
    const verifyAssertions = () => {
      return cy.verifyUpcomingAssertions(yields, options, {
        onRetry: verifyAssertions,
        // the elements existed when acted on; an action can remove them, or close the tab they're in
        ensureExistenceFor: false,
      })
    }

    return verifyAssertions()
  })
}

const createLog = (Cypress: ICypress, options: Record<string, any>) => {
  return options._log ?? Cypress.log({ hidden: options.log === false, timeout: options.timeout })
}

// the log of an action the legacy driver snapshots before acting, which highlights the subject in
// both, including in a snapshot of an error before it's resolved
const createLogBefore = (Cypress: ICypress, subject: RemoteSubject, options: Record<string, any>) => {
  return createLog(Cypress, options)?.set({ $el: subject })
}

export const remoteClick = (Cypress: ICypress, cy: $Cy, subject: RemoteSubject, options: Record<string, any>, event: 'click' | 'dblclick' | 'rightclick' = 'click') => {
  const log = createLogBefore(Cypress, subject, options)

  return runRemoteAction({
    Cypress,
    cy,
    name: event,
    subject,
    options,
    log,
    snapshotBefore: true,
    perform: (index, timeout) => {
      return callAgent(Cypress, 'click', {
        steps: subject.steps,
        index,
        timeout,
        event,
        options: toActionOptions(Cypress, options),
      }, timeout)
    },
  })
}

export const remoteType = (Cypress: ICypress, cy: $Cy, subject: RemoteSubject, chars: string, options: Record<string, any>) => {
  return runRemoteAction({
    Cypress,
    cy,
    name: 'type',
    subject,
    options,
    log: options._log,
    snapshotBefore: true,
    perform: (index, timeout) => {
      return callAgent(Cypress, 'type', {
        steps: subject.steps,
        index,
        timeout,
        chars,
        options: toTypeOptions(Cypress, options),
      }, timeout)
    },
  })
}

const elementAction = (Cypress: ICypress, cy: $Cy, name: string, subject: RemoteSubject, options: Record<string, any>, args: Omit<RemoteActionArgs, 'Cypress' | 'cy' | 'name' | 'subject' | 'options'>) => {
  return runRemoteAction({ Cypress, cy, name, subject, options, ...args, log: args.log ?? createLog(Cypress, options) })
}

const throwIfMultiple = (resolved: ElementSnapshot, errPath: string, log?: Log) => {
  if (resolved.length > 1) {
    $errUtils.throwErrByPath(errPath, { onFail: log, args: { num: resolved.length } })
  }
}

export const remoteClear = (Cypress: ICypress, cy: $Cy, subject: RemoteSubject, options: Record<string, any>) => {
  return elementAction(Cypress, cy, 'clear', subject, options, {
    perform: (index, timeout) => {
      return callAgent(Cypress, 'type', { steps: subject.steps, index, timeout, chars: '{selectall}{del}', clear: true, options: toTypeOptions(Cypress, options) }, timeout)
    },
  })
}

// validated against the legacy driver's rules from what the agent reports, then clicked like cy.click.
// With values it yields only the elements whose value is one of them.
export const remoteCheck = (Cypress: ICypress, cy: $Cy, type: 'check' | 'uncheck', subject: RemoteSubject, values: unknown[], options: Record<string, any>) => {
  const log = createLogBefore(Cypress, subject, options)
  const unchanged: string[] = []

  return runRemoteAction({
    Cypress,
    cy,
    name: type,
    subject,
    options,
    log,
    snapshotBefore: true,
    yields: values.length ? extendLocator(subject, { type: 'value', values }, subject.selector) : subject,
    consoleProps: () => {
      return unchanged.length ? { Note: unchanged.map((inputType) => `This ${inputType} was already ${type}ed. No operation took place.`).join('\n') } : {}
    },
    perform: (index, timeout, resolved) => {
      const el = resolved.elements[index]
      const inputType = el.attributes.type
      const acceptable = el.tagName === 'input' && (inputType === 'checkbox' || (type === 'check' && inputType === 'radio'))

      if (!acceptable) {
        $errUtils.throwErrByPath('check_uncheck.invalid_element', { onFail: log, args: { node: el.node, word: resolved.length > 1 ? 'contains' : 'is', phrase: type === 'check' ? ' and `:radio`' : '', cmd: type } })
      }

      if (values.length && !values.includes(el.value)) {
        return Promise.resolve(null)
      }

      if (values.length && !el.attributes.value) {
        $errUtils.throwErrByPath('check_uncheck.element_missing_value_attribute', { onFail: log, args: { node: el.node, cmd: type } })
      }

      return callAgent(Cypress, 'check', { steps: subject.steps, index, timeout, command: type, options: toActionOptions(Cypress, options) }, timeout)
      .then((result) => {
        if (!result) {
          unchanged.push(inputType)
        }

        return result
      })
    },
  })
}

// Acts on a window or document, which has no actionability to wait for, as the legacy driver's
// cy.focus, cy.blur and cy.trigger skip it for one
const pageAction = (Cypress: ICypress, cy: $Cy, subject: WindowLocator | DocumentLocator, options: Record<string, any>, act: () => PromiseLike<unknown>) => {
  const log = createLog(Cypress, options)

  return Promise.resolve(act())
  .catch((err) => $errUtils.throwErr(err, { onFail: log }))
  .then(() => subject)
}

export const remoteFocusWindow = (Cypress: ICypress, cy: $Cy, subject: WindowLocator, options: Record<string, any>) => {
  return pageAction(Cypress, cy, subject, options, () => callAgent(Cypress, 'focus', { steps: subject.steps, index: 0, window: true }))
}

export const remoteBlurWindow = (Cypress: ICypress, cy: $Cy, subject: WindowLocator, options: Record<string, any>) => {
  return pageAction(Cypress, cy, subject, options, () => callAgent(Cypress, 'blur', { steps: subject.steps, index: 0, window: true }))
}

export const remoteTriggerOnPage = (Cypress: ICypress, cy: $Cy, subject: WindowLocator | DocumentLocator, eventName: string, eventOptions: Record<string, unknown>, options: Record<string, any>) => {
  const target = subject.__cypressLocator

  return pageAction(Cypress, cy, subject, options, () => {
    return callAgent(Cypress, 'trigger', { steps: subject.steps, index: 0, timeout: 0, eventName, eventOptions, target, options: {} })
  })
}

export const remoteFocus = (Cypress: ICypress, cy: $Cy, subject: RemoteSubject, options: Record<string, any>) => {
  return elementAction(Cypress, cy, 'focus', subject, options, {
    validate: (resolved) => {
      const el = resolved.elements[0]

      if (!el.focusable && el.tagName !== 'body') {
        $errUtils.throwErrByPath('focus.invalid_element', { onFail: options._log, args: { node: el.node } })
      }

      throwIfMultiple(resolved, 'focus.multiple_elements', options._log)
    },
    perform: (index) => callAgent(Cypress, 'focus', { steps: subject.steps, index }).then(() => null),
  })
}

export const remoteBlur = (Cypress: ICypress, cy: $Cy, subject: RemoteSubject, options: Record<string, any>) => {
  return elementAction(Cypress, cy, 'blur', subject, options, {
    validate: (resolved) => {
      throwIfMultiple(resolved, 'blur.multiple_elements', options._log)
    },
    perform: (index, timeout, resolved) => {
      const el = resolved.elements[index]

      if (options.force || el.focused || el.tagName === 'body') {
        return callAgent(Cypress, 'blur', { steps: subject.steps, index }).then(() => null)
      }

      return callAgent(Cypress, 'resolve', { steps: [{ type: 'focused' }] }).then(({ elements }) => {
        if (!elements.length) {
          $errUtils.throwErrByPath('blur.no_focused_element', { onFail: options._log })
        }

        return $errUtils.throwErrByPath('blur.wrong_focused_element', { onFail: options._log, args: { node: elements[0].node } })
      })
    },
  })
}

export const remoteSubmit = (Cypress: ICypress, cy: $Cy, subject: RemoteSubject, options: Record<string, any>) => {
  return elementAction(Cypress, cy, 'submit', subject, options, {
    log: createLogBefore(Cypress, subject, options),
    snapshotBefore: true,
    validate: (resolved) => {
      if (resolved.elements.some((el) => el.tagName !== 'form')) {
        $errUtils.throwErrByPath('submit.not_on_form', { onFail: options._log, args: { node: resolved.node, word: resolved.length > 1 ? 'contains' : 'is' } })
      }

      if (resolved.length > 1) {
        $errUtils.throwErrByPath('submit.multiple_forms', { onFail: options._log, args: { num: resolved.length } })
      }
    },
    perform: (index) => callAgent(Cypress, 'submit', { steps: subject.steps, index }).then(() => null),
  })
}

export const remoteTrigger = (Cypress: ICypress, cy: $Cy, subject: RemoteSubject, eventName: string, eventOptions: Record<string, unknown>, options: Record<string, any>) => {
  return elementAction(Cypress, cy, 'trigger', subject, options, {
    snapshotBefore: true,
    validate: (resolved) => throwIfMultiple(resolved, 'trigger.multiple_elements', options._log),
    perform: (index, timeout) => {
      return callAgent(Cypress, 'trigger', { steps: subject.steps, index, timeout, eventName, eventOptions, options: toActionOptions(Cypress, options) }, timeout)
    },
  })
}

export const remoteSelect = (Cypress: ICypress, cy: $Cy, subject: RemoteSubject, values: (string | number)[], options: Record<string, any>) => {
  return elementAction(Cypress, cy, 'select', subject, options, {
    snapshotBefore: true,
    validate: (resolved) => {
      const el = resolved.elements[0]

      if (el.tagName !== 'select') {
        $errUtils.throwErrByPath('select.invalid_element', { onFail: options._log, args: { node: resolved.node } })
      }

      throwIfMultiple(resolved, 'select.multiple_elements', options._log)

      if (el.attributes.multiple === undefined && values.length > 1) {
        $errUtils.throwErrByPath('select.invalid_multiple', { onFail: options._log })
      }
    },
    perform: (index, timeout) => {
      return callAgent(Cypress, 'select', { steps: subject.steps, index, timeout, values, options: toActionOptions(Cypress, options) }, timeout)
    },
  })
}

export const remoteSelectFile = (Cypress: ICypress, cy: $Cy, subject: RemoteSubject, files: SelectFileArgs['files'], action: SelectFileArgs['action'], options: Record<string, any>) => {
  return elementAction(Cypress, cy, 'selectFile', subject, options, {
    snapshotBefore: true,
    validate: (resolved) => throwIfMultiple(resolved, 'selectFile.multiple_elements', options._log),
    perform: (index, timeout) => {
      return callAgent(Cypress, 'selectFile', { steps: subject.steps, index, timeout, files, action, options: toActionOptions(Cypress, options) }, timeout)
    },
  })
}

export const remoteScrollIntoView = (Cypress: ICypress, cy: $Cy, subject: RemoteSubject, scroll: ScrollOptions, options: Record<string, any>) => {
  return elementAction(Cypress, cy, 'scrollIntoView', subject, options, {
    validate: (resolved) => throwIfMultiple(resolved, 'scrollIntoView.multiple_elements', options._log),
    perform: (index) => callAgent(Cypress, 'scrollIntoView', { steps: subject.steps, index, scroll }).then(() => null),
  })
}

// scrolls the window when the subject is a window locator or there's none
export const remoteScrollTo = (Cypress: ICypress, cy: $Cy, subject: RemoteSubject | WindowLocator | undefined, x: number | string, y: number | string, scroll: ScrollOptions, options: Record<string, any>) => {
  const timeout = options.timeout ?? Cypress.config('defaultCommandTimeout')

  cy.clearTimeout()

  return callAgent(Cypress, 'scrollTo', { steps: subject?.steps ?? [], window: !subject || subject.__cypressLocator === 'window', x, y, timeout, scroll }, timeout)
  .catch((err) => $errUtils.throwErr(err, { onFail: options._log }))
  .then(() => subject ?? null)
}
