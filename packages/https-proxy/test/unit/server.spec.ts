import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import EE from 'events'
import { create as createServer, reset } from '../../lib/server'
import { CA } from '../../lib/ca'
import type { Server } from '../../lib/server'
import type { Socket } from 'net'
import type { IncomingMessage } from 'http'

vi.mock('../../lib/ca')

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

      return new Promise<void>(async (resolve) => {
        const onError = function (err: Error, socket2: Socket, head2: Buffer, port: string) {
          expect(err.message).toEqual('connect ECONNREFUSED 127.0.0.1:8444')

          expect(socket).toEqual(socket2)
          expect(head).toEqual(head2)
          expect(port).toEqual('8444')

          expect(socket.destroy).toHaveBeenCalledOnce()

          resolve()
        }

        const srv = await setup({ onError })

        srv._makeConnection(socket, head, '8444', 'localhost')
      })
    })

    // https://github.com/cypress-io/cypress/issues/3250
    it('does not crash when an erroneous URL is provided, just destroys socket', function () {
      const socket = new EE() as Socket

      socket.destroy = vi.fn()
      const head: Buffer = Buffer.from('')

      return new Promise<void>(async (resolve) => {
        const onError = function (err: Error, socket2: Socket, head2: Buffer, port: string) {
          expect(err.message).toEqual('getaddrinfo ENOTFOUND %7Balgolia_application_id%7D-dsn.algolia.net')

          expect(socket).toEqual(socket2)
          expect(head).toEqual(head2)
          expect(port).toEqual('443')

          expect(socket.destroy).toHaveBeenCalledOnce()

          resolve()
        }

        const srv = await setup({ onError })

        srv._makeConnection(socket, head, '443', '%7Balgolia_application_id%7D-dsn.algolia.net')
      })
    })

    // https://github.com/cypress-io/cypress/issues/9220
    it('does not crash when a blank URL is parsed and instead only destroys the socket', function () {
      const socket = new EE() as Socket

      socket.destroy = vi.fn()
      const head: Buffer = Buffer.from('')

      return new Promise<void>(async (resolve) => {
        const srv = await setup()

        srv.connect({ url: '%20:443' } as IncomingMessage, socket, head)
        expect(socket.destroy).toHaveBeenCalledOnce()

        resolve()
      })
    })
  })

  describe('#_onServerConnectData', () => {
    const tlsHandshake = Buffer.from([22])
    // What `addContext` throws for a certificate file that isn't valid PEM
    const corruptCertificateError = 'error:0480006C:PEM routines::no start line'
    let srv: Server
    let onError: ReturnType<typeof vi.fn>
    let makeConnection: ReturnType<typeof vi.fn>

    const createSocket = () => {
      const socket = new EE() as Socket

      socket.destroy = vi.fn()

      return socket
    }

    // The semaphore for each hostname lives for the whole module, so each test
    // connects to a hostname of its own
    const connectTo = (hostname: string, socket = createSocket()) => {
      srv._onServerConnectData({ url: `${hostname}:443` } as IncomingMessage, socket, tlsHandshake)

      return socket
    }

    beforeEach(async () => {
      reset()
      ca = new CA()
      vi.mocked(ca.clearDataForHostname).mockResolvedValue(undefined)
      onError = vi.fn()
      srv = await createServer(ca, 12345, { onError })
      makeConnection = vi.fn()
      srv._makeConnection = makeConnection
    })

    afterEach(async () => {
      await srv.close()
    })

    it('connects through the SNI server on the port it was given', async () => {
      vi.spyOn(srv, '_getPortFor').mockResolvedValue(4443)

      const socket = connectTo('first-try.example.com')

      await vi.waitFor(() => {
        expect(makeConnection).toHaveBeenCalledExactlyOnceWith(socket, tlsHandshake, '4443', 'localhost')
      })

      expect(ca.clearDataForHostname).not.toHaveBeenCalled()
    })

    it('regenerates the certificates and tries again when the first attempt fails', async () => {
      const getPortFor = vi.spyOn(srv, '_getPortFor')
      .mockRejectedValueOnce(new Error(corruptCertificateError))
      .mockResolvedValueOnce(4443)

      const socket = connectTo('corrupt-certs.example.com')

      await vi.waitFor(() => {
        expect(makeConnection).toHaveBeenCalledExactlyOnceWith(socket, tlsHandshake, '4443', 'localhost')
      })

      expect(ca.clearDataForHostname).toHaveBeenCalledExactlyOnceWith('corrupt-certs.example.com')
      expect(getPortFor).toHaveBeenCalledTimes(2)
      expect(onError).not.toHaveBeenCalled()
    })

    it('starts one SNI server for concurrent connections to a hostname and reuses its port afterwards', async () => {
      const getPortFor = vi.spyOn(srv, '_getPortFor').mockResolvedValue(4443)

      const first = connectTo('concurrent.example.com')
      const second = connectTo('concurrent.example.com')

      await vi.waitFor(() => {
        expect(makeConnection).toHaveBeenCalledTimes(2)
      })

      const third = connectTo('concurrent.example.com')

      expect(makeConnection.mock.calls.map(([socket, , port]) => [socket, port])).toEqual([
        [first, '4443'],
        [second, '4443'],
        [third, '4443'],
      ])

      expect(getPortFor).toHaveBeenCalledOnce()
    })

    it('destroys the socket, calls onError and lets the next connection try when the SNI server cannot be started', async () => {
      const err = new Error(corruptCertificateError)
      const getPortFor = vi.spyOn(srv, '_getPortFor').mockRejectedValue(err)

      const socket = connectTo('unstartable.example.com')

      await vi.waitFor(() => {
        expect(onError).toHaveBeenCalledExactlyOnceWith(err, socket, tlsHandshake)
      })

      expect(socket.destroy).toHaveBeenCalledExactlyOnceWith(err)
      expect(makeConnection).not.toHaveBeenCalled()

      getPortFor.mockResolvedValue(4443)

      const retrySocket = connectTo('unstartable.example.com')

      await vi.waitFor(() => {
        expect(makeConnection).toHaveBeenCalledExactlyOnceWith(retrySocket, tlsHandshake, '4443', 'localhost')
      })
    })

    // vitest fails the run on an unhandled rejection, which is what an error
    // thrown by onError would become if it escaped
    it('does not leave an unhandled rejection when onError throws', async () => {
      vi.spyOn(srv, '_getPortFor').mockRejectedValue(new Error(corruptCertificateError))

      onError.mockImplementation(() => {
        throw new TypeError('Cannot read properties of undefined (reading \'write\')')
      })

      const socket = connectTo('throwing-on-error.example.com')

      await vi.waitFor(() => {
        expect(onError).toHaveBeenCalledOnce()
      })

      expect(socket.destroy).toHaveBeenCalledOnce()
      await new Promise((resolve) => setImmediate(resolve))
    })
  })
})
