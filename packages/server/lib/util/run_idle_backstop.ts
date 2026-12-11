import Debug from 'debug'

const debug = Debug('cypress:server:run-idle-backstop')

export const IDLE_LIMIT_ENV_VAR = 'CYPRESS_IDLE_TIMEOUT'

// Kept short so a low limit, such as a system test's, still fires soon after it is reached
const MAX_CHECK_INTERVAL_MS = 5000

/**
 * Reads the idle limit in milliseconds from `CYPRESS_IDLE_TIMEOUT`. Returns `undefined`, which
 * leaves the backstop off, when the variable is unset, `0` or not a positive number.
 */
export function getIdleLimitMs (env: NodeJS.ProcessEnv = process.env): number | undefined {
  const limitMs = Number(env[IDLE_LIMIT_ENV_VAR])

  return Number.isFinite(limitMs) && limitMs > 0 ? limitMs : undefined
}

/**
 * Calls `onFire` once when `progress()` has not been called for `limitMs`.
 *
 * Only the server can notice a hung run: a page whose main thread is blocked runs no timers of
 * its own. The clock is `performance.now()`, which is monotonic, so a wall-clock change can't
 * fire the backstop or hold it off.
 */
export class RunIdleBackstop {
  private lastProgressAt = 0
  private interval: NodeJS.Timeout | undefined
  private hasFired = false

  constructor (private readonly options: { limitMs: number, onFire: (idleMs: number) => void }) {}

  get fired () {
    return this.hasFired
  }

  arm () {
    if (this.interval || this.hasFired) return

    debug('arming with a limit of %dms', this.options.limitMs)

    this.lastProgressAt = performance.now()

    // unref'd so a pending check never keeps the process alive once the run has ended
    this.interval = setInterval(() => this.check(), Math.min(MAX_CHECK_INTERVAL_MS, this.options.limitMs)).unref()
  }

  disarm () {
    clearInterval(this.interval)
    this.interval = undefined
  }

  progress () {
    this.lastProgressAt = performance.now()
  }

  private check () {
    const idleMs = performance.now() - this.lastProgressAt

    if (idleMs < this.options.limitMs) return

    debug('no progress for %dms, firing', idleMs)

    this.hasFired = true
    this.disarm()
    this.options.onFire(idleMs)
  }
}
