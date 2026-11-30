/// <reference lib="dom" />
import { decode, encode } from '../utils'
import type { DefaultEventsMap } from '@socket.io/component-emitter'
import { Emitter } from '@socket.io/component-emitter'

// An RFC 4122 version 4 UUID. Not crypto.randomUUID(), which is undefined outside secure
// contexts, such as a runner served from a plain-http, non-localhost AUT origin.
export const uuidv4 = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(16))

  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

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

    const send = async (payload: string) => {
      const parsed = JSON.parse(payload)

      await decode(parsed).then(async (decoded: any) => {
        const [event, callbackEvent, args] = decoded

        super.emit(event, ...args)
        await this.emit(callbackEvent)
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
