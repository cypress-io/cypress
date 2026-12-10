import _ from 'lodash'
import type { RemotePageCall, RemotePageCallResult } from '@packages/types'

import $errUtils from '../../../cypress/error_utils'
import type { QueryStep } from '../../../remote/protocol'
import { callPage, createRetriedCall, isRemoteSubject, isWindowLocator, serializeCallback } from '..'
import { fromPageValue, toPageValue } from '../stub_values'

type EvaluateOptions = Partial<Cypress.Loggable & Cypress.Timeoutable> & { args?: unknown }

const isOptions = (value: unknown): value is EvaluateOptions => _.isPlainObject(value)

const DOCUMENT: QueryStep = { type: 'document' }

const toTarget = (subject: unknown): { steps: readonly QueryStep[], subject: RemotePageCall['subject'] } => {
  if (isWindowLocator(subject)) {
    return { steps: [...subject.steps, DOCUMENT], subject: { kind: 'window', path: subject.path } }
  }

  if (isRemoteSubject(subject)) {
    return { steps: subject.steps, subject: { kind: subject.__cypressLocator === 'document' ? 'document' : 'elements' } }
  }

  return $errUtils.throwErrByPath('evaluate.invalid_subject', { errProps: { retry: false } })
}

// Runs a callback in the main world of the AUT, or of the iframe or tab the subject is in, where the app's own objects are, and yields what it returns as JSON
export default (Commands, Cypress) => {
  Commands.addQuery('evaluate', function evaluate (optionsOrFn: unknown, maybeFn?: unknown) {
    const [options, fn] = _.isFunction(optionsOrFn) ? [{}, optionsOrFn] : [optionsOrFn, maybeFn]

    if (!isOptions(options) || !_.isFunction(fn)) {
      return $errUtils.throwErrByPath('evaluate.invalid_argument')
    }

    const { args, log: shouldLog, timeout } = options
    const hasArgs = _.has(options, 'args')
    const source = serializeCallback(fn)
    const isChild = this.hasPreviouslyLinkedCommand()
    const log = Cypress.log({ hidden: shouldLog === false, timeout })
    const retried = createRetriedCall<RemotePageCallResult>('evaluate')

    this.set('timeout', timeout)

    return (subject: unknown) => {
      const target = isChild ? toTarget(subject) : { steps: [DOCUMENT], subject: { kind: 'none' } as const }
      // copied when the call starts, so a change made to `args` after the command was queued still reaches the AUT
      const result = retried(() => callPage(Cypress, target.steps, { source, args: toPageValue(args), hasArgs, subject: target.subject }))

      if (result.kind === 'elements') {
        $errUtils.throwErrByPath('evaluate.returned_elements', { errProps: { retry: false } })
      }

      if (result.kind === 'threw') {
        $errUtils.throwErrByPath('evaluate.callback_threw', { args: result.error })
      }

      const value = result.kind === 'value' ? fromPageValue(result.value) : undefined

      log?.set({
        consoleProps: () => {
          return _.omitBy({ Function: source, Arguments: hasArgs ? args : undefined, Subject: isChild ? String(subject) : undefined, Yielded: value }, _.isUndefined)
        },
      })

      return value
    }
  })
}
