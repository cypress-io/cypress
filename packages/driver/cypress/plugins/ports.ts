import net from 'net'

// The fixture server listens on four consecutive ports: two HTTP, then two HTTPS.
// Specs and fixtures are written against the default block, 3500-3503.
export const DEFAULT_BASE_PORT = 3500

const PORT_COUNT = 4
const AUTO_PORT_STEP = 10
const AUTO_PORT_ATTEMPTS = 50

export const getPorts = (basePort: number) => {
  return {
    http: [basePort, basePort + 1],
    https: [basePort + 2, basePort + 3],
  }
}

// `localhost:3500` becomes `localhost:4500` and `3503` becomes `4503` when the base port is 4500.
// Every standalone 3500-3503 token in the specs and fixtures is one of the fixture server's ports.
const DEFAULT_PORT_TOKEN = /\b350([0-3])(?!\d)/g

export const findDefaultPorts = (text: string, basePort: number) => {
  return [...text.matchAll(DEFAULT_PORT_TOKEN)].map((match) => {
    return { index: match.index, length: match[0].length, port: String(basePort + Number(match[1])) }
  })
}

export const shiftPorts = (text: string, basePort: number) => {
  if (basePort === DEFAULT_BASE_PORT) {
    return text
  }

  return text.replace(DEFAULT_PORT_TOKEN, (_match, offset: string) => String(basePort + Number(offset)))
}

const isPortFree = (port: number) => {
  return new Promise<boolean>((resolve) => {
    const server = net.createServer()

    server.once('error', () => resolve(false))
    server.listen(port, () => server.close(() => resolve(true)))
  })
}

const isBlockFree = async (basePort: number) => {
  for (let port = basePort; port < basePort + PORT_COUNT; port++) {
    if (!(await isPortFree(port))) {
      return false
    }
  }

  return true
}

const parseBasePort = (value: string) => {
  const port = Number(value)

  if (!Number.isInteger(port) || port < 1 || port > 65535 - PORT_COUNT) {
    throw new Error(`DRIVER_BASE_PORT must be a port number, but it was '${value}'`)
  }

  return port
}

// DRIVER_BASE_PORT pins the block; otherwise the first free block from 3500 up is used,
// so specs can run from several worktrees at once
export const resolveBasePort = async () => {
  if (process.env.DRIVER_BASE_PORT) {
    return parseBasePort(process.env.DRIVER_BASE_PORT)
  }

  for (let attempt = 0; attempt < AUTO_PORT_ATTEMPTS; attempt++) {
    const basePort = DEFAULT_BASE_PORT + attempt * AUTO_PORT_STEP

    if (await isBlockFree(basePort)) {
      return basePort
    }
  }

  throw new Error(`No free block of ${PORT_COUNT} ports found from ${DEFAULT_BASE_PORT}; set DRIVER_BASE_PORT`)
}
