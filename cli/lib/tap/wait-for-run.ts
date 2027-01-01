import Debug from 'debug'

import { hasBrowserAttached, resolveLiveSession } from '../cypress-sessions'
import type { LiveSessionState } from '../cypress-sessions'
import { isTapError, TAP_EXEC_METHOD, TapError } from '@packages/cypress-sessions'
import { validateExecResult, withTapConnection } from './tap-connection'
import type { TapConnection } from './tap-connection'
import { readRunState } from './session-results'
import type { ReadRunState } from './session-results'
import type { TapRunState } from './types'
import { posixify } from '../util'

const debug = Debug('cypress:cli:tap')

/**
 * How often the run is read: every second for the first minute, so a short spec
 * reports as soon as it finishes, then every few seconds, since a spec that has
 * already run that long is not waited on to the second.
 */
export const WAIT_POLL_INTERVAL_MS = 1_000

export const WAIT_SLOW_POLL_INTERVAL_MS = 5_000

export const WAIT_SLOW_POLL_AFTER_MS = 60_000

/**
 * How long the runner page may stay unreadable before the wait gives up on it. A
 * browser Cypress is still launching, or a runner page reloading onto the spec,
 * answers nothing for a while, and the same budget covers a launch in `run` itself.
 */
export const WAIT_SETTLE_LIMIT_MS = 60_000

/**
 * How long the runner page may keep answering without the requested spec starting.
 * A spec that is building or running reports as such, so a page that shows neither
 * for this long never received the request. Time the page spends unreadable does not
 * count, since it shows nothing either way.
 */
export const WAIT_START_LIMIT_MS = 60_000

/**
 * How long past --wait-timeout a read may still answer. The last read is made at the
 * deadline itself, so without this its verdict would always lose to the timeout.
 */
export const WAIT_FINAL_READ_GRACE_MS = 2_000

// The failures a page that is still launching or reloading answers with. Any other
// failure, such as the session exiting, ends the wait at once.
const SETTLING_CODES: ReadonlySet<string> = new Set(['NO_BROWSER_ATTACHED', 'BINDING_NOT_FOUND', 'CDP_UNREACHABLE', 'STALE_HANDLE', 'RENDERER_UNRESPONSIVE'])

const isSettling = (err: unknown): boolean => isTapError(err) && SETTLING_CODES.has(err.code)

export interface WaitForRunOptions {
  /** The session the spec was requested from, followed by pid. */
  session: LiveSessionState
  /** The requested spec, project-relative. */
  spec: string
  /** When the spec was requested, in epoch milliseconds. */
  requestedAt: number
  /** The longest to wait for a verdict, in milliseconds; unbounded when absent. */
  waitTimeoutMs?: number
  /** How long to wait on any single read of the session. */
  callTimeoutMs?: number
}

export interface WaitedRun {
  runState: TapRunState & { state: 'passed' | 'failed' }
  /** The finished run's details this CLI could not read, as the session sent them. */
  unreadable: ReadRunState['unreadable']
  /** The session as read once the run finished, so the result reports a plugins error raised during the run. */
  session: LiveSessionState
}

/** Where the session's selected spec is in its run, read over a connection already open to its runner page. */
const readRunStateOn = async (connection: TapConnection): Promise<ReadRunState> => {
  const outcome = validateExecResult(await connection.call(TAP_EXEC_METHOD, ['run-state', {}, {}]))

  if ('error' in outcome) {
    throw TapError.fromPayload(outcome.error)
  }

  return readRunState(outcome.result)
}

const isVerdict = (runState: TapRunState): runState is WaitedRun['runState'] => {
  return runState.state === 'passed' || runState.state === 'failed'
}

/**
 * Whether a state belongs to an attempt made after the request rather than to one
 * still on screen from before it. A run is named by when it started, and a build
 * that failed by when it failed, both on the same machine's clock as `requestedAt`.
 */
const startedAfterRequest = (runState: TapRunState, options: WaitForRunOptions): boolean => {
  const startedAt = runState.startedAt ? Date.parse(runState.startedAt) : NaN

  return startedAt >= options.requestedAt
}

const hasStartTime = (runState: TapRunState): boolean => !Number.isNaN(Date.parse(runState.startedAt ?? ''))

/**
 * Polls the session until the requested spec reaches a verdict. A rerun of the same
 * spec, such as one a save starts, is followed to its own verdict; a switch to any
 * other spec after the runner showed the requested one ends the wait as interrupted.
 *
 * One connection serves every read. The session is looked up again only when that
 * connection fails, which is also how a session that exited is noticed: its browser
 * goes with it, and the lookup that follows finds nothing to reconnect to.
 */
