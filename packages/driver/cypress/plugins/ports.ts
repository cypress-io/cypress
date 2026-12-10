import fs from 'fs-extra'
import path from 'path'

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

const parseBasePort = (value: string) => {
  const port = Number(value)

  if (!Number.isInteger(port) || port < 1 || port > 65535 - PORT_COUNT) {
    throw new Error(`DRIVER_BASE_PORT must be a port number, but it was '${value}'`)
  }

  return port
}

// DRIVER_BASE_PORT pins the block; otherwise servers start on the first block from 3500 up
// that isn't in use, so specs can run from several worktrees at once
export const startOnFreeBlock = async (start: (basePort: number) => Promise<void>) => {
  if (process.env.DRIVER_BASE_PORT) {
    const basePort = parseBasePort(process.env.DRIVER_BASE_PORT)

    await start(basePort)

    return basePort
  }

  for (let attempt = 0; attempt < AUTO_PORT_ATTEMPTS; attempt++) {
    const basePort = DEFAULT_BASE_PORT + attempt * AUTO_PORT_STEP

    try {
      await start(basePort)

      return basePort
    } catch (err) {
      if (err.code !== 'EADDRINUSE') {
        throw err
      }
    }
  }

  throw new Error(`No free block of ${PORT_COUNT} ports found from ${DEFAULT_BASE_PORT}; set DRIVER_BASE_PORT`)
}

// `cypress run --workers` serves every worker the specs its coordinator bundled, with the
// coordinator's ports written into them, so the workers have to use the coordinator's servers.
// Workers start once the coordinator's config has loaded, so the file is current by then.
const COORDINATOR_BASE_PORT_FILE = path.join(__dirname, '..', '_test-output', 'coordinator-base-port')

export const isSpawnedWorker = () => (process.env.CYPRESS_WORKER_INDEX ?? '0') !== '0'

export const recordCoordinatorBasePort = (basePort: number) => {
  return fs.outputFile(COORDINATOR_BASE_PORT_FILE, String(basePort))
}

export const readCoordinatorBasePort = async () => {
  const value = (await fs.readFile(COORDINATOR_BASE_PORT_FILE, 'utf8')).trim()
  const port = Number(value)

  if (!Number.isInteger(port) || port < 1 || port > 65535 - PORT_COUNT) {
    throw new Error(`${COORDINATOR_BASE_PORT_FILE} must hold the coordinator's base port, but it held '${value}'`)
  }

  return port
}
