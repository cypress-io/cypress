import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resolveLiveSession } from '../../../lib/cypress-sessions'
import type { LiveSessionState } from '../../../lib/cypress-sessions'
import { withTapConnection } from '../../../lib/tap/tap-connection'
import type { TapConnection } from '../../../lib/tap/tap-connection'
import { waitForRun, WAIT_FINAL_READ_GRACE_MS, WAIT_POLL_INTERVAL_MS, WAIT_SETTLE_LIMIT_MS, WAIT_SLOW_POLL_AFTER_MS, WAIT_SLOW_POLL_INTERVAL_MS, WAIT_START_LIMIT_MS } from '../../../lib/tap/wait-for-run'
import type { WaitForRunOptions } from '../../../lib/tap/wait-for-run'
import type { TapRunState } from '../../../lib/tap/types'
import { TapError } from '@packages/cypress-sessions'

vi.mock('../../../lib/cypress-sessions', async (importActual) => {
  return { ...await importActual<typeof import('../../../lib/cypress-sessions')>(), resolveLiveSession: vi.fn() }
})

// Every read the wait makes is one call on the connection, answered from here.
const call = vi.fn<TapConnection['call']>()

// Each open hands the callback the stand-in connection, so a test can count the
// connections a wait opened as well as the reads it made.
vi.mock('../../../lib/tap/tap-connection', async (importActual) => {
  return {
    ...await importActual<typeof import('../../../lib/tap/tap-connection')>(),
    withTapConnection: vi.fn(async (_session, fn) => fn({ call } as unknown as TapConnection)),
  }
})

const REQUESTED_AT = Date.parse('2026-12-10T15:30:00.000Z')
const BEFORE_REQUEST = '2026-12-10T15:29:41.512Z'
const AFTER_REQUEST = '2026-12-10T15:30:01.204Z'
const SPEC = 'cypress/e2e/checkout.cy.ts'

const liveSession = (overrides: Partial<LiveSessionState> = {}): LiveSessionState => {
  return {
    schemaVersion: 1,
    pid: 51873,
    projectRoot: '/Users/dana.okafor/projects/storefront',
    serverPort: 52814,
    sessionId: '9f3c2a7e-41d8-4b6a-a0f2-6d1e8c3b5f90',
    testingType: 'e2e',
    cdpBrowserWsUrl: 'ws://127.0.0.1:61022/devtools/browser/4b8e1f9a-2c7d-4e3b-9a61-0f5d8c2e7b14',
    browserName: 'Chrome',
    browserFamily: 'chromium',
    machineId: null,
    userId: null,
    ...overrides,
  }
}

const options = (overrides: Partial<WaitForRunOptions> = {}): WaitForRunOptions => {
  return { session: liveSession(), spec: SPEC, requestedAt: REQUESTED_AT, ...overrides }
}

const passed = (startedAt: string | null): TapRunState => {
  return { spec: SPEC, totalSpecs: 4, state: 'passed', startedAt, totalTests: 3, results: { passed: 3, failed: 0, pending: 0, skipped: 0 } }
}

const failed = (startedAt: string | null): TapRunState => {
  return { spec: SPEC, totalSpecs: 4, state: 'failed', startedAt, totalTests: 3, results: { passed: 2, failed: 1, pending: 0, skipped: 0 } }
}

const running = (startedAt: string | null = AFTER_REQUEST): TapRunState => {
  return { spec: SPEC, totalSpecs: 4, state: 'running', startedAt, totalTests: 3, results: { passed: 1, failed: 0, pending: 0, skipped: 0 } }
}

// Each read answers with the next entry; a TapError entry is thrown instead.
const readsInTurn = (...reads: (TapRunState | Error)[]) => {
  for (const read of reads) {
    if (read instanceof Error) {
      call.mockRejectedValueOnce(read)
    } else {
      call.mockResolvedValueOnce({ result: read })
    }
  }
}

const readsAlways = (read: TapRunState | Error) => {
  if (read instanceof Error) {
    call.mockRejectedValue(read)
  } else {
    call.mockResolvedValue({ result: read })
  }
}

