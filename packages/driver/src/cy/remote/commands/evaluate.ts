import _ from 'lodash'
import type { RemotePageCall, RemotePageCallResult } from '@packages/types'

import $errUtils from '../../../cypress/error_utils'
import type { QueryStep } from '../../../remote/protocol'
import { callPage, createRetriedCall, isRemoteSubject, isWindowLocator, serializeCallback } from '..'
import { fromPageValue, toPageValue } from '../stub_values'

type EvaluateOptions = Partial<Cypress.Loggable & Cypress.Timeoutable> & { args?: unknown }

const isOptions = (value: unknown): value is EvaluateOptions => _.isPlainObject(value)

const DOCUMENT: QueryStep = { type: 'document' }

const hasFunction = (value: unknown, seen = new Set<unknown>()): boolean => {
  if (typeof value === 'function') {
    return true
  }

  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return false
  }

  seen.add(value)

  return Object.values(value).some((item) => hasFunction(item, seen))
}

// The frames above the callback's own, as an indented code block: the callback and the function the server builds
// around it are positions in that function, which match nothing in the spec, and Firefox gives them the page's URL.
// V8's `Name: message` first line, which repeats the message, has no URL, so it's dropped too.
const toStackFrames = ({ stack }: { stack?: string }) => {
  const lines = stack?.split('\n').map((line) => line.trim()) ?? []
  const callback = lines.findIndex((line) => line.includes('__cypressCallback'))

  return lines.slice(0, callback === -1 ? undefined : callback).filter((line) => /https?:\/\//.test(line)).slice(0, 10).map((line) => `    ${line}`).join('\n')
}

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

    if (_.has(options, 'timeout') && !_.isFinite(timeout)) {
      $errUtils.throwErrByPath('evaluate.invalid_option_timeout', { args: { timeout } })
    }

    const hasArgs = _.has(options, 'args')
    const source = serializeCallback(fn)
    const isChild = this.hasPreviouslyLinkedCommand()
    const retried = createRetriedCall<RemotePageCallResult>('evaluate', 'evaluate.awaiting_callback')
    const deadline = Date.now() + (timeout ?? Cypress.config('defaultCommandTimeout'))
    let lastSubject: unknown
    let yielded: unknown

    Cypress.log({
      hidden: shouldLog === false,
      timeout,
      consoleProps: () => {
        return _.omitBy({ Function: source, Arguments: hasArgs ? args : undefined, Subject: isChild ? String(lastSubject) : undefined, Yielded: yielded }, _.isUndefined)
      },
    })

    this.set('timeout', timeout)

    return (subject: unknown) => {
      lastSubject = subject
      yielded = undefined

      if (hasFunction(args)) {
        $errUtils.throwErrByPath('experimental_driver.unsupported_argument', { args: { cmd: 'evaluate' }, errProps: { retry: false } })
      }

      const target = isChild ? toTarget(subject) : { steps: [DOCUMENT], subject: { kind: 'none' } as const }
      // copied when the call starts, so a change made to `args` after the command was queued still reaches the AUT
      const result = retried(() => callPage(Cypress, target.steps, { source, args: toPageValue(args), hasArgs, subject: target.subject, timeout: Math.max(deadline - Date.now(), 0) }))

      if (result.kind === 'elements') {
        $errUtils.throwErrByPath('evaluate.returned_elements', { errProps: { retry: false } })
      }

      if (result.kind === 'tooLarge') {
        $errUtils.throwErrByPath('evaluate.result_too_large', { args: { limit: result.limit.toLocaleString('en-US') }, errProps: { retry: false } })
      }

      if (result.kind === 'missingProperty') {
        $errUtils.throwErrByPath('evaluate.missing_property', { args: { path: ['window', ...result.path].join('.'), value: result.value } })
      }

      if (result.kind === 'unreadableProperty') {
        $errUtils.throwErrByPath('evaluate.unreadable_property', { args: { path: ['window', ...result.path].join('.'), message: result.message } })
      }

      if (result.kind === 'threw') {
        $errUtils.throwErrByPath('evaluate.callback_threw', { args: { ...result.error, frames: toStackFrames(result.error) } })
      }

      yielded = result.kind === 'value' ? fromPageValue(result.value) : undefined

      return yielded
    }
  })
}
