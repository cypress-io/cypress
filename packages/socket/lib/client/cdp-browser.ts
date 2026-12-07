/// <reference lib="dom" />
import Debug from 'debug'
import { v4 as uuidv4 } from 'uuid'
import { decode, encode } from '../utils'
import type { DefaultEventsMap } from '@socket.io/component-emitter'
import { Emitter } from '@socket.io/component-emitter'

const debug = Debug('cypress:socket:cdp-browser')

// Match the shape socket.io-client's `Socket` exposes (it also extends this Emitter), so
// `client()` and `createWebsocket()` can return either a real Socket or a CDPBrowserSocket.
export type SocketShape = Emitter<DefaultEventsMap, DefaultEventsMap>

type CDPSocketNamespaceKey = `cypressSocket-${string}`
type CDPSendToServerNamespaceKey = `cypressSendToServer-${string}`

declare global {
  interface Window {
    [key: CDPSocketNamespaceKey]: { send?: (payload: string) => void }
    [key: CDPSendToServerNamespaceKey]: (payload: string) => void
  }
}

export class CDPBrowserSocket extends Emitter<DefaultEventsMap, DefaultEventsMap> implements SocketShape {
  private _namespace: string

  constructor (namespace: string) {
    super()

    this._namespace = namespace

    const decodePayload = async (payload: string): Promise<any> => {
      return decode(JSON.parse(payload))
    }

    // The server calls this through `Runtime.evaluate` without awaiting the
    // result. The rejection handler covers only a payload that fails to parse
    // or decode; an error thrown by a listener still surfaces as an unhandled
    // rejection.
    const send = (payload: string) => {
      decodePayload(payload).then(([event, callbackEvent, args]) => {
        super.emit(event, ...args)

        return this.emit(callbackEvent)
      }, (error) => {
        debug('dropping message from server that failed to decode %o', { error })
      })
    }

    let cypressSocket = window[`cypressSocket-${this._namespace}`]

    if (!cypressSocket) {
      cypressSocket = {}
      window[`cypressSocket-${this._namespace}`] = cypressSocket
    }

    if (!cypressSocket.send) {
      cypressSocket.send = send
    }
  }

  connect () {
    // Set timeout so that the connect event is emitted after the constructor returns and the user has a chance to attach a listener
    setTimeout(() => {
      super.emit('connect')
    }, 0)
  }

  // @ts-expect-error - TODO: emit is async, so it returns a Promise where Emitter's emit returns this
  emit = async (event: string, ...args: any[]) => {
    // Generate a unique key for this event
    const uuid = uuidv4()
    let callback

    if (typeof args[args.length - 1] === 'function') {
      callback = args.pop()
    }

    if (callback) {
      this.once(uuid, callback)
    }

    await encode([event, uuid, args], this._namespace).then((encoded: any) => {
      // Playwright-exposed bindings return a page-side promise that rejects when the
      // page or context is torn down mid-send; swallow it so it doesn't surface as an
      // unhandled rejection in the runner. CDP bindings return undefined synchronously.
      Promise.resolve(window[`cypressSendToServer-${this._namespace}`](JSON.stringify(encoded))).catch(() => {})
    })

    return this
  }
}
