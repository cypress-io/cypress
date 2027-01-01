import type { ClearResult, PinnedView, PinResult, ResolveSelectorResult, TapCommandHook, TapCommandResult, TapReporterHook, TapReporterSpecView, TapReporterStats, TapReporterView } from '@packages/cypress-sessions'
import { throwTapError } from './tap-connection'
import type { TapRunCounts, TapRunState } from './types'

// The session can run a different Cypress version than this CLI, so a result is
// checked before it is read as its contract type. Each guard checks the fields a view
// can't be rendered without. A command row's `state` is left out: a recreated `cy.session`
// row arrives as `warned`, which the contract doesn't list and the views still show.

type UnknownRecord = Record<string, unknown>

// The contract's views, less the labels and counts a renderer has a fallback for

export type ReadableReporterView = Omit<TapReporterView, 'hooks'> & {
  hooks: (Pick<TapReporterHook, 'hookId'> & Partial<TapReporterHook>)[]
}

export type ReadableReporterSpecView = Omit<TapReporterSpecView, 'stats'> & { stats: Partial<TapReporterStats> }

export type ReadableCommandResult = Omit<TapCommandResult, 'hook'> & { hook: Partial<TapCommandHook> }

const isRecord = (value: unknown): value is UnknownRecord => {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const isListOf = (value: unknown, isItem: (item: UnknownRecord) => boolean): boolean => {
  return Array.isArray(value) && value.every((item) => isRecord(item) && isItem(item))
}

const isString = (value: unknown): value is string => typeof value === 'string'

const isNumber = (value: unknown): value is number => typeof value === 'number'

// The contract leaves an absent field out, but the renderers read `null` as absent too
const isOptional = (value: unknown, isType: (value: unknown) => boolean): boolean => value == null || isType(value)

const isOneOf = (value: unknown, options: readonly string[]): boolean => typeof value === 'string' && options.includes(value)

const TEST_STATES = ['passed', 'failed', 'pending', 'skipped']

const isCounts = (value: unknown): value is TapRunCounts => {
  return isRecord(value)
    && TEST_STATES.some((state) => state in value)
    && TEST_STATES.every((state) => isOptional(value[state], isNumber))
}

const isPinnedView = (value: unknown): value is PinnedView => {
  return isRecord(value)
    && isString(value.test)
    && isOptional(value.hookName, isString)
    && isRecord(value.command) && isString(value.command.id)
    && isOptional(value.command.message, isString) && isOptional(value.command.aliases, Array.isArray)
    && isRecord(value.at) && isNumber(value.at.index) && isNumber(value.at.total)
}

const isStartedAt = (value: unknown): value is string | null => value === null || isString(value)

export interface ReadRunState {
  runState: TapRunState
  /** The fields left out of `runState` because their shape isn't the contract's, as the session sent them. */
  unreadable: UnknownRecord
}

/**
 * Reads a `run-state` result, failing only when it doesn't say which spec is selected
 * or how far it got. A detail of another shape, such as `pinned: { row: 3 }`, moves to
 * `unreadable`, so a caller that never uses it still gets its answer.
 */
export const readRunState = (value: unknown): ReadRunState => {
  if (!isRecord(value) || !(value.spec === null || isString(value.spec)) || !(value.state === undefined || isString(value.state))) {
    return throwTapError('PROTOCOL_MISMATCH', 'run-state returned an unrecognizable result.')
  }

  const unreadable: UnknownRecord = {}

  const detail = <T>(name: keyof TapRunState, isType: (field: unknown) => field is T): T | undefined => {
    const field = value[name]

    if (field === undefined || isType(field)) {
      return field
    }

    unreadable[name] = field

    return undefined
  }

  const runState: TapRunState = {
    spec: value.spec,
    state: value.state,
    totalSpecs: detail('totalSpecs', isNumber),
    startedAt: detail('startedAt', isStartedAt),
    totalTests: detail('totalTests', isNumber),
    results: detail('results', isCounts),
    error: detail('error', isString),
    pinned: detail('pinned', isPinnedView),
  }

  return { runState, unreadable }
}

const UNREADABLE_ERROR = 'The session reported an error this version of Cypress can\'t read. Run `cypress tap status --json` to see it.'

// `1765380601204` becomes `'2025-12-10T15:30:01.204Z'`, so the run's line can still say
// when it started. Anything else, including a number past the range a date can hold, gives none.
const startedAtFromMilliseconds = (value: unknown): { startedAt?: string } => {
  const date = new Date(typeof value === 'number' ? value : NaN)

  return Number.isNaN(date.getTime()) ? {} : { startedAt: date.toISOString() }
}

/**
 * Puts a run's unreadable details back into what a command prints: as the session sent
 * them with `--json`, which leaves reading them to the caller. Otherwise only what the
 * run's line can show: a note that there was an error, so a failed run doesn't look like
 * one with no reason, and a start time sent as milliseconds.
 */
export const withUnreadable = <T extends { error?: string, startedAt?: string | null }>(result: T, unreadable: UnknownRecord, json: boolean | undefined): T => {
  if (json) {
    return { ...result, ...unreadable }
  }

  return {
    ...result,
    ...startedAtFromMilliseconds(unreadable.startedAt),
    ...(unreadable.error ? { error: UNREADABLE_ERROR } : {}),
  }
}

export const isResolveSelectorResult = (value: unknown): value is ResolveSelectorResult => {
  return isRecord(value) && isListOf(value.selectors, ({ index, selector }) => isNumber(index) && (selector === null || isString(selector)))
}

export const isReporterView = (value: unknown): value is ReadableReporterView => {
  return isRecord(value)
    && isRecord(value.test) && isString(value.test.id) && isString(value.test.title) && isString(value.test.fullTitle) && isOneOf(value.test.state, TEST_STATES)
    && isListOf(value.hooks, ({ hookId, hookName }) => isString(hookId) && isOptional(hookName, isString))
    && isListOf(value.sessions, ({ name }) => isString(name))
    && isListOf(value.agents, () => true)
    && isListOf(value.routes, () => true)
    && isListOf(value.commands, ({ id }) => isString(id))
    && isOptional(value.error, isRecord)
}

const isSpecTest = ({ id, title, state, attempts }: UnknownRecord): boolean => {
  return isString(id)
    && isString(title)
    && isOneOf(state, TEST_STATES)
    && isOptional(attempts, (list) => isListOf(list, (attempt) => isNumber(attempt.attempt) && isOneOf(attempt.state, TEST_STATES)))
}

export const isReporterSpecView = (value: unknown): value is ReadableReporterSpecView => {
  return isRecord(value)
    && isCounts(value.stats)
    && isListOf(value.tests, isSpecTest)
    && isListOf(value.suites, ({ title, tests }) => isString(title) && isListOf(tests, isSpecTest))
}

export const isCommandResult = (value: unknown): value is ReadableCommandResult => {
  return isRecord(value)
    && isRecord(value.hook) && isOptional(value.hook.hookId, isString) && isOptional(value.hook.hookName, isString)
    && isListOf(value.snapshots, ({ index }) => isNumber(index))
    && isOptional(value.consoleProps, isRecord)
}

export const isPinResult = (value: unknown): value is PinResult | ClearResult => {
  return isRecord(value) && ('pinned' in value ? isPinnedView(value.pinned) : typeof value.cleared === 'boolean')
}
