import os from 'os'
import Debug from 'debug'
import { SpecOutputBuffer } from '../output'
import type { SpecQueue } from '../spec-queue'
import type { WorkerExit, WorkerProcess } from '../worker-launch'
import { handleMessages } from './dispatch'
import type { MessageHandlers } from './dispatch'

const debug = Debug('cypress:server:workers')

/**
 * What to print when a spawned worker exits; a worker that fails to start would otherwise go unnoticed, its specs run by the others.
 * A worker's exit code is its failed test count, so only a worker that never reported finishing exited early.
 */
export const workerExitNotice = (index: number, { code, signal, abandoned, finished, recorded = false, startError }: WorkerExit & { abandoned?: string, finished: boolean, recorded?: boolean }) => {
  if (startError) {
    return `${os.EOL}Worker ${index} could not start (${startError.message}); the other workers ran its share of the specs.${os.EOL}`
  }

  if (abandoned) {
    const cloud = recorded ? ` Cypress Cloud never got its results, so the recorded run stays open until Cloud times it out.` : ''

    return `${os.EOL}Worker ${index} exited while running ${abandoned}; the spec is marked as failed.${cloud}${os.EOL}`
  }

  if (!finished) {
    return `${os.EOL}Worker ${index} exited early (${signal ?? `code ${code}`}); the other workers ran its share of the specs.${os.EOL}`
  }

  return undefined
}

/** Starts workers 1 to `count`, prints each one's spec output whole, and marks the spec a worker was running as failed if it exits mid-spec. */
export function spawnWorkerPool ({ count, launch, handlers, queue, print, recorded }: {
  count: number
  launch: (index: number) => WorkerProcess
  handlers: MessageHandlers
  queue: SpecQueue
  print: (block: string) => void
  recorded: boolean
}) {
  const workers = Array.from({ length: count }, (_, i) => i + 1).map((index) => {
    const worker = launch(index)
    const output = new SpecOutputBuffer(print)

    worker.onOutput((chunk) => output.write(chunk))
    handleMessages(worker, index, handlers)

    const done = worker.exited.then((exit) => {
      output.flush()
      debug('worker %d exited %o', index, exit)

      const abandoned = queue.abandon(index, new Error(`The Cypress worker process running this spec exited unexpectedly (${exit.signal ?? `code ${exit.code}`}).`))
      const notice = workerExitNotice(index, { ...exit, abandoned, finished: queue.hasFinished(index), recorded })

      if (notice) print(notice)
    })

    return { worker, done }
  })

  return {
    /** Resolves once every spawned worker has exited. */
    exited: Promise.all(workers.map(({ done }) => done)).then(() => undefined),
    disconnectAll: () => workers.forEach(({ worker }) => worker.disconnect()),
  }
}
