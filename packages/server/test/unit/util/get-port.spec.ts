import net from 'net'
import { describe, it, expect } from 'vitest'
import { getPort, getPorts } from '../../../lib/util/get-port'

const listenOn = (port: number, host?: string) => {
  return new Promise<net.Server>((resolve, reject) => {
    const server = net.createServer()

    server.once('error', reject)
    server.listen(port, host, () => resolve(server))
  })
}

const close = (server: net.Server) => {
  return new Promise<void>((resolve) => server.close(() => resolve()))
}

describe('lib/util/get-port', () => {
  it('resolves a port that is released and can be listened on', async () => {
    const port = await getPort()

    expect(port).toBeGreaterThan(0)

    await close(await listenOn(port))
  })

  it('resolves distinct ports when asked for several at once', async () => {
    const ports = await getPorts(5)

    expect(ports).toHaveLength(5)
    expect(new Set(ports).size).toBe(5)
  })

  it('does not resolve a port already taken on IPv4 loopback', async () => {
    const taken = await listenOn(0, '127.0.0.1')
    const address = taken.address()

    try {
      expect(address && typeof address === 'object').toBe(true)

      const ports = await getPorts(20)

      if (address && typeof address === 'object') {
        expect(ports).not.toContain(address.port)
      }
    } finally {
      await close(taken)
    }
  })
})
