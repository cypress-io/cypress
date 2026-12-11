import Promise from 'bluebird'
import type { RemoteClockDetails } from '@packages/types'
import type { ICypress } from '../../cypress'

const isClockDetails = (value: unknown): value is RemoteClockDetails => {
  return typeof value === 'object' && value !== null && typeof Reflect.get(value, 'now') === 'number' && Array.isArray(Reflect.get(value, 'methods'))
}

// The clock's calls that haven't reached the AUT yet. A call made inside a `.then` returns before the AUT has
// run it, so the driver waits on these before the next command and at the end of the test.
export const createClockRequests = () => {
  // in the order the calls were made, so a flush throws the first call's error
  let calls: Array<{ done: Promise<unknown>, failure?: { error: unknown } }> = []

  // resolves once every call has finished, whether or not it failed
  const settled = () => Promise.all(calls.map(({ done }) => done)).then(() => {})

  const take = () => {
    return settled().then(() => {
      const finished = calls.filter(({ done }) => !done.isPending())

      calls = calls.filter(({ done }) => done.isPending())

      return finished.find(({ failure }) => failure)?.failure
    })
  }

  return {
    track (request: PromiseLike<unknown>) {
      const call: { done: Promise<unknown>, failure?: { error: unknown } } = {
        done: Promise.resolve(request).catch((error) => {
          call.failure = { error }
        }),
      }

      calls.push(call)
    },

    settled,

    // throws what the first call that failed threw
    flush: () => {
      return take().then((failure) => {
        if (failure) {
          throw failure.error
        }
      })
    },

    // for after the test has ended, when an error has no test left to fail
    drain: () => take().then(() => {}),
  }
}

export type ClockRequests = ReturnType<typeof createClockRequests>

// mirrors how @sinonjs/fake-timers reads `now`, so an invalid one throws from the call as it does in legacy
const toEpoch = (now: unknown): number => {
  if (!now) {
    return 0
  }

  if (typeof now === 'number') {
    return now
  }

  // a Date from the AUT's window isn't an instance of the spec's Date
  const getTime: unknown = typeof now === 'object' ? Reflect.get(now, 'getTime') : undefined

  if (typeof getTime === 'function') {
    return Number(getTime.call(now))
  }

  throw new TypeError('now should be milliseconds since UNIX epoch')
}

// cy.clock under the experimental driver. The clock runs in the AUT (the server installs it there and in
// every page the AUT loads while it's on). `tick`, `setSystemTime` and `restore` update `details()` and return
// right away, as legacy's do, and the AUT runs them in the background (see createClockRequests).
export const createRemoteClock = (Cypress: Pick<ICypress, 'automation'>, requests: ClockRequests, now: number | undefined, methods: string[] | undefined) => {
  let details: RemoteClockDetails = { now: now ?? 0, methods: [] }
  // a reply only describes the clock if no call was made after the one it answers
  let latest = 0

  const send = (message: string, data: object) => {
    const id = ++latest

    return Promise.resolve(Cypress.automation(message, data)).then((result) => {
      if (id === latest && isClockDetails(result)) {
        details = result
      }
    })
  }

  return {
    installed: send('remote:clock:install', { now, methods }),
    tick: (ms: number) => {
      if (ms < 0) {
        throw new TypeError('Negative ticks are not supported')
      }

      details = { ...details, now: details.now + Math.floor(ms) }
      requests.track(send('remote:clock:tick', { ms }))

      return details.now
    },
    setSystemTime: (now?: number | Date) => {
      const epoch = toEpoch(now)

      details = { ...details, now: epoch }
      requests.track(send('remote:clock:set:system:time', { now: epoch }))
    },
    restore: () => {
      // legacy's details() keeps the time the clock was restored at
      latest++
      requests.track(Cypress.automation('remote:clock:restore', {}))
    },
    // a preload script installs the clock in each new page, so there's no window to bind it to
    bind: () => {},
    details: () => details,
  }
}

export type RemoteClock = ReturnType<typeof createRemoteClock>