export const waitForRun = async (options: WaitForRunOptions): Promise<WaitedRun> => {
  const wanted = posixify(options.spec)
  const startedWaiting = Date.now()
  const deadline = options.waitTimeoutMs === undefined ? Infinity : startedWaiting + options.waitTimeoutMs

  let seenInProgress = false
  let seenWanted = false
  let lastState: string | undefined
  let settlingSince: number | undefined
  let noSpecSince: number | undefined

  // The start limit counts only time the page answered: each stretch of answered reads
  // is added up once a read fails, and the current one runs from its first read.
  let answeredMs = 0
  let answeringSince: number | undefined
  let lastAnsweredAt: number | undefined

  const stopAnswering = (): void => {
    if (answeringSince !== undefined && lastAnsweredAt !== undefined) {
      answeredMs += lastAnsweredAt - answeringSince
    }

    answeringSince = undefined
  }

  // Returns the verdict once the requested run has one, and undefined until then.
  const inspect = (runState: TapRunState): WaitedRun['runState'] | undefined => {
    const spec = runState.spec === null ? null : posixify(runState.spec)

    lastAnsweredAt = Date.now()
    answeringSince ??= lastAnsweredAt

    // The runner page reloading onto the spec, as it does on a save, has no spec
    // selected for a moment, so only one that stays deselected ends the wait.
    if (spec === null && seenInProgress) {
      noSpecSince ??= Date.now()

      if (Date.now() - noSpecSince >= WAIT_SETTLE_LIMIT_MS) {
        throw new TapError('RUN_INTERRUPTED', { detail: 'No spec is selected any more.' })
      }

      return undefined
    }

    noSpecSince = undefined

    // `run` returns before the runner navigates, so until it shows the requested spec,
    // another one is the spec selected before the request, which can still start or
    // fail to build. Once the requested spec was shown, another one replaced it.
    if (spec !== wanted) {
      if (spec !== null && (seenInProgress || (seenWanted && startedAfterRequest(runState, options)))) {
        throw new TapError('RUN_INTERRUPTED', { detail: `Cypress is now on "${spec}".` })
      }

      return notStarted(spec)
    }

    seenWanted = true

    // A run of this spec already under way when the request came in is not the
    // requested one, so it neither counts as that run starting nor holds off the
    // start limit.
    if (runState.state === 'loading' || runState.state === 'running') {
      if (hasStartTime(runState) && !startedAfterRequest(runState, options)) {
        return notStarted(spec)
      }

      seenInProgress = true
      lastState = runState.state

      return undefined
    }

    // A verdict whose time cannot be read can't be told apart from an older one, so
    // it counts only once this run was seen in progress, rather than never.
    if (isVerdict(runState) && (startedAfterRequest(runState, options) || (seenInProgress && !hasStartTime(runState)))) {
      return runState
    }

    return seenInProgress ? undefined : notStarted(spec)
  }

  // Fails once the page has answered for the start limit without the requested spec
  // starting, naming the spec Cypress is on instead when it is another one.
  const notStarted = (shown: string | null): undefined => {
    const answeredFor = answeredMs + (answeringSince === undefined ? 0 : Date.now() - answeringSince)

    if (answeredFor < WAIT_START_LIMIT_MS) {
      return undefined
    }

    const instead = shown === null || shown === wanted ? '' : `; Cypress is on "${shown}"`

    throw new TapError('SPEC_START_FAILED', { detail: `"${wanted}" had not started after ${WAIT_START_LIMIT_MS / 1000}s${instead}.` })
  }

  const timedOut = (): TapError => {
    return new TapError('WAIT_TIMED_OUT', {
      detail: `Waited ${options.waitTimeoutMs}ms for "${wanted}"${lastState ? `, which was last ${lastState}` : ', which had not started'}.`,
    })
  }

  // Waits for the next read, or throws once the deadline has passed. The last wait
  // is cut short so the final read lands on the deadline rather than after it.
  const nextPoll = async (): Promise<void> => {
    const now = Date.now()

    if (now >= deadline) {
      throw timedOut()
    }

    const interval = now - startedWaiting < WAIT_SLOW_POLL_AFTER_MS ? WAIT_POLL_INTERVAL_MS : WAIT_SLOW_POLL_INTERVAL_MS

    await new Promise((resolve) => setTimeout(resolve, Math.min(interval, deadline - now)))
  }

  let expiryTimer: ReturnType<typeof setTimeout> | undefined

  // Once a verdict is in hand nothing can time the wait out, not even closing the
  // connection it was read over.
  const disarmExpiry = (): void => clearTimeout(expiryTimer)

  // A read that hangs is bounded by the per-read timeout, which can be longer than
  // what is left of --wait-timeout, so the deadline is enforced around it too.
  const beforeDeadline = async <T>(work: Promise<T>): Promise<T> => {
    if (deadline === Infinity) {
      return work
    }

    // The read left behind still settles later; its failure is no longer anyone's to report.
    work.catch(() => {})

    const expiry = new Promise<never>((_resolve, reject) => {
      expiryTimer = setTimeout(() => reject(timedOut()), Math.max(deadline - Date.now(), 0) + WAIT_FINAL_READ_GRACE_MS)
    })

    try {
      return await Promise.race([work, expiry])
    } finally {
      disarmExpiry()
    }
  }

  while (true) {
    const { session } = await resolveLiveSession({ session: options.session.pid, cwd: process.cwd() })

    try {
      if (!hasBrowserAttached(session)) {
        throw new TapError('NO_BROWSER_ATTACHED')
      }

      const finished = await beforeDeadline(withTapConnection(session, async (connection) => {
        while (true) {
          const { runState, unreadable } = await readRunStateOn(connection)
          const verdict = inspect(runState)

          settlingSince = undefined

          if (verdict) {
            disarmExpiry()

            return { runState: verdict, unreadable }
          }

          await nextPoll()
        }
      }, options.callTimeoutMs))

      return { ...finished, session: await latestSession(options.session.pid, session) }
    } catch (err) {
      if (!isSettling(err)) {
        throw err
      }

      settlingSince ??= Date.now()
      stopAnswering()

      debug('run-state unreadable while waiting on %s: %o', wanted, err)

      if (Date.now() - settlingSince >= WAIT_SETTLE_LIMIT_MS) {
        throw err
      }
    }

    await nextPoll()
  }
}

// The plugins process can exit during the run, which only a fresh lookup shows. The
// verdict is already in hand, so a session that exits right after it still reports it.
const latestSession = async (pid: number, fallback: LiveSessionState): Promise<LiveSessionState> => {
  try {
    return (await resolveLiveSession({ session: pid, cwd: process.cwd() })).session
  } catch (err) {
    debug('could not look the session up again after its run finished: %o', err)

    return fallback
  }
}
