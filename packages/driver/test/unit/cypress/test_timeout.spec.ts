import { EventEmitter } from 'events'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createTestTimeout, getBudget } from '../../../src/cypress/test_timeout'

vi.mock('../../../src/cypress/error_utils', () => {
  class CypressError extends Error {}

  return {
    CypressError,
    default: {
      errByPath: (errPath: string, args: Record<string, unknown>) => Object.assign(new CypressError(errPath), { args }),
      processErr: (err: Error) => Object.assign(err, { processed: true }),
    },
  }
})

// `current` is the state of the command the queue is on when the limit
// passes. The time limit rejects the command queue when that command is
// queued or pending. Otherwise it calls cy.fail for a test that takes `done`,
// and Mocha's callback for the runnable when there's no `done`.
const createCy = ({ current, done = true }: { current?: 'queued' | 'pending', done?: boolean } = {}) => {
  const reject = vi.fn()
  const runnable = { callback: vi.fn(), timedOut: false }

  return {
    config: vi.fn(),
    fail: vi.fn(),
    reject,
    runnable,
    state: (key: 'reject' | 'current' | 'done' | 'runnable'): any => {
      if (key === 'reject') return reject

      if (key === 'done') return done ? vi.fn() : undefined

      if (key === 'runnable') return runnable

      return current ? { state: current } : null
    },
  }
}

// `runtimeTestTimeout` is what Cypress.config('testTimeout') returns once the
// test's overrides are applied, such as a value set with Cypress.config() in
// the support file. It defaults to the configured value.
const createCypress = (testTimeout: number, runtimeTestTimeout = testTimeout) => {
  return Object.assign(new EventEmitter(), {
    config: (key: 'testTimeout') => runtimeTestTimeout,
    originalConfig: { testTimeout },
  })
}

const expectNoLimit = (testTimeout: ReturnType<typeof createTestTimeout>, cy: ReturnType<typeof createCy>, Cypress: ReturnType<typeof createCypress>) => {
  testTimeout.start()
  vi.advanceTimersByTime(10000)

  expect(cy.fail).not.toHaveBeenCalled()
  expect(cy.reject).not.toHaveBeenCalled()
  expect(Cypress.listenerCount('paused')).toBe(0)
  expect(testTimeout.clear()).toBeUndefined()
}

// A test as the runner sees it: `_testConfig` holds the overrides already
// resolved from the test and every describe block around it.
const createTest = (testTimeout?: number) => {
  const suite = { type: 'suite', _testConfig: undefined, parent: undefined }

  return {
    parent: suite,
    _testConfig: testTimeout === undefined ? undefined : { unverifiedTestConfig: { testTimeout } },
  }
}

const createHook = (parent) => ({ type: 'hook', parent })

