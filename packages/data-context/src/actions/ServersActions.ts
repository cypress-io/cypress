import util from 'util'

import type { Server } from 'http'
import type { SocketIONamespace, SocketIOServer, CDPSocketServer } from '@packages/socket'
import type { DataContext } from '..'

export class ServersActions {
  constructor (private ctx: DataContext) {}

  setAppServerPort (port: number | undefined) {
    this.ctx.update((d) => {
      d.servers.appServerPort = port ?? null
    })
  }

  setAppSocketServer ({ socketIo, cdpIo }: { socketIo?: SocketIOServer, cdpIo?: CDPSocketServer } = { socketIo: undefined, cdpIo: undefined }) {
    this.ctx.update((d) => {
      d.servers.appSocketServer?.disconnectSockets(true)
      d.servers.appSocketNamespace?.disconnectSockets(true)
      d.servers.cdpSocketServer?.disconnectSockets(true)
      d.servers.cdpSocketNamespace?.disconnectSockets(true)
      d.servers.appSocketServer = socketIo
      d.servers.appSocketNamespace = socketIo?.of('/data-context')
      d.servers.cdpSocketServer = cdpIo
      d.servers.cdpSocketNamespace = cdpIo?.of('/data-context')
    })
  }

  setGqlServer (srv: Server) {
    const address = srv.address()

    if (!address || typeof address === 'string') {
      throw new Error(`Expected the GraphQL server to listen on a TCP port, got ${address}`)
    }

    this.ctx.update((d) => {
      d.servers.gqlServer = srv
      d.servers.gqlServerPort = address.port
    })
  }

  setGqlSocketServer (socketServer: SocketIONamespace | undefined) {
    this.ctx.update((d) => {
      d.servers.gqlSocketServer?.disconnectSockets(true)
      d.servers.gqlSocketServer = socketServer
    })
  }

  setGqlGraphqlWsDispose (dispose: (() => Promise<void>) | undefined) {
    this.ctx.update((d) => {
      d.servers.gqlGraphqlWsDispose = dispose
    })
  }

  async destroyGqlServer () {
    const { gqlGraphqlWsDispose, gqlSocketServer, gqlServer } = this.ctx.coreData.servers

    if (gqlGraphqlWsDispose) {
      await gqlGraphqlWsDispose().catch(this.ctx.logTraceError)
      this.ctx.update((d) => {
        d.servers.gqlGraphqlWsDispose = undefined
      })
    }

    gqlSocketServer?.disconnectSockets(true)

    const destroy = gqlServer?.destroy

    if (!destroy) {
      return
    }

    return util.promisify(destroy)()
  }
}
