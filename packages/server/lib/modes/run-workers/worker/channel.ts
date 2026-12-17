import type { CoordinatorMessage, RequestName, RequestParams, RequestResult, WorkerMessage, WorkerNotice } from '../protocol'
import { deserializeError } from '../protocol'

/** A spawned worker's one connection to its coordinator. Every client in the worker shares it, so request ids never collide. */
export interface CoordinatorChannel {
  request: <K extends RequestName>(name: K, params: RequestParams<K>) => Promise<RequestResult<K>>
  /** Resolves once the message is sent, so it isn't lost when the worker exits right after. */
  notify: (notice: WorkerNotice) => Promise<void>
}

/** The worker's end of the IPC channel its coordinator opened: `process` in a spawned worker. */
export interface IpcEndpoint {
  send?(message: WorkerMessage, sendHandle?: undefined, options?: undefined, callback?: (error: Error | null) => void): boolean
  on(event: 'message', listener: (message: CoordinatorMessage) => void): unknown
}

export function connectToCoordinator (channel: IpcEndpoint = process): CoordinatorChannel {
  if (typeof channel.send !== 'function') {
    throw new Error('A Cypress worker must be started by a coordinator with an IPC channel.')
  }

  const send = channel.send.bind(channel)
  const pending = new Map<number, { resolve: (result: unknown) => void, reject: (err: Error) => void }>()
  let nextId = 0

  channel.on('message', (message: CoordinatorMessage) => {
    if (message?.type !== 'reply') return

    const request = pending.get(message.id)

    pending.delete(message.id)

    if ('error' in message) {
      request?.reject(deserializeError(message.error))
    } else {
      request?.resolve(message.result)
    }
  })

  return {
    request (name, params) {
      return new Promise((resolve, reject) => {
        const id = nextId++
        // Safe because `params` is typed from `name`; TypeScript can't carry that link into the WorkerRequest union
        const message = { type: 'request', id, name, params } as WorkerMessage

        // Safe because the coordinator's handler table types the handler for `name` to resolve with RequestResult<K>
        pending.set(id, { resolve: resolve as (result: unknown) => void, reject })
        send(message)
      })
    },
    notify (notice) {
      return new Promise((resolve) => {
        send(notice, undefined, undefined, () => resolve())
      })
    },
  }
}
