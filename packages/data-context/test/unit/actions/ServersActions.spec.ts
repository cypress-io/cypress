import { describe, expect, it } from 'vitest'
import { createServer } from 'http'
import type { Server } from 'http'
import os from 'os'
import path from 'path'
import { createTestDataContext } from '../helper'

const listen = (server: Server, ...args: [number, string] | [string]) => {
  return new Promise<Server>((resolve) => server.listen(...args, () => resolve(server)))
}

const close = (server: Server) => new Promise((resolve) => server.close(resolve))

describe('ServersActions#setGqlServer', () => {
  it('records the server and the port it listens on', async () => {
    const ctx = createTestDataContext('open')
    const server = await listen(createServer(), 0, '127.0.0.1')

    try {
      ctx.actions.servers.setGqlServer(server)

      expect(ctx.coreData.servers.gqlServer).toBe(server)
      expect(ctx.coreData.servers.gqlServerPort).toBeGreaterThan(0)
    } finally {
      await close(server)
    }
  })

  it('throws for a server that listens on a socket path rather than a TCP port', async () => {
    const ctx = createTestDataContext('open')
    const socketPath = path.join(os.tmpdir(), `cypress-gql-${process.pid}.sock`)
    const server = await listen(createServer(), socketPath)

    try {
      expect(() => ctx.actions.servers.setGqlServer(server)).toThrow(`Expected the GraphQL server to listen on a TCP port, got ${socketPath}`)
      expect(ctx.coreData.servers.gqlServer).toBeUndefined()
    } finally {
      await close(server)
    }
  })
})
