import http from 'http'
import type { AddressInfo } from 'net'
import nodeFs from 'fs'
import os from 'os'
import path from 'path'
import fs from 'fs-extra'
import type { Express } from 'express'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DataContext } from '@packages/data-context'
import { clearCtx, setCtx } from '@packages/data-context'
import { SESSION_ID_HEADER, SESSIONS_ROUTE_PREFIX, TAP_GRAPHQL_ROUTE_PREFIX } from '@packages/cypress-sessions'
import type { Cfg } from '../../lib/project-base'
import { createCommonRoutes } from '../../lib/routes'
import { ServerBase } from '../../lib/server-base'
import type { SocketE2E } from '../../lib/socket-e2e'
import { cypressSessions, _resetForTesting } from '../../lib/cypress-sessions'

// The real schema builder loads graphql a second time in this worker. The probe
// handler under test is the one in routes.ts; this stand-in only answers if
// the tap gate calls through.
vi.mock('@packages/data-context/graphql/makeGraphQLServer', () => {
  return {
    graphqlWS: vi.fn(),
    tapGraphQLHTTP: (_req, res) => {
      res.status(200).json({ tapReached: true })
    },
  }
})

const PROJECT_ROOT = '/srv/projects/northwind-shop'
const DEBUGGER_URL = 'ws://127.0.0.1:9/devtools/browser/placeholder'
const MACHINE_ID = 'machine-id-placeholder'
const USER_ID = 'cloud-user-placeholder'

const OWNER_ONLY_FILE_MODE = 0o600
const OWNER_ONLY_DIRECTORY_MODE = 0o700

type FileCreation = {
  file: string
  requestedMode: number
  directoryMode: number
}

// `open` applies the mode it is given, then the kernel masks it with the
// process umask. A later chmod cannot undo a window where the record was
// created group- or world-readable, so the mode has to be owner-only here.
function installCreationProbe (sessionsDir: string) {
  const creations: FileCreation[] = []
  const originalOpen = nodeFs.open

  const record = (file: nodeFs.PathLike, requestedMode: number) => {
    const resolved = path.resolve(String(file))

    if (resolved !== sessionsDir && !resolved.startsWith(`${sessionsDir}${path.sep}`)) {
      return
    }

    let directoryMode: number

    try {
      directoryMode = nodeFs.statSync(path.dirname(resolved)).mode & 0o777
    } catch {
      directoryMode = -1
    }

    creations.push({
      file: resolved,
      requestedMode: requestedMode & 0o777,
      directoryMode,
    })
  }

  nodeFs.open = function (this: unknown, ...args: unknown[]) {
    const requestedMode = typeof args[2] === 'number' ? args[2] : 0o666

    record(args[0] as nodeFs.PathLike, requestedMode)

    return originalOpen.apply(nodeFs, args as Parameters<typeof nodeFs.open>)
  } as typeof nodeFs.open

  return {
    creations,
    restore () {
      nodeFs.open = originalOpen
    },
  }
}

async function withPermissiveUmask<T> (run: () => Promise<T>): Promise<T> {
  // umask 0 makes a missing mode show up as 0666/0777. A tighter umask would
  // hide the same call and the test would pass without a fix.
  const previous = process.umask(0)

  try {
    return await run()
  } finally {
    process.umask(previous)
  }
}

function assertOwnerOnlyCreation (creations: FileCreation[]) {
  const records = creations.filter((creation) => {
    return creation.file.endsWith('.json') || creation.file.endsWith('.json.tmp')
  })

  expect(records, 'the session record was not created through fs.open, so its create mode was not checked').not.toEqual([])

  for (const creation of records) {
    expect(creation.directoryMode, `sessions directory was mode ${creation.directoryMode.toString(8)} while ${path.basename(creation.file)} was created`).toBe(OWNER_ONLY_DIRECTORY_MODE)
    expect(creation.requestedMode, `${creation.file} was created mode ${creation.requestedMode.toString(8)}`).toBe(OWNER_ONLY_FILE_MODE)
  }
}

