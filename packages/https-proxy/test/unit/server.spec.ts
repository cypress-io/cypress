import { describe, it, expect, beforeEach, vi } from 'vitest'
import EE from 'events'
import { create as createServer } from '../../lib/server'
import { CA } from '../../lib/ca'
import type { Server } from '../../lib/server'
import type { Socket } from 'net'
import type { IncomingMessage } from 'http'

vi.mock('../../lib/ca')

type OnError = (err: Error, socket: Socket, head: Buffer, port: string) => void

describe('lib/server', () => {
  let port: number
  let ca: CA
  let setup: (options?: any) => Promise<Server>

  beforeEach(function () {
    vi.unstubAllEnvs()
    setup = async (options = {}) => {
      ca = await CA.create()
      port = 12345

      return createServer(ca, port, options)
    }
  })

  describe('#listen', () => {
    it('calls options.onUpgrade with req, socket head', async function () {
      const onUpgrade = vi.fn()

      const srv = await setup({ onUpgrade })

      srv._sniServer.emit('upgrade', 1, 2, 3)

      expect(onUpgrade).toHaveBeenCalledWith(1, 2, 3)
    })

    it('calls options.onRequest with req, res', async function () {
      const onRequest = vi.fn()
      const req = { url: 'https://www.foobar.com', headers: { host: 'www.foobar.com' } }
      const res = {}

      const srv = await setup({ onRequest })

      srv._sniServer.emit('request', req, res)

      expect(onRequest).toHaveBeenCalledWith(req, res)
    })

    it('calls options.onError with err and port and destroys the client socket', async function () {
      const socket = new EE() as Socket

      socket.destroy = vi.fn()
      const head: Buffer = Buffer.from('')

      let onError!: OnError
      const onErrorArgs = new Promise<Parameters<OnError>>((resolve) => {
        onError = (...args) => resolve(args)
      })

      const srv = await setup({ onError })

      srv._makeConnection(socket, head, '8444', 'localhost')

      const [err, socket2, head2, port] = await onErrorArgs

      expect(err.message).toEqual('connect ECONNREFUSED 127.0.0.1:8444')

      expect(socket).toEqual(socket2)
      expect(head).toEqual(head2)
      expect(port).toEqual('8444')

      expect(socket.destroy).toHaveBeenCalledOnce()
    })

    // https://github.com/cypress-io/cypress/issues/3250
    it('does not crash when an erroneous URL is provided, just destroys socket', async function () {
      const socket = new EE() as Socket

      socket.destroy = vi.fn()
      const head: Buffer = Buffer.from('')

      let onError!: OnError
      const onErrorArgs = new Promise<Parameters<OnError>>((resolve) => {
        onError = (...args) => resolve(args)
      })

      const srv = await setup({ onError })

      srv._makeConnection(socket, head, '443', '%7Balgolia_application_id%7D-dsn.algolia.net')

      const [err, socket2, head2, port] = await onErrorArgs

      expect(err.message).toEqual('getaddrinfo ENOTFOUND %7Balgolia_application_id%7D-dsn.algolia.net')

      expect(socket).toEqual(socket2)
      expect(head).toEqual(head2)
      expect(port).toEqual('443')

      expect(socket.destroy).toHaveBeenCalledOnce()
    })

    // https://github.com/cypress-io/cypress/issues/9220
    it('does not crash when a blank URL is parsed and instead only destroys the socket', async function () {
      const socket = new EE() as Socket

      socket.destroy = vi.fn()
      const head: Buffer = Buffer.from('')

      const srv = await setup()

      srv.connect({ url: '%20:443' } as IncomingMessage, socket, head)
      expect(socket.destroy).toHaveBeenCalledOnce()
    })
  })
})
