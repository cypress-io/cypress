import { resolveLiveSession } from '../../cypress-sessions'
import { TAP_TARGET, TapSpecsOperation, tapRunSpecOperation } from '@packages/cypress-sessions'
import { querySessionGraphql } from '../session-gql'
import { renderOutcome, renderTapFailure } from '../output'
import { renderWaiting } from '../render/run'
import logger from '../../logger'
import { defineNativeCommand } from './definition'
import type { TapErrorCode, LiveSessionState } from '@packages/cypress-sessions'
import type { TapCliOptions, TapRunCounts } from '../types'
import { posixify } from '../../util'
import { parsePositiveInt } from '../utils'
import { waitForRun } from '../wait-for-run'
import type { WaitedRun } from '../wait-for-run'
import { withUnreadable } from '../session-results'

/**
 * What `cypress tap run` returns: the spec once it is requested, or with `--wait`, its
 * verdict once it has finished.
 */
export interface TapRunResult {
  /** Project-relative path of the requested spec. */
  spec: string
  /**
   * `running` when the spec has been requested, which is not a live run-state — poll
   * `status` for that. With `--wait`, the verdict of the run the request started.
   */
  status: 'running' | 'passed' | 'failed'
  /** With `--wait`, the run the verdict describes, named by its start time; for a spec that failed to build, the time the build failed. */
  startedAt?: string | null
  /** With `--wait`, the number of tests the spec declares. */
  totalTests?: number
  /** With `--wait`, the per-outcome test counts. */
  results?: TapRunCounts
  /** With `--wait`, why the spec could not run, when it failed to build or threw while loading. */
  error?: string
  /**
   * Why the session's plugins process exited, when it has. The spec is still requested, but until
   * the configuration loads again an end-to-end spec fails to build with this as its error, and a
   * component spec may not load at all, since the dev server stops with the process.
   */
  pluginsError?: string
}

const RUN_SPEC_TIMEOUT_MS = 60_000

// The session's runSpec mutation names its failures with its own codes; each maps
// to the tap code whose copy describes it. A code this CLI does not know reads as
// the session failing to start the spec, which is what it observed.
const RUN_SPEC_FAILURES: Record<string, TapErrorCode> = {
  GENERAL_ERROR: 'SPEC_START_FAILED',
  NO_PROJECT: 'NO_PROJECT',
  NO_SPEC_PATTERN_MATCH: 'SPEC_NOT_FOUND',
  SPEC_NOT_FOUND: 'SPEC_NOT_FOUND',
  TESTING_TYPE_NOT_CONFIGURED: 'TESTING_TYPE_NOT_CONFIGURED',
}

const findTargetSpec = async (session: LiveSessionState, relative: string) => {
  const specsData = await querySessionGraphql(session, TapSpecsOperation)
  const wanted = posixify(relative)

  return (specsData.currentProject?.specs ?? []).find((spec) => posixify(spec.relative) === wanted)
}

const pluginsErrorOf = (session: LiveSessionState) => {
  return session.pluginsError ? { pluginsError: session.pluginsError.message } : {}
}

const waitedResult = ({ runState, unreadable, session }: WaitedRun, spec: string, json: boolean | undefined): TapRunResult => {
  // `run` reports the run alone, not the session's spec count or its pin
  const { totalSpecs: _totalSpecs, pinned: _pinned, ...runDetails } = unreadable

  const result: TapRunResult = {
    spec,
    status: runState.state,
    startedAt: runState.startedAt ?? null,
    ...(runState.totalTests !== undefined ? { totalTests: runState.totalTests } : {}),
    ...(runState.results ? { results: runState.results } : {}),
    ...(runState.error ? { error: runState.error } : {}),
    ...pluginsErrorOf(session),
  }

  return withUnreadable(result, runDetails, json)
}

// The options are read before a session is resolved, so a value this command
// cannot use is reported as itself rather than as whatever the search for a
// Cypress to run it against happened to find.
const runSpec = async (options: TapCliOptions, args: { spec: string }, commandOptions: { wait?: string, 'wait-timeout'?: string }): Promise<number> => {
  try {
    const wait = commandOptions.wait === 'true'
    const waitTimeoutMs = commandOptions['wait-timeout'] === undefined ? undefined : parsePositiveInt(commandOptions['wait-timeout'], 'wait-timeout')

    const { session } = await resolveLiveSession({ session: options.session, cwd: process.cwd() })

    const match = await findTargetSpec(session, args.spec)

    if (!match) {
      return await renderTapFailure({ code: 'SPEC_NOT_FOUND', detail: `Looked for "${args.spec}".` })
    }

    const requestedAt = Date.now()
    const { runSpec: result } = await querySessionGraphql(session, tapRunSpecOperation(match.absolute), RUN_SPEC_TIMEOUT_MS)

    if (result?.__typename === 'RunSpecResponse') {
      const spec = posixify(result.spec.relative)

      if (!wait) {
        renderOutcome('run', { spec, status: 'running', ...pluginsErrorOf(session) } satisfies TapRunResult, options.json)

        return 0
      }

      if (!options.json) {
        logger.always(renderWaiting(spec))
      }

      const waited = await waitForRun({
        session,
        spec,
        requestedAt,
        waitTimeoutMs,
        callTimeoutMs: options.timeout,
      })

      renderOutcome('run', waitedResult(waited, spec, options.json), options.json)

      return waited.runState.state === 'passed' ? 0 : 1
    }

    const failure = result?.__typename === 'RunSpecError'
      ? { code: RUN_SPEC_FAILURES[result.code] ?? 'SPEC_START_FAILED', detail: result.detailMessage ?? undefined }
      : { code: 'SPEC_START_FAILED', detail: `The ${TAP_TARGET} returned no result for "${args.spec}".` }

    return await renderTapFailure(failure)
  } catch (err: any) {
    return await renderTapFailure(err)
  }
}

export const runCommand = defineNativeCommand('run', runSpec)
