import $errUtils, { CypressError } from './error_utils'
import { getResolvedTestConfigOverride } from '../cy/testConfigOverrides'

type BudgetGroup = 'own' | 'beforeEachAndTest' | 'afterEach'

interface Budget {
  group: BudgetGroup
  errPath: string
}

interface Listenable {
  on: (event: string, listener: () => void) => unknown
  removeListener: (event: string, listener: () => void) => unknown
}

interface TimeoutCypress extends Listenable {
  config: (key: 'testTimeout') => number | undefined
  primaryOriginCommunicator: Listenable
}

interface TimeoutCy {
  config: (key: string) => unknown
  fail: (err: Error, options: { async?: boolean }) => unknown
  state (key: 'reject'): ((err: Error) => unknown) | undefined
  state (key: 'promise'): { isPending: () => boolean } | undefined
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
// overrides, so Cypress.config() holds the test's value or the global value.
// `before` and `after` hooks belong to their describe block, not to the first
// or last test Cypress runs them with, so they take the describe's value or
// the global value the run started with.
const getOverride = (overrides: object | undefined): number | undefined => {
  return overrides && 'testTimeout' in overrides && typeof overrides.testTimeout === 'number' ? overrides.testTimeout : undefined
}

const getLimit = (Cypress: TimeoutCypress, runnable, test, group: BudgetGroup, globalTestTimeout: number | undefined): number | undefined => {
  if (group === 'own') {
    return getOverride(getResolvedTestConfigOverride(runnable.parent).unverifiedTestConfig) ?? globalTestTimeout
  }

  return getOverride(test._testConfig?.unverifiedTestConfig) ?? Cypress.config('testTimeout')
}

// processErr adds the docs link in `cypress run`
const processErr = (cy: TimeoutCy, err: Error) => {
  return err instanceof CypressError ? $errUtils.processErr(err, cy.config) : err
}

// Fails the hook or test based on what it's doing when time runs out, using the first case that matches:
//
// 1. The command queue's run is still pending: reject it, which fails the test
//    the way a command's own timeout does and runs the `fail` handlers.
//    - While a command is running, the queue cancels it and marks its log as
//      failed.
//    - After the last command, while the queue waits for the page to settle,
//      there's no command to cancel, so the queue adds a new failed log.
//
//    Each run stores its `reject` in cy.state('reject'), and nothing clears it
//    when the run finishes, not even when the next hook or test starts.
//    Calling a finished run's `reject` does nothing, so the code checks that
//    the run is still pending, not just that `reject` is set.
// 2. The test takes `done`: fail it through cy.fail, which runs the `fail`
//    handlers and calls `done()` with the error.
// 3. Neither, as in a test that returns a promise and runs no commands: fail it
//    the way Mocha's own timeout does, without the `fail` handlers. Once the
//    promise settles, Mocha calls `done()` again and would report it as called
//    twice, so setting `timedOut` makes Mocha ignore that call.
const failRunning = (cy: TimeoutCy, err: Error) => {
  const reject = cy.state('reject')

  if (reject && cy.state('promise')?.isPending()) {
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
export const createTestTimeout = (Cypress: TimeoutCypress, cy: TimeoutCy, runnable, test, hookName: string | null, globalTestTimeout?: number): TestTimeout => {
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
    Cypress.primaryOriginCommunicator.removeListener('paused', onPaused)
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
      limit = getLimit(Cypress, runnable, test, group, globalTestTimeout)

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
      // A cy.pause() inside cy.origin() pauses the spec bridge, which only
      // tells the primary through the communicator
      Cypress.primaryOriginCommunicator.on('paused', onPaused)
      Cypress.on('resume:next', onResume)
      Cypress.on('resume:all', onResume)
      // A stopped run never finishes the runnable, so the runner never clears
      // this limit itself
      Cypress.on('stop', clear)
    },
    clear,
  }
}