async function listen (app: Express): Promise<{ port: number, close: () => Promise<void> }> {
  const httpServer = http.createServer(app)

  await new Promise<void>((resolve) => {
    httpServer.listen(0, '127.0.0.1', resolve)
  })

  const address = httpServer.address() as AddressInfo

  return {
    port: address.port,
    close: () => {
      return new Promise((resolve, reject) => {
        httpServer.close((err) => err ? reject(err) : resolve())
      })
    },
  }
}

function request (url: string, headers: Record<string, string> = {}): Promise<{ status: number, body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const chunks: Buffer[] = []

      res.on('data', (chunk: Buffer) => {
        chunks.push(chunk)
      })

      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
        })
      })
    })

    req.on('error', reject)
  })
}

function makeRoutesContext (): DataContext {
  return {
    coreData: {
      machineId: Promise.resolve(MACHINE_ID),
      user: { id: USER_ID },
    },
    lifecycleManager: {
      mainProcessWillDisconnect: vi.fn().mockResolvedValue(undefined),
    },
    destroy: vi.fn().mockResolvedValue(undefined),
  } as unknown as DataContext
}

function mountSessionServer (useBrowserNetwork: boolean): Express {
  const server = new ServerBase<SocketE2E>({} as Cfg)

  server.isBrowserNetworkMode = () => useBrowserNetwork

  const app = server.createExpressApp({
    morgan: false,
    clientRoute: '/__/',
    namespace: '__cypress',
  } as Cfg)

  app.use(createCommonRoutes({
    config: {
      clientRoute: '/__/',
      namespace: '__cypress',
      isTextTerminal: false,
    } as Cfg,
    getSpec: () => null,
    getNetworkProxy: () => undefined,
    nodeProxy: {} as never,
    onError: () => undefined,
    remoteStates: {} as never,
    socketAllowed: {
      isTrustedOrigin: () => false,
      isRequestFromTrustedOrigin: () => false,
    } as never,
    isBrowserNetworkMode: () => useBrowserNetwork,
    testingType: 'e2e',
  }))

  return app
}

