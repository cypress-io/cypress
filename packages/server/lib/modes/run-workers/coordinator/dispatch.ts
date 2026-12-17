import Debug from 'debug'
import type { RequestName, RequestParams, RequestResult, WorkerNotice } from '../protocol'
import { serializeError } from '../protocol'
import type { SpecQueue } from '../spec-queue'
import type { WorkerProcess } from '../worker-launch'

const debug = Debug('cypress:server:workers')

/** One handler per message a worker can send. A new message type doesn't compile until it has one. */
export interface MessageHandlers {
  requests: { [K in RequestName]: (params: RequestParams<K>, workerIndex: number) => RequestResult<K> | PromiseLike<RequestResult<K>> }
  notices: { [K in WorkerNotice['type']]: (notice: Extract<WorkerNotice, { type: K }>, workerIndex: number) => void }
}

export function createMessageHandlers ({ queue, runStarted, bundle, compileDevServerSpecs }: {
  queue: SpecQueue
  runStarted: Promise<void>
  bundle: (filePath: string) => PromiseLike<string>
  compileDevServerSpecs: () => void | Promise<void>
}): MessageHandlers {
  return {
    requests: {
      awaitRunStart: () => runStarted,
      claim: (_params, workerIndex) => queue.claim(workerIndex),
      bundle: ({ filePath }) => bundle(filePath),
      devServerSpecs: async (_params, workerIndex) => {
        try {
          await compileDevServerSpecs()
        } catch (err) {
          debug('could not update the dev server specs for worker %d: %o', workerIndex, err)
        }
      },
    },
    notices: {
      started: ({ spec }, workerIndex) => queue.start(workerIndex, spec),
      specResult: ({ results }, workerIndex) => queue.complete(workerIndex, results),
      finished: (_notice, workerIndex) => queue.finish(workerIndex),
    },
  }
}

/** Routes each message from a worker to its handler, and replies to requests with the handler's result or error. */
export function handleMessages (worker: WorkerProcess, workerIndex: number, handlers: MessageHandlers) {
  worker.onMessage((message) => {
    if (message.type === 'request') {
      // Safe because `message.params` is typed from `message.name`; TypeScript can't carry that link through the index
      const handler = handlers.requests[message.name] as (params: unknown, workerIndex: number) => unknown

      Promise.resolve().then(() => handler(message.params, workerIndex)).then(
        (result) => worker.send({ type: 'reply', id: message.id, result }),
        (err) => worker.send({ type: 'reply', id: message.id, error: serializeError(err) }),
      )

      return
    }

    // Safe because the handler is looked up by `message.type`, which TypeScript can't carry through the index either
    const handler = handlers.notices[message.type] as ((notice: WorkerNotice, workerIndex: number) => void) | undefined

    if (!handler) {
      debug('ignoring unknown message from worker %d: %o', workerIndex, message)

      return
    }

    handler(message, workerIndex)
  })
}
