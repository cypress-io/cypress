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
      logs.push(str)

      return log.call(this, str, ...rest)
    }
  }

  process.stdout.write = function (str: string, ...rest) {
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
