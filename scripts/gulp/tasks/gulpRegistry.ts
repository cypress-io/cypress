import type { ChildProcess } from 'child_process'
import treeKill from 'tree-kill'
import gulp from 'gulp'
import fs from 'fs'
import os from 'os'
import tty from 'tty'

// No child is detached, so a ^C typed in the terminal reaches them too
const SIGINT_GRACE_MS = 10000

const childProcesses = new Set<ChildProcess>()
const exitedPids = new Set<number>()

let hasExited = false
let interrupted = false

export function addChildProcess (child: ChildProcess) {
  if (hasExited) {
    if (child.pid) {
      treeKill(child.pid)
    }

    return
  }

  childProcesses.add(child)
  child.on('exit', async (code) => {
    if (!hasExited) {
      await exitAndRemoveProcess(child)
    }
  })
}

export async function exitAndRemoveProcess (child: ChildProcess) {
  if (!child.pid) {
    return
  }

  if (exitedPids.has(child.pid)) {
    return
  }

  if (!childProcesses.has(child)) {
    throw new Error(`Cannot remove child process ${child.pid}, it was never registered`)
  }

  childProcesses.delete(child)

  const dfd = Promise.withResolvers()

  exitedPids.add(child.pid)
  treeKill(child.pid, (err) => {
    if (err) {
      console.error(err)
    }

    dfd.resolve()
  })

  return dfd.promise
}

export async function exitAllProcesses () {
  await Promise.all(Array.from(childProcesses).map(exitAndRemoveProcess))
}

process.stdin.resume() // so the program will not close instantly

const _task = gulp.task

// So that we auto-exit on single tasks
// @ts-expect-error - a variadic wrapper does not match the overloads of gulp.task
gulp.task = function (...args) {
  if (args.length === 1 && typeof args[0] === 'function') {
    process.stdin.pause()
  }

  // @ts-expect-error - an open-ended rest is not assignable to the parameter tuple of gulp.task
  return _task.apply(this, args)
}

export async function exitAfterAll () {
  process.stdin.pause()
}

async function exitHandler (exitCode: number) {
  // do not execute if the signal handler has already been called
  if (hasExited) {
    return
  }

  hasExited = true
  await exitAllProcesses()
  process.exit(exitCode)
}

function waitForChildrenToExit (timeoutMs: number): Promise<void> {
  const running = Array.from(childProcesses).filter((child) => child.exitCode === null && child.signalCode === null)

  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs)

    void Promise.all(running.map((child) => new Promise((onExit) => child.once('exit', onExit)))).then(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

// yarn 1 exits on ^C without waiting for its script, so the shell can be back at its prompt
// before this process exits. Node then restores the terminal settings it started with, which
// undoes the shell's line editor mode and makes typed keys show up as escape codes.
// Node skips stdio that is no longer open.
function releaseTerminal () {
  for (const fd of [0, 1, 2]) {
    if (tty.isatty(fd)) {
      // eslint-disable-next-line no-restricted-syntax -- runs in an 'exit' listener, which cannot wait
      fs.closeSync(fd)
    }
  }
}

async function signalHandler (signal: NodeJS.Signals) {
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(false)
  }

  // A second interrupt stops waiting on children that are slow to shut down
  const waitForChildren = signal === 'SIGINT' && !interrupted

  if (!interrupted) {
    interrupted = true
    process.on('exit', releaseTerminal)
  }

  hasExited = true
  try {
    if (waitForChildren) {
      await waitForChildrenToExit(SIGINT_GRACE_MS)
    }

    await exitAllProcesses()
  } catch (error) {
    console.error(`An error occurred while handling signal ${signal}: ${error}`)
    process.exit(1)
  }

  process.exit(128 + os.constants.signals[signal])
}

async function uncaughtExceptionHandler (error: Error) {
  hasExited = true
  console.log(`Uncaught exception ${error.message}`)
  await exitAllProcesses()
  process.exit(6)
}

// do something when app is closing
process.on('exit', exitHandler)

// catches ctrl+c event
process.on('SIGINT', signalHandler)

// catches "kill pid" (for example: nodemon restart)
process.on('SIGUSR1', signalHandler)
process.on('SIGUSR2', signalHandler)

// catches uncaught exceptions
process.on('uncaughtException', uncaughtExceptionHandler)
