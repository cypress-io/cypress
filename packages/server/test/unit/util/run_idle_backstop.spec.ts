import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getIdleLimitMs, RunIdleBackstop } from '../../../lib/util/run_idle_backstop'

describe('lib/util/run_idle_backstop', () => {
  describe('getIdleLimitMs', () => {
    it('returns the limit in milliseconds from CYPRESS_IDLE_TIMEOUT', () => {
      expect(getIdleLimitMs({ CYPRESS_IDLE_TIMEOUT: '600000' })).toBe(600000)
    })

    it('leaves the backstop off when the variable is unset', () => {
      expect(getIdleLimitMs({})).toBeUndefined()
    })

    it('leaves the backstop off for 0', () => {
      expect(getIdleLimitMs({ CYPRESS_IDLE_TIMEOUT: '0' })).toBeUndefined()
    })

    it('leaves the backstop off for a value that is not a positive number', () => {
      expect(getIdleLimitMs({ CYPRESS_IDLE_TIMEOUT: 'ten minutes' })).toBeUndefined()
      expect(getIdleLimitMs({ CYPRESS_IDLE_TIMEOUT: '-5000' })).toBeUndefined()
    })
  })

  describe('RunIdleBackstop', () => {
    const limitMs = 60_000

    let onFire: ReturnType<typeof vi.fn>
    let backstop: RunIdleBackstop

    beforeEach(() => {
      vi.useFakeTimers()
      onFire = vi.fn()
      backstop = new RunIdleBackstop({ limitMs, onFire })
    })

    afterEach(() => {
      backstop.disarm()
      vi.useRealTimers()
    })

    it('fires once the limit passes with no progress', () => {
      backstop.arm()

      vi.advanceTimersByTime(limitMs - 5000)
      expect(onFire).not.toHaveBeenCalled()

      vi.advanceTimersByTime(5000)
      expect(onFire).toHaveBeenCalledOnce()
      expect(onFire.mock.calls[0][0]).toBeGreaterThanOrEqual(limitMs)
      expect(backstop.fired).toBe(true)
    })

    it('restarts the limit on each progress', () => {
      backstop.arm()

      vi.advanceTimersByTime(limitMs - 5000)
      backstop.progress()
      vi.advanceTimersByTime(limitMs - 5000)

      expect(onFire).not.toHaveBeenCalled()

      vi.advanceTimersByTime(5000)
      expect(onFire).toHaveBeenCalledOnce()
    })

    it('fires only once', () => {
      backstop.arm()

      vi.advanceTimersByTime(limitMs * 3)

      expect(onFire).toHaveBeenCalledOnce()
    })

    it('does not re-arm after firing', () => {
      backstop.arm()
      vi.advanceTimersByTime(limitMs)

      backstop.arm()
      vi.advanceTimersByTime(limitMs * 2)

      expect(onFire).toHaveBeenCalledOnce()
    })

    it('starts counting from arm, not from construction', () => {
      vi.advanceTimersByTime(limitMs * 2)
      backstop.arm()
      vi.advanceTimersByTime(limitMs - 5000)

      expect(onFire).not.toHaveBeenCalled()
    })

    it('does not fire once disarmed', () => {
      backstop.arm()
      vi.advanceTimersByTime(limitMs - 5000)
      backstop.disarm()
      vi.advanceTimersByTime(limitMs * 2)

      expect(onFire).not.toHaveBeenCalled()
      expect(backstop.fired).toBe(false)
    })

    it('checks at least as often as a limit shorter than the usual interval', () => {
      const shortBackstop = new RunIdleBackstop({ limitMs: 1000, onFire })

      shortBackstop.arm()
      vi.advanceTimersByTime(1000)

      expect(onFire).toHaveBeenCalledOnce()

      shortBackstop.disarm()
    })
  })
})
