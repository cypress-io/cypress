import { describe, it, expect, vi } from 'vitest'
import Bluebird from 'bluebird'
import { createClockRequests, createRemoteClock } from '../../../../src/cy/remote/clock'

const NEW_YEAR = Date.UTC(2020, 0, 1)
const SOCKET_CLOSED = 'WebSocket is not open: readyState 3 (CLOSED)'

// Bluebird runs its callbacks on a later task, not a microtask
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0))

const deferred = () => {
  let resolve: (value: unknown) => void = () => {}
  let reject: (error: Error) => void = () => {}
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })

  return { promise, resolve, reject }
}

// each automation call gets its own deferred reply, answered by the test
const createClock = (now: number | undefined = NEW_YEAR) => {
  const replies: Array<{ message: string, data: unknown } & ReturnType<typeof deferred>> = []
  const automation = vi.fn((message: string, data: unknown) => {
    const reply = { message, data, ...deferred() }

    replies.push(reply)

    return Bluebird.resolve(reply.promise)
  })
  const requests = createClockRequests()
  const clock = createRemoteClock({ automation }, requests, now, undefined)

  replies[0].resolve({ now: NEW_YEAR, methods: ['setTimeout', 'Date'] })

  return { clock, requests, replies, automation }
}

describe('remote clock', () => {
  it('returns the new time from tick before the AUT has ticked', async () => {
    const { clock, replies } = createClock()

    await clock.installed

    expect(clock.tick(1000)).toBe(NEW_YEAR + 1000)
    expect(clock.details().now).toBe(NEW_YEAR + 1000)
    expect(replies[1]).toMatchObject({ message: 'remote:clock:tick', data: { ms: 1000 } })
  })

  it('takes the time the AUT reports after a tick', async () => {
    const { clock, requests, replies } = createClock()

    await clock.installed
    clock.tick(1000)
    replies[1].resolve({ now: NEW_YEAR + 1001, methods: ['setTimeout', 'Date'] })
    await requests.flush()

    expect(clock.details().now).toBe(NEW_YEAR + 1001)
  })

  it('updates details on setSystemTime right away, and ignores the reply to a tick sent before it', async () => {
    const { clock, requests, replies } = createClock()

    await clock.installed
    clock.tick(1000)
    clock.setSystemTime(new Date(5000))

    expect(clock.details().now).toBe(5000)
    expect(replies[2]).toMatchObject({ message: 'remote:clock:set:system:time', data: { now: 5000 } })

    replies[1].resolve({ now: NEW_YEAR + 1000, methods: ['setTimeout', 'Date'] })
    await nextTask()
    expect(clock.details().now).toBe(5000)

    replies[2].resolve({ now: 5000, methods: ['setTimeout', 'Date'] })
    await requests.flush()
    expect(clock.details().now).toBe(5000)
  })

  it('keeps details after restore, ignoring replies that arrive later', async () => {
    const { clock, requests, replies } = createClock()

    await clock.installed
    clock.tick(1000)
    clock.restore()
    replies[1].resolve({ now: NEW_YEAR + 1500, methods: ['setTimeout', 'Date'] })
    replies[2].resolve(undefined)
    await requests.flush()

    expect(replies[2].message).toBe('remote:clock:restore')
    expect(clock.details()).toEqual({ now: NEW_YEAR + 1000, methods: ['setTimeout', 'Date'] })
  })

  it('throws an invalid argument from the call, without sending it', async () => {
    const { clock, automation } = createClock()

    await clock.installed

    expect(() => clock.setSystemTime('tomorrow' as unknown as number)).toThrow('now should be milliseconds since UNIX epoch')
    expect(() => clock.tick(-1)).toThrow('Negative ticks are not supported')
    expect(automation).toHaveBeenCalledOnce()
    expect(clock.details().now).toBe(NEW_YEAR)
  })
})

describe('clock requests', () => {
  it('waits for every pending call on flush', async () => {
    const { clock, requests, replies } = createClock()
    const flushed = vi.fn()

    await clock.installed
    clock.setSystemTime(5000)
    clock.restore()
    requests.flush().then(flushed)

    replies[1].resolve({ now: 5000, methods: ['setTimeout', 'Date'] })
    await nextTask()
    expect(flushed).not.toHaveBeenCalled()

    replies[2].resolve(undefined)
    await requests.flush()
    expect(flushed).toHaveBeenCalled()
  })

  it('throws the first error a call threw on flush, once', async () => {
    const { clock, requests, replies } = createClock()

    await clock.installed
    clock.setSystemTime(5000)
    clock.restore()
    replies[1].reject(new Error(SOCKET_CLOSED))
    replies[2].reject(new Error('second failure'))

    await expect(requests.flush()).rejects.toThrow(SOCKET_CLOSED)
    await expect(requests.flush()).resolves.toBeUndefined()
  })

  it('discards errors on drain', async () => {
    const { clock, requests, replies } = createClock()

    await clock.installed
    clock.restore()
    replies[1].reject(new Error(SOCKET_CLOSED))

    await requests.drain()
    await expect(requests.flush()).resolves.toBeUndefined()
  })
})
