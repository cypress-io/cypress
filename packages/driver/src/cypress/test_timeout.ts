import $errUtils, { CypressError } from './error_utils'
import { getResolvedTestConfigOverride } from '../cy/testConfigOverrides'

type BudgetGroup = 'own' | 'beforeEachAndTest' | 'afterEach'

interface Budget {
  group: BudgetGroup
  errPath: string
}

interface TimeoutCypress {
  config: (key: 'testTimeout') => number | undefined
  originalConfig: { testTimeout?: number }
  on: (event: string, listener: () => void) => unknown
  removeListener: (event: string, listener: () => void) => unknown
}

interface TimeoutCy {
  config: (key: string) => unknown
  fail: (err: Error, options: { async?: boolean }) => unknown
  state (key: 'reject'): ((err: Error) => unknown) | undefined
  state (key: 'current'): { state: string } | undefined
  state (key: 'done'): ((err: Error) => unknown) | undefined
  state (key: 'runnable'): { callback: (err: Error) => void, timedOut?: boolean } | undefined
}

export interface TestTimeout {
  start: () => void
  // Returns the time limit error when the runnable finished past its deadline
  // before the timer could fail it
  clear: () => Error | undefined
}

// A test's `beforeEach` hooks and its body share one budget so a slow
// `beforeEach` can't push the test past the limit. `afterEach` hooks share a
// second one so cleanup still runs after a test that used up its time.
// `before` and `after` hooks each get a budget of their own.
export const getBudget = (hookName: string | null): Budget => {
  if (hookName === 'before all' || hookName === 'after all') {
    return { group: 'own', errPath: 'test_timeout.runnable' }
  }

  if (hookName === 'after each') {
    return { group: 'afterEach', errPath: 'test_timeout.after_each' }
  }

  return { group: 'beforeEachAndTest', errPath: 'test_timeout.before_each_and_test' }
}

// Read when the runnable starts, once cy.reset(test) has applied the test's
// overrides, so Cypress.config() holds the test's value, or the global value
// including any change made with Cypress.config() at runtime.
// `before` and `after` hooks belong to their describe block, not to the first
// or last test Cypress runs them with, so they take the describe's value. When
// the test overrides the limit, Cypress.config() holds the test's value, so
// those hooks fall back to the configured one.
const getOverride = (overrides: object | undefined): number | undefined => {
  return overrides && 'testTimeout' in overrides && typeof overrides.testTimeout === 'number' ? overrides.testTimeout : undefined
}

const getLimit = (Cypress: TimeoutCypress, runnable, test, group: BudgetGroup): number | undefined => {
  const testOverride = getOverride(test._testConfig?.unverifiedTestConfig)

  if (group !== 'own') {
    return testOverride ?? Cypress.config('testTimeout')
  }

  const describeOverride = getOverride(getResolvedTestConfigOverride(runnable.parent).unverifiedTestConfig)

  return describeOverride ?? (testOverride === undefined ? Cypress.config('testTimeout') : Cypress.originalConfig.testTimeout)
}

// processErr adds the docs link in `cypress run`
const processErr = (cy: TimeoutCy, err: Error) => {
  return err instanceof CypressError ? $errUtils.processErr(err, cy.config) : err
}

// Rejecting the queue fails the current command the way its own timeout
// would: the queue cancels it, fails its log, and then runs the `fail`
// handlers. That includes a command still `queued` while it waits for the page
// to settle. With no current command, `reject` belongs to a queue run that
// already finished, so a test waiting on `done()` is failed through cy.fail,
// which calls `done()` with the error.
//
// A test that returns a promise and runs no commands has neither, so it's
// failed the way Mocha's own timeout fails it, without the `fail` handlers.
// Setting `timedOut` makes Mocha ignore the `done()` it calls once the promise
// settles, which it would otherwise report as called twice.
const failRunning = (cy: TimeoutCy, err: Error) => {
  const reject = cy.state('reject')
  const state = cy.state('current')?.state

  if (reject && (state === 'queued' || state === 'pending')) {
    reject(err)

    return
  }

  if (cy.state('done')) {
    cy.fail(err, { async: true })

    return
  }

  const runnable = cy.state('runnable')

  if (runnable) {
    runnable.callback(processErr(cy, err))
    runnable.timedOut = true
  }
}

/**
 * Fails the running hook or test, like a command timeout, once its budget runs
 * out. Only cy.pause() stops the clock. Does nothing when no limit applies.
 */
export const createTestTimeout = (Cypress: TimeoutCypress, cy: TimeoutCy, runnable, test, hookName: string | null): TestTimeout => {
  const budget = getBudget(hookName)
  const { group } = budget
  let { errPath } = budget
  let limit: number | undefined

  // Shared deadlines live on the test so the group's next runnable picks up
  // where the last one stopped. A retry runs a clone of the test, which
  // doesn't copy them, so it starts with fresh budgets.
  const deadlines: Partial<Record<BudgetGroup, number>> = group === 'own' ? {} : (test._testTimeoutDeadlines ??= {})

  let deadline = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let fired = false
  let remainingWhilePaused: number | null = null

  // Commands that recover from a failure, such as cy.session() recreating a
  // session whose validation failed, check `isTestTimeout` so they don't
  // recover from running out of time.
  const createError = () => {
    return Object.assign($errUtils.errByPath(errPath, {
      runnable: hookName ? `\`${hookName}\` hook` : 'test',
      ms: limit,
    }), { isTestTimeout: true })
  }

  const arm = (at: number) => {
    deadline = deadlines[group] = at

    timer = setTimeout(() => {
      fired = true
      failRunning(cy, createError())
    }, at - Date.now())
  }

  const onPaused = () => {
    clearTimeout(timer)
    remainingWhilePaused = deadline - Date.now()
  }

  const onResume = () => {
    if (remainingWhilePaused !== null) {
      arm(Date.now() + remainingWhilePaused)
      remainingWhilePaused = null
    }
  }

  const clear = () => {
    clearTimeout(timer)

    Cypress.removeListener('paused', onPaused)
    Cypress.removeListener('resume:next', onResume)
    Cypress.removeListener('resume:all', onResume)
    Cypress.removeListener('stop', clear)

    // A synchronous runnable finishes before a timer can run, so one that
    // started with its budget used up, or ran past it, is only caught here.
    if (deadline && !fired && remainingWhilePaused === null && Date.now() >= deadline) {
      return processErr(cy, createError())
    }

    return undefined
  }

  return {
    start () {
      limit = getLimit(Cypress, runnable, test, group)

      if (!limit) {
        return
      }

      // A test that no `beforeEach` hook ran before has the budget to itself,
      // so the error leaves the hooks out.
      if (!hookName && deadlines[group] === undefined) {
        errPath = 'test_timeout.runnable'
      }

      arm(deadlines[group] ?? Date.now() + limit)

      Cypress.on('paused', onPaused)
      Cypress.on('resume:next', onResume)
      Cypress.on('resume:all', onResume)
      // A stopped run never finishes the runnable, so the runner never clears
      // this limit itself
      Cypress.on('stop', clear)
    },
    clear,
  }
}
