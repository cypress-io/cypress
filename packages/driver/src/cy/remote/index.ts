import _ from 'lodash'
import $ from 'jquery'
import Promise from 'bluebird'
import { CY_IN_AUT_ERROR_NAME } from '@packages/types'
import type { RemotePageCall, RemotePageCallResult } from '@packages/types'
import $errUtils from '../../cypress/error_utils'
import $stackUtils from '../../cypress/stack_utils'
import type { ICypress } from '../../cypress'
import type { Log } from '../../cypress/log'
import type { AgentContext, AgentError, AgentMethods, AgentResponse, EvaluateArgs, EvaluatedPath, EvaluateResult, EvaluateStep, FrameOwner, QueryStep, RemoteReads, TabUrl } from '../../remote/protocol'
import { fromPageValue, toPageValue } from './stub_values'
import { ElementSnapshot } from './element_snapshot'
import { createRemoteSubject, extendLocator, isRemoteSubject } from './locators'
import type { RemoteSubject } from './locators'

export { isElementSnapshot } from './element_snapshot'

export { isLocator, isRemoteSubject, isWindowLocator } from './locators'

export const isExperimentalDriverEnabled = (Cypress: Pick<ICypress, 'config'>) => Cypress.config('experimentalDriver' as keyof Cypress.Config) === true

// what callAgent uses of Cypress
type AgentCypress = Pick<ICypress, 'config' | 'browser' | 'action' | 'state'> & { automation: (message: string, data: unknown) => PromiseLike<unknown> }

export const getContext = (Cypress: AgentCypress): AgentContext => {
  const test = Cypress.state('test')

  return {
    browser: Cypress.browser,
    isProtocolEnabled: !!Cypress.state('isProtocolEnabled'),
    testAttempt: test ? `${test.id}:${test._currentRetry ?? 0}` : undefined,
    config: {
      visibilityStrategy: Cypress.config('visibilityStrategy'),
      scrollBehavior: Cypress.config('scrollBehavior'),
    },
  }
}

const toError = (agentError: AgentError, timeout?: number) => {
  const err = new Error(agentError.message)

  err.name = agentError.name

  // jQuery's selector engine reports an invalid selector this way, and retrying can't fix it
  const retry = agentError.message.startsWith('Syntax error') ? false : agentError.retry

  _.extend(err, _.omitBy({ retry, type: agentError.type }, _.isUndefined))

  if (agentError.timedOut && timeout !== undefined) {
    const prefix = $errUtils.errByPath('miscellaneous.retry_timed_out', { ms: timeout }).message

    err.message = `${prefix}${err.message}`
  }

  return err
}

// The agent only sees its own frame, so the server runs each segment before a
// frame step in the frame that contains it and the rest in the innermost frame
export const splitAtFrames = (allSteps: readonly QueryStep[]) => {
  const frames: FrameOwner[] = []
  let tab: { url?: TabUrl } | undefined
  let steps: QueryStep[] = []

  for (const step of allSteps) {
    if (step.type === 'tab') {
      tab = { url: step.url }
    } else if (step.type === 'frame') {
      frames.push({ steps, selector: step.selector })
      steps = []
    } else {
      steps.push(step)
    }
  }

  return { tab, frames, steps: steps.length ? steps : [{ type: 'get', selector: 'body' } as const] }
}

const sendToAgent = <T>(Cypress: AgentCypress, method: string, args: { steps?: readonly QueryStep[] }, page?: RemotePageCall, timeout?: number): Promise<T> => {
  let isInAutDocument = false

  return Promise.try(() => {
    const { tab, frames, steps } = splitAtFrames(args.steps ?? [])

    isInAutDocument = !tab && !frames.length

    return Cypress.automation('remote:agent', { method, context: getContext(Cypress), args: { ...args, steps }, frames, tab, page })
  })
  .then((reply) => {
    // Safe because `remote:agent` returns whatever the agent's `call` resolved with, or the page call's result in the same shape
    const response = reply as AgentResponse<T>

    // a tab or an iframe unloading, or a popup closing, doesn't take the AUT's page with it
    if (response.navigating && isInAutDocument) {
      Cypress.action('app:remote:navigation', { event: 'started' })
    }

    if (response.ok) {
      return response.value
    }

    throw toError(response.error, timeout)
  })
}

