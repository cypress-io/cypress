import { beforeAll, describe, expect, it } from 'vitest'
import { request } from 'http'
import WebSocket from 'ws'
import { client } from '@packages/socket/lib/client'

import { setCtx } from '../../../src'
import type { DataContext } from '../../../src'
import { makeGraphQLServer } from '../../../graphql/makeGraphQLServer'
import { createTestDataContext } from '../helper'

describe('destroyGqlServer', () => {
  let ctx: DataContext
  let port: number
  let origin: string

  beforeAll(async () => {
    delete process.env.CYPRESS_INTERNAL_GRAPHQL_PORT
    ctx = createTestDataContext('open')
    setCtx(ctx)
    port = await makeGraphQLServer()
    origin = `http://localhost:${port}`
  })

  const connectSocketIo = async () => {
    const socket = client(`${origin}/data-context`, {
      path: '/__launchpad/socket',
      transports: ['websocket'],
      extraHeaders: { Origin: origin },
    })

    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve)
      socket.once('connect_error', reject)
    })

    return { closed: new Promise<void>((resolve) => socket.once('disconnect', () => resolve())) }
  }

  const connectGraphqlWs = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/__launchpad/graphql-ws`, 'graphql-transport-ws', { headers: { Origin: origin } })

    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => ws.send(JSON.stringify({ type: 'connection_init' })))
      ws.once('message', () => resolve())
      ws.once('error', reject)
    })

    return { closed: new Promise<void>((resolve) => ws.once('close', () => resolve())) }
  }

  // Disconnecting the /data-context namespace leaves an engine.io connection that has not
  // joined it open, so only the HTTP server's teardown closes this one.
  const connectEngineIo = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/__launchpad/socket/?EIO=4&transport=websocket`, { headers: { Origin: origin } })

    await new Promise<void>((resolve, reject) => {
      ws.once('message', () => resolve())
      ws.once('error', reject)
    })

    return { closed: new Promise<void>((resolve) => ws.once('close', () => resolve())) }
  }

  const sendPartialRequest = async () => {
    const received = new Promise<void>((resolve) => ctx.coreData.servers.gqlServer?.once('request', () => resolve()))
    const body = '{"query":"query HeaderBar_HeaderBarQuery { __typename'
    const req = request({
      host: '127.0.0.1',
      port,
      method: 'POST',
      path: '/__launchpad/graphql',
      headers: { 'Origin': origin, 'Content-Type': 'application/json', 'Content-Length': body.length + 2 },
    })

    req.on('error', () => {})
    req.write(body)
    await received

    return { closed: new Promise<void>((resolve) => req.once('close', () => resolve())) }
  }

  it('closes the server and every client connection that is still open', async () => {
    const clients = [
      await connectSocketIo(),
      await connectGraphqlWs(),
      await connectEngineIo(),
      await sendPartialRequest(),
    ]

    await ctx.actions.servers.destroyGqlServer()

    expect(ctx.coreData.servers.gqlServer?.listening).toBe(false)
    await Promise.all(clients.map(({ closed }) => closed))
  })
})
