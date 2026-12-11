import Debug from 'debug'

import { resolveLiveSession } from '../cypress-sessions'
import type { LiveSessionState, ReadySessionState } from '../cypress-sessions'
import { isTapError, TAP_EXEC_METHOD, TapError } from '@packages/cypress-sessions'
import { validateExecResult, withTapConnection } from './tap-connection'
import type { TapConnection } from './tap-connection'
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
 * for this long never received the request.
 */
export const WAIT_START_LIMIT_MS = 60_000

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
  /** Whether a browser was already open when the spec was requested. */
  hadBrowser: boolean
  /** The longest to wait for a verdict, in milliseconds; unbounded when absent. */
  waitTimeoutMs?: number
  /** How long to wait on any single read of the session. */
  callTimeoutMs?: number
}

export interface WaitedRun {
  runState: TapRunState & { state: 'passed' | 'failed' }
  /** The session as read once the run finished, so the result reports a plugins error raised during the run. */
  session: LiveSessionState
}

/** Where the session's selected spec is in its run, read over a connection already open to its runner page. */
const readRunStateOn = async (connection: TapConnection): Promise<TapRunState> => {
  const outcome = validateExecResult(await connection.call(TAP_EXEC_METHOD, ['run-state', {}, {}]))

  if ('error' in outcome) {
    throw TapError.fromPayload(outcome.error)
  }

  return outcome.result as TapRunState
}

const isVerdict = (runState: TapRunState): runState is WaitedRun['runState'] => {
  return runState.state === 'passed' || runState.state === 'failed'
}

/**
 * Whether a verdict belongs to the run this command requested rather than to one
 * still on screen from before it. A run is named by when it started, on the same
 * machine's clock as `requestedAt`, so only a run that started after the request
 * can be the one it asked for. A spec that failed to build has no start time; its
 * failure counts once this run has been seen building, or when the browser was
 * opened for this request and so has nothing older to show.
 */
const isRequestedRun = (runState: TapRunState, options: WaitForRunOptions, seenInProgress: boolean): boolean => {
  if (startedAfterRequest(runState, options)) {
    return true
  }

  return startTimeOf(runState) === undefined && (seenInProgress || !options.hadBrowser)
}

// An unreadable start time is treated as none rather than as a run from before the
// request, which would never match and leave the wait polling until its timeout.
const startTimeOf = (runState: TapRunState): number | undefined => {
  const startedAt = runState.startedAt ? Date.parse(runState.startedAt) : NaN

  return Number.isNaN(startedAt) ? undefined : startedAt
}

const startedAfterRequest = (runState: TapRunState, options: WaitForRunOptions): boolean => {
  const startedAt = startTimeOf(runState)

  return startedAt !== undefined && startedAt >= options.requestedAt
}

/**
 * Polls the session until the requested spec reaches a verdict. A rerun of the same
 * spec, such as one a save starts, is followed to its own verdict; a switch to any
 * other spec, once the requested one was seen running or by a run that started after
 * the request, ends the wait as interrupted.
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
  let lastState: string | undefined
  let settlingSince: number | undefined
  let firstReadAt: number | undefined

  // Returns the verdict once the requested run has one, and undefined until then.
  const inspect = (runState: TapRunState): WaitedRun['runState'] | undefined => {
    const spec = runState.spec === null ? null : posixify(runState.spec)

    firstReadAt ??= Date.now()

    // Another spec still on screen from before the request is expected until the
    // runner navigates; one that started after the request replaced ours.
    if (spec !== wanted) {
      if (seenInProgress || startedAfterRequest(runState, options)) {
        throw new TapError('RUN_INTERRUPTED', { detail: spec === null ? `No spec is selected any more.` : `Cypress is now on "${spec}".` })
      }

      return notStarted()
    }

    // A run of this spec already under way when the request came in is not the
    // requested one, so it neither counts as that run starting nor holds off the
    // start limit.
    if (runState.state === 'loading' || runState.state === 'running') {
      if (startTimeOf(runState) !== undefined && !startedAfterRequest(runState, options)) {
        return notStarted()
      }

      seenInProgress = true
      lastState = runState.state

      return undefined
    }

    if (isVerdict(runState) && isRequestedRun(runState, options, seenInProgress)) {
      return runState
    }

    return seenInProgress ? undefined : notStarted(runState)
  }

  // A spec that fails to build has no start time, so a rebuild that fails as fast as
  // the page is read looks exactly like the failure already on screen. Once the start
  // limit passes with that failure still showing, it is the spec's verdict either way.
  const notStarted = (shown?: TapRunState): WaitedRun['runState'] | undefined => {
    if (firstReadAt === undefined || Date.now() - firstReadAt < WAIT_START_LIMIT_MS) {
      return undefined
    }

    if (shown && isVerdict(shown) && startTimeOf(shown) === undefined) {
      return shown
    }

    throw new TapError('SPEC_START_FAILED', { detail: `"${wanted}" had not started after ${WAIT_START_LIMIT_MS / 1000}s.` })
  }

  // Waits for the next read, or throws once the deadline has passed. The last wait
  // is cut short so the final read lands on the deadline rather than after it.
  const nextPoll = async (): Promise<void> => {
    const now = Date.now()

    if (now >= deadline) {
      throw new TapError('WAIT_TIMED_OUT', {
        detail: `Waited ${options.waitTimeoutMs}ms for "${wanted}"${lastState ? `, which was last ${lastState}` : ', which had not started'}.`,
      })
    }

    const interval = now - startedWaiting < WAIT_SLOW_POLL_AFTER_MS ? WAIT_POLL_INTERVAL_MS : WAIT_SLOW_POLL_INTERVAL_MS

    await new Promise((resolve) => setTimeout(resolve, Math.min(interval, deadline - now)))
  }

  while (true) {
    const { session } = await resolveLiveSession({ session: options.session.pid, cwd: process.cwd() })

    try {
      if (session.cdpBrowserWsUrl === null) {
        throw new TapError('NO_BROWSER_ATTACHED')
      }

      const runState = await withTapConnection(session as ReadySessionState, async (connection) => {
        while (true) {
          const verdict = inspect(await readRunStateOn(connection))

          settlingSince = undefined

          if (verdict) {
            return verdict
          }

          await nextPoll()
        }
      }, options.callTimeoutMs)

      return { runState, session: await latestSession(options.session.pid, session) }
    } catch (err) {
      if (!isSettling(err)) {
        throw err
      }

      settlingSince ??= Date.now()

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
