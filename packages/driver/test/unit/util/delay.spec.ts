import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'

import { delay } from '../../../src/util/delay'

describe('src/util/delay', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns a native promise', () => {
    expect(delay(0)).toBeInstanceOf(Promise)
  })

  it('resolves only once the given time has passed', async () => {
    const onResolve = vi.fn()

    const delayed = delay(50).then(onResolve)

    await vi.advanceTimersByTimeAsync(49)
    expect(onResolve).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    await delayed
    expect(onResolve).toHaveBeenCalledWith(undefined)
  })

  it('resolves asynchronously when given 0', async () => {
    const onResolve = vi.fn()

    const delayed = delay(0).then(onResolve)

    await Promise.resolve()
    expect(onResolve).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(0)
    await delayed
    expect(onResolve).toHaveBeenCalled()
  })
})
