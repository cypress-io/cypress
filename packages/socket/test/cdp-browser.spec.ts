import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { CDPBrowserSocket } from '../lib/client/cdp-browser'
import { decode, encode } from '../lib/utils'

const NAMESPACE = '/__socket/default'

const flush = () => new Promise((resolve) => setImmediate(resolve))

describe('CDPBrowserSocket', () => {
  let sendToServer: ReturnType<typeof vi.fn>

  // The server delivers a message by evaluating `window['cypressSocket-<namespace>'].send(payload)`
  const sendFromServer = (payload: string) => {
    window[`cypressSocket-${NAMESPACE}`].send!(payload)
  }

  const encodeFromServer = async (event: string, callbackEvent: string, args: any[]) => {
    return JSON.stringify(await encode([event, callbackEvent, args], NAMESPACE))
  }

  beforeEach(() => {
    sendToServer = vi.fn()
    vi.stubGlobal('window', { [`cypressSendToServer-${NAMESPACE}`]: sendToServer })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('emits a message from the server to its listeners and acknowledges it', async () => {
    const socket = new CDPBrowserSocket(NAMESPACE)
    const listener = vi.fn()

    socket.on('backend:request', listener)

    sendFromServer(await encodeFromServer('backend:request', '3b241101-e2bb-4255-8caf-4136c566a962', ['get:fixture', 'users.json']))

    await vi.waitFor(() => {
      expect(sendToServer).toHaveBeenCalledOnce()
    })

    expect(listener).toHaveBeenCalledExactlyOnceWith('get:fixture', 'users.json')

    const [event, , args] = await decode(JSON.parse(sendToServer.mock.calls[0][0]))

    expect(event).toBe('3b241101-e2bb-4255-8caf-4136c566a962')
    expect(args).toEqual([])
  })

  it('drops a message whose payload fails to parse without rejecting', async () => {
    const socket = new CDPBrowserSocket(NAMESPACE)
    const listener = vi.fn()

    socket.on('backend:request', listener)

    sendFromServer('{"truncated":')

    await flush()

    expect(listener).not.toHaveBeenCalled()
    expect(sendToServer).not.toHaveBeenCalled()
  })

  it('leaves an error thrown by a listener to the unhandled rejection handler', async () => {
    const socket = new CDPBrowserSocket(NAMESPACE)
    const listenerError = new Error('Cannot read properties of undefined (reading \'specs\')')

    socket.on('backend:request', () => {
      throw listenerError
    })

    // vitest fails the run on any unhandled rejection, so stand in for its
    // handler while this one is expected
    const vitestHandlers = process.listeners('unhandledRejection')

    process.removeAllListeners('unhandledRejection')

    try {
      const rejection = new Promise((resolve) => process.once('unhandledRejection', resolve))

      sendFromServer(await encodeFromServer('backend:request', '3b241101-e2bb-4255-8caf-4136c566a962', []))

      await expect(rejection).resolves.toBe(listenerError)
      expect(sendToServer).not.toHaveBeenCalled()
    } finally {
      process.removeAllListeners('unhandledRejection')
      vitestHandlers.forEach((handler) => process.on('unhandledRejection', handler))
    }
  })
})
