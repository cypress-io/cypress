import { BlockPrinter } from '../output'
import type { CoordinatorStdout } from '../output'

export type CoordinatorOutput = ReturnType<typeof createCoordinatorOutput>

/** Prints every worker's spec blocks whole, and holds the coordinator's own spec output until that spec ends. */
export function createCoordinatorOutput (stdout: CoordinatorStdout) {
  const printer = new BlockPrinter(stdout.print)
  let releaseHeld: (() => string) | undefined

  // goes through the current stdout, so record mode's capture of this spec's output sees it
  const releaseOwn = () => {
    const held = releaseHeld?.()

    releaseHeld = undefined

    if (held) stdout.writeLive(held)
  }

  return {
    print: (block: string) => printer.print(block),
    holdOwn: () => {
      releaseHeld = stdout.hold()
    },
    releaseOwn,
    pause: () => printer.pause(),
    resume: () => printer.resume(),
    flush: () => {
      releaseOwn()
      printer.resume()
    },
  }
}
