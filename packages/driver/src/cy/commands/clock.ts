import _ from 'lodash'

import type { Clock } from '../../cypress/clock'
import { create as createClock } from '../../cypress/clock'
import $errUtils from '../../cypress/error_utils'
import type { RemoteClock } from '../remote/clock'

// what the legacy clock and the experimental driver's clock share
type CyClock = Pick<Clock | RemoteClock, 'setSystemTime' | 'details'> & {
  tick(ms: number | undefined, options?: Partial<Cypress.Loggable>): number
  tickAsync(ms: number | undefined, options?: Partial<Cypress.Loggable>): Promise<number>
  restore(options?: Partial<Cypress.Loggable>): void
  bind(win): unknown
}

// create a global clock
let clock: CyClock | null = null

export default function (Commands, Cypress, cy, state) {
  const reset = () => {
    if (clock) {
      clock.restore({ log: false })
    }

    clock = null

    // the experimental driver restores the AUT's clock in the background, and the next test's page mustn't get it
    return cy.driver?.clockRequests?.drain()
  }

  // reset before a run
  reset()

  // remove clock before each test run, so a new one is created
  // when user calls cy.clock()
  //
  // this MUST be prepended else if we are stubbing or spying on
  // global timers they will be reset in agents before this runs
  // its reset function
  Cypress.prependListener('test:before:after:run:async', reset)

  Cypress.on('driver:window:before:load', (contentWindow) => {
    // if a clock has been created before this event (likely before
    // a cy.visit(), then bind that clock to the new window
    if (clock) {
      return clock.bind(contentWindow)
    }

    return
  })

  return Commands.addAll({ type: 'utility' }, {
    clock (subject, now, methods, options: Partial<Cypress.Loggable> = {}) {
      let userOptions = options
      const ctx = state('ctx')

      if (clock) {
        return clock
      }

      if (_.isDate(now)) {
        now = now.getTime()
      }

      if (_.isObject(now)) {
        userOptions = now
        now = undefined
      }

      if (_.isObject(methods) && !_.isArray(methods)) {
        userOptions = methods
        methods = undefined
      }

      if (now != null && !_.isNumber(now)) {
        $errUtils.throwErrByPath('clock.invalid_1st_arg', { args: { arg: JSON.stringify(now) } })
      }

      if (methods != null && !(_.isArray(methods) && _.every(methods, _.isString))) {
        $errUtils.throwErrByPath('clock.invalid_2nd_arg', { args: { arg: JSON.stringify(methods) } })
      }

      options = _.defaults({}, userOptions, {
        log: true,
      })

      let wrappedClock: CyClock

      const log = (name, shouldLog, message = '', snapshot = true, consoleProps = {}) => {
        const details = wrappedClock.details()
        const logNow = details.now
        const logMethods = details.methods.slice()

        return Cypress.log({
          name,
          message: message ? message : '',
          type: 'parent',
          hidden: shouldLog === false,
          end: true,
          snapshot,
          consoleProps () {
            return _.extend({
              'Now': logNow,
              'Methods replaced': logMethods,
            }, consoleProps)
          },
        })
      }

      const remoteClock: RemoteClock | undefined = cy.driver?.createClock?.(now, methods)
      const createdClock = remoteClock ?? createClock(state('window'), now, methods)
      const { tick, restore } = createdClock
      // only the legacy clock flushes microtasks between timers
      const legacyTickAsync = 'tickAsync' in createdClock ? createdClock.tickAsync : undefined

      const createTickLog = (ms: number | undefined, userOptions: Partial<Cypress.Loggable>) => {
        const tickMs = ms ?? 0

        if (!_.isNumber(tickMs) || Number.isNaN(tickMs)) {
          const arg = Number.isNaN(ms) ? String(ms) : JSON.stringify(ms)

          $errUtils.throwErrByPath('tick.invalid_argument', { args: { arg } })
        }

        const shouldLog = userOptions.log ?? options.log
        const tickLog = log('tick', shouldLog, `${tickMs}ms`, false, {
          'Now': wrappedClock.details().now + tickMs,
          'Ticked': `${tickMs} milliseconds`,
        })

        if (tickLog) {
          tickLog.snapshot('before', { next: 'after' })
        }

        return { tickLog, tickMs }
      }

      const endTickLog = (tickLog: ReturnType<typeof log>) => {
        if (!tickLog) {
          return
        }

        const endLog = () => {
          tickLog.snapshot().end()
        }

        // the experimental driver's AUT ticks after this returns, so the snapshot waits for it
        const clockRequests = cy.driver?.clockRequests

        if (clockRequests) {
          clockRequests.settled().then(endLog)
        } else {
          endLog()
        }
      }

      wrappedClock = {
        ...createdClock,
        tick (ms: number | undefined, userOptions: Partial<Cypress.Loggable> = {}) {
          const { tickMs, tickLog } = createTickLog(ms, userOptions)
          const result = tick.apply(this, [tickMs])

          endTickLog(tickLog)

          return result
        },
        tickAsync (ms: number | undefined, userOptions: Partial<Cypress.Loggable> = {}) {
          const { tickMs, tickLog } = createTickLog(ms, userOptions)
          const tickResult = legacyTickAsync
            ? legacyTickAsync.apply(this, [tickMs])
            : Promise.resolve().then(() => tick.apply(this, [tickMs]))

          return Promise.resolve(tickResult).finally(() => {
            endTickLog(tickLog)
          })
        },
        restore (userOptions: Partial<Cypress.Loggable> = {}) {
          const ret = restore.apply(this)

          userOptions = _.defaults({}, userOptions, {
            log: options.log,
          })

          log('restore', userOptions.log)

          ctx.clock = null

          clock = null

          state('clock', clock)

          return ret
        },
      }

      clock = wrappedClock

      state('clock', clock)

      ctx.clock = clock

      // the experimental driver logs once the AUT reports which methods the clock replaced
      if (remoteClock) {
        return remoteClock.installed.then(() => {
          log('clock', options.log)

          return clock
        })
      }

      log('clock', options.log)

      return clock
    },

    tick (subject, ms: number | undefined, options?: Partial<Cypress.Loggable>) {
      if (!clock) {
        $errUtils.throwErrByPath('tick.no_clock')

        return
      }

      const tickClock = clock
      const clockRequests = cy.driver?.clockRequests

      // waits for the experimental driver's AUT to tick, and fails with what its timers threw
      return tickClock.tickAsync(ms, options ?? {})
      .then(() => clockRequests ? clockRequests.flush() : undefined)
      .then(() => tickClock)
    },
  })
}