export const callAgent = <M extends keyof AgentMethods>(Cypress: AgentCypress, method: M, args: Parameters<AgentMethods[M]>[0], timeout?: number): Promise<ReturnType<AgentMethods[M]>> => {
  return sendToAgent(Cypress, method, args, undefined, timeout)
}

// Calls a function in the main world of the document the steps end in, passing it the nodes they find in the agent's world
export const callPage = (Cypress: AgentCypress, steps: readonly QueryStep[], page: RemotePageCall): Promise<RemotePageCallResult> => {
  return sendToAgent(Cypress, 'pageCall', { steps }, page)
}

// Runs a locator's steps in the AUT, for the assertions and the command log to read what they found
export const resolveRemoteSubject = (Cypress: ICypress, locator: RemoteSubject, log?: Log, reads?: RemoteReads) => {
  return callAgent(Cypress, 'resolve', { steps: locator.steps, reads })
  .then(({ elements, querySearch }) => {
    // for the query's onFail, which runs synchronously and can't ask the AUT itself; set on every
    // resolve, so it describes the last search rather than the last one that missed
    Cypress.state('current')?.set('querySearch', querySearch)

    const resolved = new ElementSnapshot(locator, elements, reads)

    log?.set({
      $el: resolved,
      consoleProps: () => {
        return {
          Selector: locator.selector,
          Yielded: resolved.length ? resolved.node : undefined,
          Elements: resolved.length,
        }
      },
    })

    return resolved
  })
}

export const throwUnsupportedOption = (cmd: string, option: string) => {
  $errUtils.throwErrByPath('experimental_driver.unsupported_option', { args: { cmd, option } })
}

// A remote query chains only off nothing or another remote query's subject.
export const extendRemoteSubject = (cmd: string, subject: unknown, step: QueryStep, selector: string) => {
  if (subject === undefined) {
    return createRemoteSubject([step], selector)
  }

  if (isRemoteSubject(subject)) {
    return extendLocator(subject, step, selector)
  }

  return $errUtils.throwErrByPath('experimental_driver.unsupported_subject', { args: { cmd } })
}