// Settles the wait while letting its polling timers fire.
const settle = async <T>(work: Promise<T>): Promise<{ value?: T, error?: unknown }> => {
  const outcome = work.then((value) => ({ value }), (error) => ({ error }))

  await vi.runAllTimersAsync()

  return outcome
}

describe('lib/tap/wait-for-run', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: REQUESTED_AT })
    call.mockReset()
    vi.mocked(withTapConnection).mockClear()
    vi.mocked(resolveLiveSession).mockReset()
    vi.mocked(resolveLiveSession).mockResolvedValue({ session: liveSession(), reason: 'explicit', candidateCount: 1 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns the verdict of a run that started after the request', async () => {
    readsInTurn(running(), passed(AFTER_REQUEST))

    const { value } = await settle(waitForRun(options()))

    expect(value?.runState).toEqual(passed(AFTER_REQUEST))
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('waits through a state it does not know', async () => {
    readsInTurn(running(), { ...running(), state: 'paused' }, passed(AFTER_REQUEST))

    const { value } = await settle(waitForRun(options()))

    expect(value?.runState).toEqual(passed(AFTER_REQUEST))
    expect(call).toHaveBeenCalledTimes(3)
  })

  it('returns the verdict of a run whose pin has another shape', async () => {
    call.mockResolvedValueOnce({ result: { ...passed(AFTER_REQUEST), pinned: { test: 'r2', row: 3 } } })

    const { value } = await settle(waitForRun(options()))

    expect(value?.runState).toEqual(passed(AFTER_REQUEST))
    expect(value?.unreadable).toEqual({ pinned: { test: 'r2', row: 3 } })
  })

  it('ends at once when the session answers with something other than a run state', async () => {
    call.mockResolvedValueOnce({ result: 'passed' })

    const { error } = await settle(waitForRun(options()))

    expect(error).toMatchObject({ code: 'PROTOCOL_MISMATCH' })
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('looks the requested session up by pid', async () => {
    readsInTurn(passed(AFTER_REQUEST))

    await settle(waitForRun(options()))

    expect(resolveLiveSession).toHaveBeenCalledWith({ session: 51873, cwd: process.cwd() })
  })

  it('skips the previous run\'s verdict still on screen until the requested run reports one', async () => {
    readsInTurn(failed(BEFORE_REQUEST), failed(BEFORE_REQUEST), running(), passed(AFTER_REQUEST))

    const { value } = await settle(waitForRun(options()))

    expect(value?.runState.startedAt).toBe(AFTER_REQUEST)
    expect(call).toHaveBeenCalledTimes(4)
  })

  it('skips another spec still selected while the requested one loads', async () => {
    readsInTurn({ ...passed(BEFORE_REQUEST), spec: 'cypress/e2e/login.cy.ts' }, { spec: SPEC, totalSpecs: 4, state: 'loading', startedAt: null }, passed(AFTER_REQUEST))

    const { value } = await settle(waitForRun(options()))

    expect(value?.runState).toEqual(passed(AFTER_REQUEST))
  })

  it('reports the verdict of a rerun that replaced the requested run before it finished', async () => {
    const rerunAt = '2026-12-10T15:30:06.880Z'

    readsInTurn(running(), running(rerunAt), failed(rerunAt))

    const { value } = await settle(waitForRun(options()))

    expect(value?.runState).toEqual(failed(rerunAt))
  })

  it('matches an OS-native spec path from the session against the requested one', async () => {
    readsInTurn({ ...passed(AFTER_REQUEST), spec: 'cypress\\e2e\\checkout.cy.ts' })

    const { value } = await settle(waitForRun(options()))

    expect(value?.runState.state).toBe('passed')
  })

  describe('a spec that failed to build, named by when it failed', () => {
    const buildFailure = (failedAt: string): TapRunState => {
      return { spec: SPEC, totalSpecs: 4, state: 'failed', startedAt: failedAt, error: 'Error: Webpack Compilation Error\nSyntaxError: Unexpected token (4:2)' }
    }

    it('is the verdict when it failed after the request', async () => {
      readsInTurn({ spec: SPEC, totalSpecs: 4, state: 'loading', startedAt: null }, buildFailure(AFTER_REQUEST))

      const { value } = await settle(waitForRun(options()))

      expect(value?.runState).toEqual(buildFailure(AFTER_REQUEST))
    })

    it('is reported at once when a rebuild fails again before it was ever seen building', async () => {
      readsInTurn(buildFailure(BEFORE_REQUEST), buildFailure(AFTER_REQUEST))

      const { value } = await settle(waitForRun(options()))

      expect(value?.runState).toEqual(buildFailure(AFTER_REQUEST))
      expect(Date.now() - REQUESTED_AT).toBe(WAIT_POLL_INTERVAL_MS)
    })

    it('is never taken for the requested run when it failed before the request', async () => {
      readsAlways(buildFailure(BEFORE_REQUEST))

      const { error } = await settle(waitForRun(options()))

      expect(error).toMatchObject({ code: 'SPEC_START_FAILED' })
      expect(Date.now() - REQUESTED_AT).toBe(WAIT_START_LIMIT_MS)
    })
  })

  it('fails as interrupted when Cypress moves to another spec after the requested one was seen running', async () => {
    readsInTurn(running(), { ...running(), spec: 'cypress/e2e/login.cy.ts' })

    const { error } = await settle(waitForRun(options()))

    expect(error).toMatchObject({ code: 'RUN_INTERRUPTED', detail: 'Cypress is now on "cypress/e2e/login.cy.ts".' })
  })

  it('fails as interrupted when the spec stays deselected for the settle limit after it was seen running', async () => {
    readsInTurn(running())
    readsAlways({ spec: null, totalSpecs: 4 })

    const { error } = await settle(waitForRun(options()))

    expect(error).toMatchObject({ code: 'RUN_INTERRUPTED', detail: 'No spec is selected any more.' })
    expect(Date.now() - REQUESTED_AT).toBeGreaterThanOrEqual(WAIT_POLL_INTERVAL_MS + WAIT_SETTLE_LIMIT_MS)
  })

  it('follows the spec through a moment with none selected, as when the runner page reloads onto it', async () => {
    const rerunAt = '2026-12-10T15:30:06.880Z'

    readsInTurn(running(), { spec: null, totalSpecs: 4 }, { spec: null, totalSpecs: 4 }, running(rerunAt), passed(rerunAt))

    const { value } = await settle(waitForRun(options()))

    expect(value?.runState).toEqual(passed(rerunAt))
  })

  it('fails as interrupted when another spec starts after the runner showed the requested one', async () => {
    readsInTurn(passed(BEFORE_REQUEST), { ...running(), spec: 'cypress/e2e/login.cy.ts' })

    const { error } = await settle(waitForRun(options()))

    expect(error).toMatchObject({ code: 'RUN_INTERRUPTED', detail: 'Cypress is now on "cypress/e2e/login.cy.ts".' })
  })

  it('waits out the spec selected before the request starting before the runner navigates to the requested one', async () => {
    const previous = 'cypress/e2e/login.cy.ts'
    const buildFailedAt = '2026-12-10T15:30:00.412Z'

    readsInTurn(
      { spec: previous, totalSpecs: 4, state: 'loading', startedAt: null },
      { ...running(), spec: previous },
      { spec: previous, totalSpecs: 4, state: 'failed', startedAt: buildFailedAt, error: 'Error: Webpack Compilation Error\nSyntaxError: Unexpected token (4:2)' },
      running(),
      passed(AFTER_REQUEST),
    )

    const { value, error } = await settle(waitForRun(options()))

    expect(error).toBeUndefined()
    expect(value?.runState).toEqual(passed(AFTER_REQUEST))
  })

  it('names the spec selected before the request when the runner never navigates to the requested one', async () => {
    readsAlways({ ...running(), spec: 'cypress/e2e/login.cy.ts' })

    const { error } = await settle(waitForRun(options()))

    expect(error).toMatchObject({ code: 'SPEC_START_FAILED', detail: `"${SPEC}" had not started after 60s; Cypress is on "cypress/e2e/login.cy.ts".` })
  })

  describe('a spec that never starts', () => {
    it('fails once the page has answered for the start limit without the spec starting', async () => {
      readsAlways(passed(BEFORE_REQUEST))

      const { error } = await settle(waitForRun(options()))

      expect(error).toMatchObject({ code: 'SPEC_START_FAILED', detail: `"${SPEC}" had not started after 60s.` })
      expect(Date.now() - REQUESTED_AT).toBe(WAIT_START_LIMIT_MS)
    })

    it('names the spec Cypress is on instead when another one has not started either', async () => {
      readsAlways({ spec: 'cypress/e2e/login.cy.ts', totalSpecs: 4, state: 'loading', startedAt: null })

      const { error } = await settle(waitForRun(options()))

      expect(error).toMatchObject({ code: 'SPEC_START_FAILED', detail: `"${SPEC}" had not started after 60s; Cypress is on "cypress/e2e/login.cy.ts".` })
    })

    it('counts the start limit from the first read the page answered, not from the request', async () => {
      const unreadFor = 30 * WAIT_POLL_INTERVAL_MS
      // 30 reads a second apart, then 5 at the slower pace: the spec starts 85s after
      // the request, but only 55s after the page first answered.
      const staleReads = Array.from({ length: 35 }, () => passed(BEFORE_REQUEST))

      readsInTurn(...Array.from({ length: unreadFor / WAIT_POLL_INTERVAL_MS }, () => new TapError('NO_BROWSER_ATTACHED')), ...staleReads, running(), passed(AFTER_REQUEST))

      const { value, error } = await settle(waitForRun(options()))

      expect(error).toBeUndefined()
      expect(value?.runState).toEqual(passed(AFTER_REQUEST))
      expect(Date.now() - REQUESTED_AT).toBeGreaterThan(WAIT_START_LIMIT_MS)
    })

    it('does not count time the page spent unreadable after it first answered', async () => {
      // 20 stale reads, 40s unreadable, then 45 more stale reads: 105s since the first
      // read, but only 65s of it answered, so the limit is reached on the answered time.
      const unreadable = Array.from({ length: 40 }, () => new TapError('BINDING_NOT_FOUND'))
      const stale = (count: number) => Array.from({ length: count }, () => passed(BEFORE_REQUEST))

      readsInTurn(...stale(20), ...unreadable)
      readsAlways(passed(BEFORE_REQUEST))

      const { error } = await settle(waitForRun(options()))

      expect(error).toMatchObject({ code: 'SPEC_START_FAILED' })
      expect(Date.now() - REQUESTED_AT).toBeGreaterThan(WAIT_START_LIMIT_MS + 30 * WAIT_POLL_INTERVAL_MS)
    })

    it('lets the requested spec start after a stretch unreadable that would have used up the limit by wall time', async () => {
      const unreadable = Array.from({ length: 40 }, () => new TapError('BINDING_NOT_FOUND'))
      const stale = (count: number) => Array.from({ length: count }, () => passed(BEFORE_REQUEST))

      readsInTurn(...stale(20), ...unreadable, ...stale(5), running(), passed(AFTER_REQUEST))

      const { value, error } = await settle(waitForRun(options()))

      expect(error).toBeUndefined()
      expect(value?.runState).toEqual(passed(AFTER_REQUEST))
    })

    it('fails when the run already under way at the request keeps running instead of restarting', async () => {
      readsAlways(running(BEFORE_REQUEST))

      const { error } = await settle(waitForRun(options()))

      expect(error).toMatchObject({ code: 'SPEC_START_FAILED' })
      expect(Date.now() - REQUESTED_AT).toBe(WAIT_START_LIMIT_MS)
    })

    it('waits out the run already under way at the request until the requested run starts', async () => {
      readsInTurn(running(BEFORE_REQUEST), running(BEFORE_REQUEST), running(), passed(AFTER_REQUEST))

      const { value } = await settle(waitForRun(options()))

      expect(value?.runState).toEqual(passed(AFTER_REQUEST))
    })

    it('does not apply to a spec that has started, however long it runs', async () => {
      const runningReads = Array.from({ length: 80 }, () => running())

      readsInTurn(...runningReads, passed(AFTER_REQUEST))

      const { value } = await settle(waitForRun(options()))

      expect(value?.runState).toEqual(passed(AFTER_REQUEST))
      expect(Date.now() - REQUESTED_AT).toBeGreaterThan(2 * WAIT_START_LIMIT_MS)
    })
  })

  it('takes a verdict with an unreadable start time once the requested run was seen in progress', async () => {
    readsInTurn({ spec: SPEC, totalSpecs: 4, state: 'loading', startedAt: null }, failed('not a timestamp'))

    const { value } = await settle(waitForRun(options()))

    expect(value?.runState).toEqual(failed('not a timestamp'))
  })

  it('never takes a verdict with an unreadable start time for the requested run', async () => {
    readsInTurn(failed('not a timestamp'), passed(AFTER_REQUEST))

    const { value } = await settle(waitForRun(options()))

    expect(value?.runState).toEqual(passed(AFTER_REQUEST))
  })

  it('waits out a runner page that is still loading, and a browser not open yet', async () => {
    vi.mocked(resolveLiveSession)
    .mockResolvedValueOnce({ session: liveSession({ cdpBrowserWsUrl: null }), reason: 'explicit', candidateCount: 1 })

    readsInTurn(new TapError('BINDING_NOT_FOUND'), new TapError('RENDERER_UNRESPONSIVE'), running(), passed(AFTER_REQUEST))

    const { value } = await settle(waitForRun(options()))

    expect(value?.runState).toEqual(passed(AFTER_REQUEST))
  })

  it('gives up on a runner page that stays unreadable past the settle limit, with its own failure', async () => {
    readsAlways(new TapError('BINDING_NOT_FOUND'))

    const { error } = await settle(waitForRun(options()))

    expect(error).toMatchObject({ code: 'BINDING_NOT_FOUND' })
    expect(Date.now() - REQUESTED_AT).toBeGreaterThanOrEqual(WAIT_SETTLE_LIMIT_MS)
  })

  it('fails at once when the connection drops and the session is gone with it', async () => {
    readsInTurn(running(), new TapError('CDP_UNREACHABLE'))
    vi.mocked(resolveLiveSession)
    .mockResolvedValueOnce({ session: liveSession(), reason: 'explicit', candidateCount: 1 })
    .mockRejectedValueOnce(new TapError('STALE_SESSION'))

    const { error } = await settle(waitForRun(options()))

    expect(error).toMatchObject({ code: 'STALE_SESSION' })
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('fails at once on a failure the page did not raise while settling', async () => {
    readsInTurn(new TapError('BINDING_THREW'))

    const { error } = await settle(waitForRun(options()))

    expect(error).toMatchObject({ code: 'BINDING_THREW' })
  })

  it('times out with the last state it saw the requested run in', async () => {
    readsAlways(running())

    const { error } = await settle(waitForRun(options({ waitTimeoutMs: 5_000 })))

    expect(error).toMatchObject({ code: 'WAIT_TIMED_OUT', detail: `Waited 5000ms for "${SPEC}", which was last running.` })
    // The last read lands on the deadline, not a poll interval short of it.
    expect(Date.now() - REQUESTED_AT).toBe(5_000)
  })

  it('times out naming a run it never saw start', async () => {
    readsAlways(passed(BEFORE_REQUEST))

    const { error } = await settle(waitForRun(options({ waitTimeoutMs: 3 * WAIT_POLL_INTERVAL_MS })))

    expect(error).toMatchObject({ code: 'WAIT_TIMED_OUT', detail: `Waited 3000ms for "${SPEC}", which had not started.` })
  })

  it('times out just past the deadline when a single read outlasts it', async () => {
    call.mockReturnValue(new Promise(() => {}))

    const { error } = await settle(waitForRun(options({ waitTimeoutMs: 5_000, callTimeoutMs: 30_000 })))

    expect(error).toMatchObject({ code: 'WAIT_TIMED_OUT', detail: `Waited 5000ms for "${SPEC}", which had not started.` })
    expect(Date.now() - REQUESTED_AT).toBe(5_000 + WAIT_FINAL_READ_GRACE_MS)
  })

  it('reports the verdict of the read made at the deadline itself', async () => {
    readsInTurn(...Array.from({ length: 5 }, () => running()))
    call.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve({ result: passed(AFTER_REQUEST) }), 50)))

    const { value, error } = await settle(waitForRun(options({ waitTimeoutMs: 5_000 })))

    expect(error).toBeUndefined()
    expect(value?.runState).toEqual(passed(AFTER_REQUEST))
    expect(Date.now() - REQUESTED_AT).toBe(5_050)
  })

  it('reports a verdict in hand even when closing the connection runs past the deadline', async () => {
    readsInTurn(passed(AFTER_REQUEST))
    vi.mocked(withTapConnection).mockImplementationOnce(async (_session, fn) => {
      const verdict = await fn({ call } as unknown as TapConnection)

      await new Promise((resolve) => setTimeout(resolve, 10_000))

      return verdict
    })

    const { value, error } = await settle(waitForRun(options({ waitTimeoutMs: 1_000 })))

    expect(error).toBeUndefined()
    expect(value?.runState).toEqual(passed(AFTER_REQUEST))
  })

  it('passes the per-read timeout to the connection', async () => {
    readsInTurn(passed(AFTER_REQUEST))

    await settle(waitForRun(options({ callTimeoutMs: 8_000 })))

    expect(withTapConnection).toHaveBeenCalledWith(expect.objectContaining({ pid: 51873 }), expect.any(Function), 8_000)
  })

  describe('what each poll costs', () => {
    it('reads every poll over the one connection it opened, looking the session up only before and after', async () => {
      readsInTurn(running(), running(), running(), passed(AFTER_REQUEST))

      await settle(waitForRun(options()))

      expect(call).toHaveBeenCalledTimes(4)
      expect(withTapConnection).toHaveBeenCalledTimes(1)
      expect(resolveLiveSession).toHaveBeenCalledTimes(2)
    })

    it('looks the session up again and opens a new connection after the connection fails', async () => {
      readsInTurn(running(), new TapError('CDP_UNREACHABLE'), passed(AFTER_REQUEST))

      const { value } = await settle(waitForRun(options()))

      expect(value?.runState).toEqual(passed(AFTER_REQUEST))
      expect(withTapConnection).toHaveBeenCalledTimes(2)
      expect(resolveLiveSession).toHaveBeenCalledTimes(3)
    })

    it('polls every second for the first minute, then every few seconds', async () => {
      const waitTimeoutMs = 2 * WAIT_SLOW_POLL_AFTER_MS

      readsAlways(running())

      await settle(waitForRun(options({ waitTimeoutMs })))

      const fastReads = WAIT_SLOW_POLL_AFTER_MS / WAIT_POLL_INTERVAL_MS
      const slowReads = (waitTimeoutMs - WAIT_SLOW_POLL_AFTER_MS) / WAIT_SLOW_POLL_INTERVAL_MS

      // The extra read is the one at the deadline itself.
      expect(call).toHaveBeenCalledTimes(fastReads + slowReads + 1)
    })
  })

  describe('the session the result reports', () => {
    it('is looked up again once the run finished, so it carries a plugins error raised during the run', async () => {
      readsInTurn(running(), passed(AFTER_REQUEST))
      vi.mocked(resolveLiveSession)
      .mockResolvedValueOnce({ session: liveSession(), reason: 'explicit', candidateCount: 1 })
      .mockResolvedValueOnce({ session: liveSession({ pluginsError: { message: 'The plugins process exited unexpectedly' } }), reason: 'explicit', candidateCount: 1 })

      const { value } = await settle(waitForRun(options()))

      expect(value?.session.pluginsError).toEqual({ message: 'The plugins process exited unexpectedly' })
    })

    it('is the one read from when the session is gone by the time the run finished', async () => {
      readsInTurn(passed(AFTER_REQUEST))
      vi.mocked(resolveLiveSession)
      .mockResolvedValueOnce({ session: liveSession(), reason: 'explicit', candidateCount: 1 })
      .mockRejectedValueOnce(new TapError('STALE_SESSION'))

      const { value, error } = await settle(waitForRun(options()))

      expect(error).toBeUndefined()
      expect(value?.session).toEqual(liveSession())
    })
  })
})
