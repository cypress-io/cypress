import { AsyncLocalStorage } from 'async_hooks'

declare global {
  namespace NodeJS {
    interface Process {
      // Electron adds process.log on Windows
      log?: (str: string) => void
    }
  }
}

const _write = process.stdout.write
const _log = process.log

/**
 * Holds what a piece of work printed while it ran under `redirect`, so it can
 * be shown later. Once closed, writes from that work go to the terminal again.
 */
export class OutputBuffer {
  private chunks: string[] = []
  private closed = false

  get isOpen () {
    return !this.closed
  }

  push (chunk: string) {
    this.chunks.push(String(chunk))
  }

  close () {
    this.closed = true
  }

  toString () {
    return this.chunks.join('')
  }
}

const redirected = new AsyncLocalStorage<OutputBuffer>()

const openRedirect = () => {
  const buffer = redirected.getStore()

  return buffer?.isOpen ? buffer : undefined
}

/**
 * Runs `fn` so that everything it, and the async work it starts, prints
 * through an active `stdout()` capture goes into `buffer`, not to the
 * terminal or to that capture.
 */
export const redirect = <T>(buffer: OutputBuffer, fn: () => T): T => {
  return redirected.run(buffer, fn)
}

/**
 * Whether the caller runs inside `redirect` with a buffer that is still open.
 */
export const isRedirected = () => openRedirect() != null

/**
 * Writes to the terminal without passing through any capture.
 */
export const writeToTerminal = (str: string) => {
  _write.call(process.stdout, str)
}

export const restore = function () {
  // restore to the originals
  process.stdout.write = _write
  process.log = _log
}

export const stdout = function () {
  const logs: string[] = []

  // lazily backup write to enable injection
  const { write } = process.stdout
  const { log } = process

  // electron adds a new process.log
  // method for windows instead of process.stdout.write
  // https://github.com/cypress-io/cypress/issues/977
  if (log) {
    process.log = function (str: string, ...rest) {
      const buffer = openRedirect()

      if (buffer) {
        buffer.push(str)

        return
      }

      logs.push(str)

      return log.call(this, str, ...rest)
    }
  }

  process.stdout.write = function (str: string, ...rest) {
    const buffer = openRedirect()

    if (buffer) {
      buffer.push(str)

      // write(chunk, [encoding], [callback]) calls back once the chunk is handled
      const callback = rest.find((arg) => typeof arg === 'function')

      if (callback) {
        process.nextTick(callback)
      }

      return true
    }

    logs.push(str)

    return write.call(this, str, ...rest)
  }

  return {
    toString () {
      return logs.join('')
    },

    data: logs,

    restore,
  }
}