describe('cypress session access control', () => {
  let cacheDir: string
  let sessionsDir: string
  let recordPath: string

  beforeEach(async () => {
    cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cy-session-access-'))
    sessionsDir = path.join(cacheDir, 'sessions')
    recordPath = path.join(sessionsDir, `${process.pid}.json`)

    vi.stubEnv('CYPRESS_CACHE_FOLDER', cacheDir)
    vi.stubEnv('npm_config_CYPRESS_CACHE_FOLDER', undefined)
    vi.stubEnv('npm_config_cypress_cache_folder', undefined)
    vi.stubEnv('npm_package_config_CYPRESS_CACHE_FOLDER', undefined)

    _resetForTesting()
    await clearCtx()
    setCtx(makeRoutesContext())
  })

  afterEach(async () => {
    _resetForTesting()
    await clearCtx()
    await fs.remove(cacheDir)
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  // Windows does not apply the Unix mode passed to open(2).
  describe.skipIf(process.platform === 'win32')('record permissions', () => {
    it('creates a live session record as 0600 inside a 0700 sessions directory', async () => {
      await withPermissiveUmask(async () => {
        const probe = installCreationProbe(sessionsDir)

        try {
          await cypressSessions.addSession({ projectRoot: PROJECT_ROOT, serverPort: 4455, testingType: 'e2e' })
        } finally {
          probe.restore()
        }

        assertOwnerOnlyCreation(probe.creations)
      })

      const record = await fs.readJson(recordPath)

      expect(record.serverPort).toBe(4455)
      expect(record.sessionId).toEqual(expect.any(String))
      expect(record.projectRoot).toBe(path.resolve(PROJECT_ROOT))
      expect((await fs.stat(recordPath)).mode & 0o777).toBe(OWNER_ONLY_FILE_MODE)
      expect((await fs.stat(sessionsDir)).mode & 0o777).toBe(OWNER_ONLY_DIRECTORY_MODE)
    })

    it('creates a load-error record as 0600 inside a 0700 sessions directory', async () => {
      await withPermissiveUmask(async () => {
        const probe = installCreationProbe(sessionsDir)

        try {
          await cypressSessions.setLoadError({ projectRoot: PROJECT_ROOT, testingType: 'e2e', loadError: 'Your configFile is invalid: expected a JSON object' })
        } finally {
          probe.restore()
        }

        assertOwnerOnlyCreation(probe.creations)
      })

      const record = await fs.readJson(recordPath)

      expect(record.serverPort).toBe(0)
      expect(record.sessionId).toEqual(expect.any(String))
      expect(record.projectRoot).toBe(path.resolve(PROJECT_ROOT))
      expect((await fs.stat(recordPath)).mode & 0o777).toBe(OWNER_ONLY_FILE_MODE)
      expect((await fs.stat(sessionsDir)).mode & 0o777).toBe(OWNER_ONLY_DIRECTORY_MODE)
    })

    it('makes an existing sessions directory owner-only before creating the record', async () => {
      await withPermissiveUmask(async () => {
        await fs.mkdir(sessionsDir, { mode: 0o755 })
        expect((await fs.stat(sessionsDir)).mode & 0o777).toBe(0o755)

        const probe = installCreationProbe(sessionsDir)

        try {
          await cypressSessions.addSession({ projectRoot: PROJECT_ROOT, serverPort: 4455, testingType: 'e2e' })
        } finally {
          probe.restore()
        }

        assertOwnerOnlyCreation(probe.creations)
      })

      expect((await fs.stat(sessionsDir)).mode & 0o777).toBe(OWNER_ONLY_DIRECTORY_MODE)
      expect((await fs.stat(recordPath)).mode & 0o777).toBe(OWNER_ONLY_FILE_MODE)
    })
  })

  describe('loopback session probe', () => {
    // TCP to 127.0.0.1 carries no user id, so another account on the machine
    // presents the same credentials as the owner. The session id from the
    // record must not be enough to learn the debugger URL or the Cloud user.
    async function probeAsLoopbackClient (useBrowserNetwork: boolean) {
      const app = mountSessionServer(useBrowserNetwork)
      const server = await listen(app)

      try {
        await cypressSessions.addSession({ projectRoot: PROJECT_ROOT, serverPort: server.port, testingType: 'e2e' })
        cypressSessions.setCdpBrowserWsUrl(DEBUGGER_URL)

        const record = await fs.readJson(recordPath)
        const probeUrl = `http://127.0.0.1:${record.serverPort}${SESSIONS_ROUTE_PREFIX}${record.sessionId}`
        const response = await request(probeUrl)

        expect(response.body, 'probe body').not.toContain(DEBUGGER_URL)
        expect(response.body, 'probe body').not.toContain(MACHINE_ID)
        expect(response.body, 'probe body').not.toContain(USER_ID)
        // TCP cannot prove the caller's uid, so a loopback client is refused.
        // 404 matches a missing session; 401 and 403 are an explicit refusal.
        expect([401, 403, 404], response.body).toContain(response.status)
      } finally {
        await server.close()
      }
    }

    it('refuses a loopback TCP client on the proxied network path', async () => {
      await probeAsLoopbackClient(false)
    })

    it('refuses a loopback TCP client on the browser network path', async () => {
      await probeAsLoopbackClient(true)
    })

    it('does not let a loopback TCP client through to tap GraphQL with only the session id', async () => {
      const app = mountSessionServer(false)
      const server = await listen(app)

      try {
        await cypressSessions.addSession({ projectRoot: PROJECT_ROOT, serverPort: server.port, testingType: 'e2e' })

        const record = await fs.readJson(recordPath)
        const tapUrl = `http://127.0.0.1:${record.serverPort}${TAP_GRAPHQL_ROUTE_PREFIX}TapSpecs`
        const response = await request(tapUrl, { [SESSION_ID_HEADER]: record.sessionId })

        expect(response.body, 'tap body').not.toContain('tapReached')
        expect([401, 403, 404], response.body).toContain(response.status)
      } finally {
        await server.close()
      }
    })
  })
})