// A cy.visit callback runs in the AUT's own window, so it's sent as source and can't close over test values
export const serializeCallback = (fn: (...args: never[]) => unknown) => {
  const source = fn.toString()

  // a method shorthand such as `onLoad (win) {}` is only valid source as an object member
  if (/^(?:async\s+)?(?:function\b|\(|[\w$]+\s*=>)/.test(source)) {
    return source
  }

  return `Object.values({ ${source} })[0]`
}

// What a callback sent to the AUT as source threw, explained when it threw only because it ran there
export const fromSerializedCallbackError = (error: { name?: string, message: string, stack?: string }, callback: string): Error => {
  if (error.name === CY_IN_AUT_ERROR_NAME) {
    return $errUtils.errByPath('experimental_driver.cy_in_serialized_callback', { callback })
  }

  if (error.name === 'ReferenceError') {
    const err = $errUtils.errByPath('experimental_driver.serialized_callback_reference_error', { callback, error: error.message })

    err.name = error.name

    if (error.stack) {
      err.stack = $stackUtils.replacedStack(err, error.stack)
    }

    return err
  }

  return $errUtils.makeErrFromObj(error)
}

// The remote subject a query inside .within() is scoped to, which only a remote subject can be
export const getRemoteWithinSubject = (getSubject: () => unknown, cmd: string) => {
  const within = getSubject()

  if (!isRemoteSubject(within)) {
    return throwUnsupportedOption(cmd, 'within')
  }

  return within
}

// .its(), .invoke() and .evaluate() are synchronous queries that retry, while the AUT answers asynchronously, so each
// attempt starts a call and the query reads what the last finished call returned. A call starts only once a retry
// has seen the last outcome, so a call runs once unless an assertion retries it.
export const createRetriedCall = <T>(cmd: string, awaitingErrPath = 'experimental_driver.awaiting_aut') => {
  let result: { value: T } | undefined
  let error: Error | undefined
  let pending = false
  let unseen = false

  // `start` runs before the call counts as pending, so one that throws fails this attempt rather than leaving
  // every retry waiting on a call that never started
  return (start: () => PromiseLike<T>): T => {
    if (!pending && !unseen) {
      const call = start()

      pending = true

      Promise.resolve(call)
      .then((value) => {
        result = { value }
        error = undefined
      }, (err) => {
        error = err
      })
      .finally(() => {
        pending = false
        unseen = true
      })
    }

    if (!pending) {
      unseen = false
    }

    if (error) {
      throw error
    }

    if (!result) {
      throw $errUtils.cypressErrByPath(awaitingErrPath, { args: { cmd } })
    }

    return result.value
  }
}

// what an evaluate call returned, with the step that finds an element it returned again
interface RemoteEvaluation extends EvaluateResult {
  step: EvaluateStep
}

export const createRemoteEvaluator = (Cypress: AgentCypress, kind: EvaluateArgs['kind'], path: string | number, args: unknown[], multiple: boolean, cmd: string) => {
  const retried = createRetriedCall<RemoteEvaluation>(cmd)

  return (subject: RemoteSubject): RemoteEvaluation => {
    // the agent's isolated world reads the native `document.cookie`, which can hold different cookies from the
    // AUT script's patched one that the page's own code reads. The path is parsed as lodash's `_.get` parses it in
    // the agent, so `cookie[0]` and `['cookie']` start at `cookie` too.
    if (_.last(subject.steps)?.type === 'document' && _.toPath(String(path))[0] === 'cookie') {
      $errUtils.throwErrByPath('experimental_driver.document_cookie', { args: { cmd }, errProps: { retry: false } })
    }

    if (args.some((arg) => typeof arg === 'function')) {
      $errUtils.throwErrByPath('experimental_driver.function_argument', { args: { cmd }, errProps: { retry: false } })
    }

    return retried(() => {
      // copied when the call starts, so the legacy driver never walks the arguments and a change made to them
      // after the command was queued still reaches the AUT
      const step: EvaluateStep = { type: 'evaluate', kind, path: String(path), args: args.map(toPageValue) }

      return callAgent(Cypress, 'evaluate', { steps: subject.steps, kind, path: step.path, args: step.args, multiple })
      .then((value) => ({ ...value, step }))
    })
  }
}

// `{ multiple: true }` yields an array of each item's value
export const mapEvaluateResult = (cmd: 'its' | 'invoke', multiple: boolean, { isArray, results }: EvaluateResult, toValue: (result: EvaluatedPath, index: number) => unknown) => {
  if (multiple && !isArray) {
    $errUtils.throwErrByPath('experimental_driver.multiple_requires_array', { args: { cmd } })
  }

  const values = results.map(toValue)

  return multiple ? values : values[0]
}

// A path the subject lacks was usually written for the other shape: `.its('textContent')` on an array of
// elements, or `.its('0.textContent')` and `.its('length')` on a single element. The hint is added on failure
// rather than when the path is read, so it also reaches a failed assertion on the undefined value.
export const addMissingPathHint = (err: Error, cmd: 'its' | 'invoke', path: string | number, multiple: boolean, subject: RemoteSubject, { isArray, results }: EvaluateResult) => {
  if (multiple || results.every(({ has }) => has)) {
    return
  }

  const missingOnElement = results[0]?.missingOnElement
  const [first, ...rest] = String(path).split('.')
  let hint: string | undefined

  // .invoke() fails with this error itself, while .its() can yield the undefined value to an assertion
  if (missingOnElement !== undefined) {
    hint = cmd === 'its' ? $errUtils.errByPath('experimental_driver.isolated_property', { cmd, path, missing: missingOnElement }).message : undefined
  } else if (_.last(subject.steps)?.type === 'document') {
    return
  } else if (isArray) {
    hint = $errUtils.errByPath('experimental_driver.array_subject', { cmd, prop: path }).message
  } else if (first === 'length') {
    hint = $errUtils.errByPath('experimental_driver.single_element_length', { cmd }).message
  } else if (/^\d+$/.test(first)) {
    hint = $errUtils.errByPath('experimental_driver.single_element_index', { cmd, prop: path, rest: rest.join('.') }).message
  }

  if (hint && !err.message.includes(hint)) {
    $errUtils.modifyErrMsg(err, hint, (message: string, hint: string) => `${message}\n\n${hint}`)
  }
}

// A path that breaks on an element most likely names a jQuery method, from a test written for the legacy driver's
// jQuery subject, or a property the page set on the element in its own world, which the agent's isolated world
// doesn't see
// `element` is how `cy.evaluate()` reaches what the path started from: the array of elements a query found when
// the path indexes into it, as in `.invoke('0.text')` on several elements, or else the element at its position
export const throwMissingOnElement = (cmd: 'its' | 'invoke', path: string | number, args: unknown[], element: string, { missingOnElement, passedOverIndex }: EvaluatedPath) => {
  if (missingOnElement === undefined) {
    return
  }

  // only a method called on the subject's element, as in `.invoke('text')` or `.invoke('0.text')`, was meant for
  // jQuery; a nested one such as `.invoke('form.show')` is the app's
  const parts = _.toPath(path)
  const index = parts.length === 2 && /^\d+$/.test(parts[0]) ? parts[0] : undefined
  const isSubjectMethod = _.last(parts) === missingOnElement && (parts.length === 1 || index !== undefined)
  const keptIndex = passedOverIndex ? undefined : index

  if (cmd === 'invoke' && isSubjectMethod && typeof $.fn[missingOnElement] === 'function') {
    $errUtils.throwErrByPath('experimental_driver.jquery_method', { args: { method: missingOnElement, args, index: keptIndex, target: keptIndex === undefined ? element : `${element}[${keptIndex}]` }, errProps: { retry: false } })
  }

  $errUtils.throwErrByPath('experimental_driver.isolated_property', { args: { cmd, path, missing: missingOnElement } })
}

const isRemoteTag = (value: unknown, tag: string) => _.isPlainObject(value) && Reflect.get(value as object, '__cypressRemote') === tag

const eq = (subject: RemoteSubject, index: number) => extendLocator(subject, { type: 'traversal', method: 'eq', args: [index] }, subject.selector)

// An index path like its(0) on an array of elements yields that element as a locator. Elements the path
// or call returns come back tagged: the subject's own yield the subject, and others yield a locator that
// reruns the path or call to find them, so an .invoke() of a method with side effects runs it again on each
// use. With `multiple`, that locator starts from the element at `index`.
export const fromEvaluatedValue = (subject: RemoteSubject, step: EvaluateStep, multiple: boolean, { value, has }: EvaluatedPath, index: number) => {
  if (/^\d+$/.test(step.path)) {
    return has ? eq(subject, Number(step.path)) : undefined
  }

  if (isRemoteTag(value, 'subject')) {
    return subject
  }

  if (isRemoteTag(value, 'elements')) {
    const selector = `${subject.selector}.${step.path}${step.kind === 'invoke' ? '()' : ''}`

    return extendLocator(multiple ? eq(subject, index) : subject, step, selector)
  }

  return fromPageValue(value)
}
