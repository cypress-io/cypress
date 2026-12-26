import { hasBrowserAttached, isTapError, resolveLiveSession, findStartingSession } from '../../cypress-sessions'
import { withTapConnection, validateExecResult } from '../tap-connection'
import { renderOutcome, renderTapFailure } from '../output'
import { TAP_EXEC_METHOD } from '@packages/cypress-sessions'
import { readRunState } from '../session-results'
import { defineNativeCommand } from './definition'
import type { TapCliOptions, TapRunState, TapStatus } from '../types'

// The ways a session can fail to resolve that are lifecycle stages `status`
// reports rather than failures it exits on; anything else really did fail — a
// browser tap cannot drive is not a stage polling can outlast, so it is absent.
// A named `--session` that has gone is one of them, so a poller watching one pid
// keeps reading `not connected` after it exits rather than starting to error.
const NOT_CONNECTED_CODES: ReadonlySet<string> = new Set(['NO_SESSION', 'PROJECT_NOT_LOADED', 'SESSION_NOT_FOUND', 'STALE_SESSION'])

const mergeRunState = (base: TapStatus, runState: TapRunState): TapStatus => {
  const pinned = runState.pinned ? { pinned: runState.pinned } : {}

  if (runState.state === undefined) {
    return { ...base, status: 'spec not selected', totalSpecs: runState.totalSpecs, ...pinned }
  }

  return {
    ...base,
    status: runState.state,
    totalSpecs: runState.totalSpecs,
    ...(runState.spec !== null ? { spec: runState.spec } : {}),
    startedAt: runState.startedAt ?? null,
    totalTests: runState.totalTests,
    results: runState.results,
    ...(runState.error ? { error: runState.error } : {}),
    ...pinned,
  }
}

// A project that could not load never starts a session, so it would otherwise read
// as `not connected` for as long as it stays broken.
const notConnectedStatus = async (options: TapCliOptions): Promise<TapStatus> => {
  const starting = await findStartingSession({ session: options.session, cwd: process.cwd() })

  if (!starting?.loadError) {
    return { status: 'not connected' }
  }

  return {
    status: 'error',
    pid: starting.pid,
    projectRoot: starting.projectRoot,
    testingType: starting.testingType,
    error: starting.loadError.message,
  }
}

const reportStatus = async (options: TapCliOptions): Promise<number> => {
  let selection

  try {
    selection = await resolveLiveSession({ session: options.session, cwd: process.cwd() }, { allowLoadError: true })
  } catch (err) {
    // No live session is a status a poller waits on, not a failure.
    if (isTapError(err) && NOT_CONNECTED_CODES.has(err.code)) {
      renderOutcome('status', await notConnectedStatus(options), options.json)

      return 0
    }

    throw err
  }

  const { session } = selection

  // The project broke after it started, such as an edit that made its configuration throw.
  // Whatever the browser shows ran under the configuration that is gone.
  if (session.loadError) {
    renderOutcome('status', {
      status: 'error',
      pid: session.pid,
      projectRoot: session.projectRoot,
      testingType: session.testingType,
      error: session.loadError.message,
    }, options.json)

    return 0
  }

  const browserAttached = hasBrowserAttached(session)

  const base: TapStatus = {
    status: 'browser not selected',
    pid: session.pid,
    projectRoot: session.projectRoot,
    testingType: session.testingType,
    browserAttached,
    browserName: session.browserName,
    ...(session.pluginsError ? { pluginsError: session.pluginsError.message } : {}),
  }

  if (!browserAttached) {
    renderOutcome('status', base, options.json)

    return 0
  }

  try {
    const outcome = await withTapConnection(session, async (connection) => {
      return validateExecResult(await connection.call(TAP_EXEC_METHOD, ['run-state', {}, {}]))
    }, options.timeout)

    if ('error' in outcome) {
      return await renderTapFailure(outcome.error)
    }

    const { runState, unreadable } = readRunState(outcome.result)
    const status = mergeRunState(base, runState)

    // `--json` still prints what the session sent for a field the human view can't show
    renderOutcome('status', options.json ? { ...status, ...unreadable } : status, options.json)

    return 0
  } catch (err: any) {
    // A degraded session reached this far (e.g. an unresponsive renderer); the
    // earlier catch only covers sessions that never resolved.
    return await renderTapFailure(err)
  }
}

export const statusCommand = defineNativeCommand('status', reportStatus)
