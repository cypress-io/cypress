import net from 'net'

const listen = (server: net.Server) => {
  return new Promise<number>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, () => {
      const address = server.address()

      if (address && typeof address === 'object') {
        return resolve(address.port)
      }

      reject(new Error(`Expected a TCP address while finding a free port, got: ${address}`))
    })
  })
}

const close = (server: net.Server) => {
  // close() errors with ERR_SERVER_NOT_RUNNING for a server whose listen failed,
  // which is fine: there is nothing left to release.
  return new Promise<void>((resolve) => server.close(() => resolve()))
}

// Resolves `count` distinct free ports, such as `getPorts(2)` resolving to `[41623, 38211]`.
// Every server stays listening until all of them have a port, so the OS can't hand
// the same port out twice. Listening without a host binds the unspecified address
// (dual-stack `::` where IPv6 is available), so each port is free on both IPv4 and IPv6.
export const getPorts = async (count: number): Promise<number[]> => {
  const servers = Array.from({ length: count }, () => net.createServer().unref())

  try {
    const results = await Promise.allSettled(servers.map(listen))

    return results.map((result) => {
      if (result.status === 'rejected') {
        throw result.reason
      }

      return result.value
    })
  } finally {
    await Promise.all(servers.map(close))
  }
}

export const getPort = async (): Promise<number> => {
  const [port] = await getPorts(1)

  return port
}
