import fakeTimers from '@sinonjs/fake-timers'

type ClockWithTimers = ReturnType<typeof install> & {
  timers?: Record<string, { callAt: number }>
}

// @sinonjs/fake-timers 13+ fakes every supported time function by default when
// no `toFake` list is provided. Substitute the historical default set — every
// detected timer except `nextTick` and `queueMicrotask` — so cy.clock() fakes
// the same functions as before the upgrade. An empty methods array is treated
// as "no list" here, matching how 11.x already expanded it to that default.
const install = (win, now, methods) => {
  const { timers, install: installClock } = fakeTimers.withGlobal(win)

  const toFake = methods && methods.length
    ? methods
    : Object.keys(timers).filter((name) => name !== 'nextTick' && name !== 'queueMicrotask')

  return installClock({
    now,
    toFake,
  })
}

export const create = (win, now, methods) => {
  let currentWindow = win
  let clock: ClockWithTimers = install(win, now, methods)

  const flushPromises = () => currentWindow.Promise.resolve()

  const getNextTimerCallAt = () => {
    const callAtValues = Object.values(clock.timers ?? {}).map(
      ({ callAt }) => callAt,
    )

    return callAtValues.length ? Math.min(...callAtValues) : undefined
  }

  const tick = (ms) => {
    return clock.tick(ms)
  }

  const tickAsync = async (ms: number) => {
    if (ms < 0) {
      return clock.tick(ms)
    }

    const finalNow = clock.now + ms

    await flushPromises()

    while (clock.now <= finalNow) {
      const nextTimerCallAt = getNextTimerCallAt()

      if (
        typeof nextTimerCallAt === 'undefined' ||
        nextTimerCallAt > finalNow
      ) {
        return clock.tick(finalNow - clock.now)
      }

      clock.tick(nextTimerCallAt - clock.now)

      await flushPromises()
    }

    return clock.now
  }

  const restore = () => {
    (clock.methods ?? []).forEach((method) => {
      try {
        // before restoring the clock, we need to
        // reset the hadOwnProperty in case a
        // the application code eradicated the
        // overridden clock method at a later time.
        // this is a property that @sinonjs/fake-timers using internally
        // when restoring the global methods.
        // https://github.com/cypress-io/cypress/issues/2850
        const fn = clock[method]

        if (fn && fn.hadOwnProperty && currentWindow[method]) {
          currentWindow[method].hadOwnProperty = true
        }
      } catch (error) {
        // Reading currentWindow[method] throws a SecurityError once the AUT is
        // cross-origin, and flagging a frozen function the app put in its
        // place throws a TypeError. Without the flag, uninstall deletes the
        // method instead of putting the original back.
      }
    })

    return clock.uninstall()
  }

  const bind = (win) => {
    currentWindow = win
    clock = install(win, now, methods)

    return clock
  }

  const details = () => {
    return { now: clock.now, methods: clock.methods }
  }

  const setSystemTime = (now) => {
    clock.setSystemTime(now)
  }

  return {
    tick,

    tickAsync,

    restore,

    setSystemTime,

    bind,

    details,

  }
}

export type Clock = ReturnType<typeof create>