describe('test_timeout', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('getBudget', () => {
    it('gives `before all` and `after all` hooks a budget of their own', () => {
      expect(getBudget('before all')).toEqual({ group: 'own', errPath: 'test_timeout.runnable' })
      expect(getBudget('after all')).toEqual({ group: 'own', errPath: 'test_timeout.runnable' })
    })

    it('puts `before each` hooks and the test in one budget', () => {
      expect(getBudget('before each')).toEqual({ group: 'beforeEachAndTest', errPath: 'test_timeout.before_each_and_test' })
      expect(getBudget(null)).toEqual({ group: 'beforeEachAndTest', errPath: 'test_timeout.before_each_and_test' })
    })

    it('puts `after each` hooks in a budget of their own', () => {
      expect(getBudget('after each')).toEqual({ group: 'afterEach', errPath: 'test_timeout.after_each' })
    })
  })

  describe('createTestTimeout', () => {
    it('does nothing when no limit is set', () => {
      const cy = createCy()
      const Cypress = createCypress(0)
      const test = createTest()

      expectNoLimit(createTestTimeout(Cypress, cy, test, test, null), cy, Cypress)
    })

    it('uses a limit set with Cypress.config() at runtime', () => {
      const cy = createCy()
      const test = createTest()

      createTestTimeout(createCypress(0, 500), cy, test, test, null).start()

      vi.advanceTimersByTime(500)
      expect(cy.fail).toHaveBeenCalledOnce()
    })

    it('fails the test through cy.fail once the global limit passes', () => {
      const cy = createCy()
      const test = createTest()

      createTestTimeout(createCypress(1000), cy, test, test, null).start()

      vi.advanceTimersByTime(999)
      expect(cy.fail).not.toHaveBeenCalled()

      vi.advanceTimersByTime(1)
      expect(cy.fail).toHaveBeenCalledOnce()
      expect(cy.fail).toHaveBeenCalledWith(expect.objectContaining({
        message: 'test_timeout.runnable',
        args: { runnable: 'test', ms: 1000 },
      }), { async: true })
    })

    it.each(['queued', 'pending'] as const)('rejects the command queue when the current command is %s', (current) => {
      const cy = createCy({ current })
      const test = createTest()

      createTestTimeout(createCypress(1000), cy, test, test, null).start()

      vi.advanceTimersByTime(1000)
      expect(cy.reject).toHaveBeenCalledWith(expect.objectContaining({ message: 'test_timeout.runnable' }))
      expect(cy.fail).not.toHaveBeenCalled()
    })

    it('fails a test with no command running and no done() through Mocha\'s callback', () => {
      const cy = createCy({ done: false })
      const test = createTest()

      createTestTimeout(createCypress(1000), cy, test, test, null).start()

      vi.advanceTimersByTime(1000)
      expect(cy.runnable.callback).toHaveBeenCalledWith(expect.objectContaining({
        message: 'test_timeout.runnable',
        isTestTimeout: true,
        processed: true,
      }))

      expect(cy.runnable.timedOut).toBe(true)
      expect(cy.fail).not.toHaveBeenCalled()
      expect(cy.reject).not.toHaveBeenCalled()
    })

    it('flags the error so commands that recover from failures leave it alone', () => {
      const cy = createCy({ current: 'pending' })
      const test = createTest()

      createTestTimeout(createCypress(1000), cy, test, test, null).start()

      vi.advanceTimersByTime(1000)
      expect(cy.reject).toHaveBeenCalledWith(expect.objectContaining({ isTestTimeout: true }))
    })

    it('uses the test\'s override over the global value', () => {
      const cy = createCy()
      const test = createTest(500)

      createTestTimeout(createCypress(1000), cy, test, test, null).start()

      vi.advanceTimersByTime(500)
      expect(cy.fail).toHaveBeenCalledOnce()
    })

    it('lets a test override of 0 turn off the global limit', () => {
      const cy = createCy()
      const Cypress = createCypress(1000)
      const test = createTest(0)

      expectNoLimit(createTestTimeout(Cypress, cy, test, test, null), cy, Cypress)
    })

    it('counts `before each` hooks and the test against one budget', () => {
      const cy = createCy()
      const Cypress = createCypress(1000)
      const test = createTest()

      const beforeEachTimeout = createTestTimeout(Cypress, cy, createHook(test.parent), test, 'before each')

      beforeEachTimeout.start()
      vi.advanceTimersByTime(600)
      beforeEachTimeout.clear()

      createTestTimeout(Cypress, cy, test, test, null).start()

      vi.advanceTimersByTime(399)
      expect(cy.fail).not.toHaveBeenCalled()

      vi.advanceTimersByTime(1)
      expect(cy.fail).toHaveBeenCalledWith(expect.objectContaining({
        message: 'test_timeout.before_each_and_test',
        args: { runnable: 'test', ms: 1000 },
      }), { async: true })
    })

    it('gives `after each` hooks a full budget after the test used up its own', () => {
      const cy = createCy()
      const Cypress = createCypress(1000)
      const test = createTest()

      const testTimeout = createTestTimeout(Cypress, cy, test, test, null)

      testTimeout.start()
      vi.advanceTimersByTime(1000)
      testTimeout.clear()
      cy.fail.mockClear()

      createTestTimeout(Cypress, cy, createHook(test.parent), test, 'after each').start()

      vi.advanceTimersByTime(999)
      expect(cy.fail).not.toHaveBeenCalled()

      vi.advanceTimersByTime(1)
      expect(cy.fail).toHaveBeenCalledWith(expect.objectContaining({
        message: 'test_timeout.after_each',
        args: { runnable: '`after each` hook', ms: 1000 },
      }), { async: true })
    })

    it('gives a retry fresh budgets', () => {
      const cy = createCy()
      const Cypress = createCypress(1000)
      const firstAttempt = createTest()

      const firstTimeout = createTestTimeout(Cypress, cy, firstAttempt, firstAttempt, null)

      firstTimeout.start()
      vi.advanceTimersByTime(900)
      firstTimeout.clear()

      // Mocha runs a retry as a clone of the test, which doesn't copy the deadlines.
      const retry = createTest()

      createTestTimeout(Cypress, cy, retry, retry, null).start()

      vi.advanceTimersByTime(999)
      expect(cy.fail).not.toHaveBeenCalled()
    })

    it('gives a `before all` hook its describe\'s limit, not the test\'s', () => {
      const cy = createCy()
      const test = createTest(500)
      const suite = { type: 'suite', _testConfig: { testTimeout: 2000 }, parent: undefined }

      createTestTimeout(createCypress(0), cy, createHook(suite), test, 'before all').start()

      vi.advanceTimersByTime(1999)
      expect(cy.fail).not.toHaveBeenCalled()

      vi.advanceTimersByTime(1)
      expect(cy.fail).toHaveBeenCalledWith(expect.objectContaining({
        message: 'test_timeout.runnable',
        args: { runnable: '`before all` hook', ms: 2000 },
      }), { async: true })
    })

    it('runs a `before all` hook without a limit when only a test sets one', () => {
      const test = createTest(500)

      const cy = createCy()
      const Cypress = createCypress(0, 500)

      expectNoLimit(createTestTimeout(Cypress, cy, createHook(test.parent), test, 'before all'), cy, Cypress)
    })

    it('gives a `before all` hook a limit set with Cypress.config() at runtime', () => {
      const cy = createCy()
      const test = createTest()

      createTestTimeout(createCypress(0, 500), cy, createHook(test.parent), test, 'before all').start()

      vi.advanceTimersByTime(500)
      expect(cy.fail).toHaveBeenCalledOnce()
    })

    it('fails a runnable that finishes past its deadline before the timer runs', () => {
      const cy = createCy()
      const Cypress = createCypress(1000)
      const test = createTest()

      // A synchronous `before each` hook uses up the budget without letting
      // the timer run
      const beforeEachTimeout = createTestTimeout(Cypress, cy, createHook(test.parent), test, 'before each')

      beforeEachTimeout.start()
      vi.setSystemTime(Date.now() + 1500)

      expect(beforeEachTimeout.clear()).toEqual(expect.objectContaining({
        message: 'test_timeout.before_each_and_test',
        isTestTimeout: true,
        processed: true,
      }))

      // The test then starts with nothing left and finishes synchronously
      const testTimeout = createTestTimeout(Cypress, cy, test, test, null)

      testTimeout.start()

      expect(testTimeout.clear()).toEqual(expect.objectContaining({ message: 'test_timeout.before_each_and_test' }))
      expect(cy.fail).not.toHaveBeenCalled()
    })

    it('leaves a runnable alone at clear() when it finished in time or the timer already failed it', () => {
      const cy = createCy()
      const Cypress = createCypress(1000)
      const test = createTest()

      const inTime = createTestTimeout(Cypress, cy, test, test, null)

      inTime.start()
      vi.advanceTimersByTime(500)
      expect(inTime.clear()).toBeUndefined()

      const retry = createTest()
      const failedByTimer = createTestTimeout(Cypress, cy, retry, retry, null)

      failedByTimer.start()
      vi.advanceTimersByTime(1000)
      expect(cy.fail).toHaveBeenCalledOnce()
      expect(failedByTimer.clear()).toBeUndefined()
    })

    it('stops the clock while cy.pause() holds the run', () => {
      const cy = createCy()
      const Cypress = createCypress(1000)
      const test = createTest()

      createTestTimeout(Cypress, cy, test, test, null).start()

      vi.advanceTimersByTime(400)
      Cypress.emit('paused', 'get')
      vi.advanceTimersByTime(10000)
      expect(cy.fail).not.toHaveBeenCalled()

      Cypress.emit('resume:all')
      vi.advanceTimersByTime(599)
      expect(cy.fail).not.toHaveBeenCalled()

      vi.advanceTimersByTime(1)
      expect(cy.fail).toHaveBeenCalledOnce()
    })

    it('stops counting and listening once cleared', () => {
      const cy = createCy()
      const Cypress = createCypress(1000)
      const test = createTest()

      const testTimeout = createTestTimeout(Cypress, cy, test, test, null)

      testTimeout.start()
      testTimeout.clear()
      vi.advanceTimersByTime(2000)

      expect(cy.fail).not.toHaveBeenCalled()
      expect(Cypress.listenerCount('paused')).toBe(0)
      expect(Cypress.listenerCount('resume:next')).toBe(0)
      expect(Cypress.listenerCount('resume:all')).toBe(0)
      expect(Cypress.listenerCount('stop')).toBe(0)
    })

    // Cypress.stop() cancels the command queue, so the runner never reaches
    // the point where it clears the limit.
    it('stops counting and listening once Cypress stops the run', () => {
      const cy = createCy()
      const Cypress = createCypress(1000)
      const test = createTest()

      createTestTimeout(Cypress, cy, test, test, null).start()

      vi.advanceTimersByTime(400)
      Cypress.emit('stop')
      vi.advanceTimersByTime(2000)

      expect(cy.fail).not.toHaveBeenCalled()
      expect(cy.reject).not.toHaveBeenCalled()
      expect(Cypress.listenerCount('paused')).toBe(0)
      expect(Cypress.listenerCount('resume:next')).toBe(0)
      expect(Cypress.listenerCount('resume:all')).toBe(0)
      expect(Cypress.listenerCount('stop')).toBe(0)
    })
  })
})
