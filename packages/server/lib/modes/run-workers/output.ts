import { isRedirected } from '../../capture'
import { SPEC_END_DELIMITER } from './protocol'

/** Splits a worker's stdout into whole-spec blocks. */
export class SpecOutputBuffer {
  private pending = ''

  constructor (private onBlock: (block: string) => void) {}

  write (chunk: string) {
    this.pending += chunk

    let end: number

    while ((end = this.pending.indexOf(SPEC_END_DELIMITER)) !== -1) {
      this.onBlock(this.pending.slice(0, end))
      this.pending = this.pending.slice(end + SPEC_END_DELIMITER.length)
    }
  }

  flush () {
    if (this.pending) {
      this.onBlock(this.pending)
      this.pending = ''
    }
  }
}

/**
 * Holds what is written to stdout until the returned function is called, which restores stdout and returns what was held.
 * Writes made under `capture.redirect` pass through, so they reach that redirect's buffer.
 */
export function holdStdout (): () => string {
  const held: string[] = []
  const { write } = process.stdout
  const { log } = process

  process.stdout.write = ((chunk: string | Uint8Array, ...args: unknown[]) => {
    // record mode uploads the previous spec's artifacts while this spec runs, and
    // what that upload prints belongs to the previous spec, so the capture below keeps it
    if (isRedirected()) return Reflect.apply(write, process.stdout, [chunk, ...args])

    held.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString())

    const callback = args.find((arg): arg is () => void => typeof arg === 'function')

    callback?.()

    return true
    // Safe because the replacement accepts the arguments of every `write` overload and returns its boolean
  }) as typeof process.stdout.write

  // Electron writes through process.log instead of stdout on Windows
  if (log) {
    process.log = (str: string) => {
      if (isRedirected()) return log(str)

      held.push(str)
    }
  }

  return () => {
    process.stdout.write = write
    process.log = log

    return held.join('')
  }
}

/** Prints whole blocks as they arrive, except while paused, when they wait and print in order on resume. */
export class BlockPrinter {
  private paused: string[] | undefined

  constructor (private write: (block: string) => void) {}

  print (block: string) {
    if (this.paused) {
      this.paused.push(block)
    } else {
      this.write(block)
    }
  }

  pause () {
    this.paused ??= []
  }

  resume () {
    const blocks = this.paused ?? []

    this.paused = undefined
    blocks.forEach((block) => this.write(block))
  }
}

/** The coordinator's view of its own stdout. */
export interface CoordinatorStdout {
  /** Prints worker blocks and notices. */
  print: (s: string) => void
  /** Holds everything written to stdout until the returned function is called, which returns what was held. */
  hold: () => () => string
  /** Writes through whatever handles stdout at that moment, such as record mode's capture of a spec's output. */
  writeLive: (s: string) => void
}

export const processStdout = (): CoordinatorStdout => {
  return {
    print: process.stdout.write.bind(process.stdout),
    hold: holdStdout,
    writeLive: (s) => process.stdout.write(s),
  }
}
