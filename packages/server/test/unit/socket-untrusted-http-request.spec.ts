import { createHash } from 'crypto'
import { EventEmitter } from 'events'
import http from 'http'
import https from 'https'
import type { AddressInfo } from 'net'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import httpsProxyAgent from 'https-proxy-agent'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { encode, encodeEventParts } from '@packages/socket/lib/utils'
import * as socketIo from '@packages/socket/lib/client'
import Fixtures from '@tooling/system-tests'
import { SocketE2E } from '../../lib/socket-e2e'
import { ServerBase } from '../../lib/server-base'
import { Automation } from '../../lib/automation'
import preprocessor from '../../lib/plugins/preprocessor'
import { clearCtx, getCtx, makeDataContext, setCtx } from '../../lib/makeDataContext'
import * as createRoutes from '../../lib/routes'
import { GracefulExit } from '../../lib/util/graceful-exit'
import { privilegedCommandsManager } from '../../lib/privileged-commands/privileged-commands-manager'

// Building the real schemas in this worker loads a second `graphql` realm, which
// `graphql` rejects. No test here issues a GraphQL request.
vi.mock('@packages/data-context/graphql/makeGraphQLServer', () => {
  return {
    graphqlWS: vi.fn(),
    tapGraphQLHTTP: vi.fn(),
    handleRunnerGraphQLSocketRequest: vi.fn(),
  }
})

vi.mock('@packages/data-context/graphql/schema', () => {
  return { graphqlSchema: {} }
})

vi.mock('@packages/data-context/graphql', () => {
  return { remoteSchemaWrapped: {} }
})

const testGlobals = globalThis as { IS_TEST?: boolean }

testGlobals.IS_TEST = true

// Same bytes privileged-commands-manager hashes before it will run a spec command.
const sha256 = (data: string | Uint8Array) => {
  return createHash('sha256').update(data).digest('hex')
}

const toBytes = (binary: ArrayBuffer | ArrayBufferView) => {
  return ArrayBuffer.isView(binary) ? new Uint8Array(binary.buffer, binary.byteOffset, binary.byteLength) : new Uint8Array(binary)
}

const hashOptions = (options: unknown) => {
  const [packet, ...binaries] = encodeEventParts(options ?? null)
  const binaryHashes = binaries.map((binary) => sha256(toBytes(binary)))

  return sha256(JSON.stringify([packet, binaryHashes]))
}

// The spec file's privileged channel records this name for cy.request.
const SPEC_COMMAND = 'request'
const CHANNEL_URL = 'http://127.0.0.1:3000/__/cypress/e2e/login.cy.js'
const CHANNEL_ORIGIN = 'http://127.0.0.1:3000'
const CHANNEL_KEY = 'placeholder-channel-key'
const COOKIE_VALUE = 'placeholder-not-a-secret'

interface Hit {
  method: string
  url: string
  headers: http.IncomingHttpHeaders
  body: string
}

interface Reply {
  response?: { body?: unknown, status?: number }
  error?: unknown
}

const listen = (handler: http.RequestListener) => {
  const server = http.createServer(handler)

  return new Promise<{ server: http.Server, port: number, url: string }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port

      resolve({ server, port, url: `http://127.0.0.1:${port}` })
    })
  })
}

const readBody = (req: http.IncomingMessage) => {
  return new Promise<string>((resolve) => {
    const chunks: Buffer[] = []

    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
  })
}

const record = async (status: number, body: string, headers: Record<string, string> = {}) => {
  const hits: Hit[] = []
  const started = listen(async (req, res) => {
    const hit = {
      method: req.method || '',
      url: req.url || '',
      headers: req.headers,
      body: await readBody(req),
    }

    hits.push(hit)
    res.writeHead(status, { 'content-type': 'text/plain', ...headers })
    res.end(body)
  })
  const listening = await started

  return { hits, ...listening }
}

describe('untrusted runner socket requests', () => {
  let cfg: any
  let server: ServerBase<SocketE2E>
  let automation: Automation
  let client: any
  let cert: { key: string, cert: string }

  beforeEach(async () => {
    GracefulExit.resetForTesting()
    privilegedCommandsManager.reset()
    await clearCtx()
    setCtx(makeDataContext({} as Parameters<typeof makeDataContext>[0]))

    const ctx = getCtx()

    ctx.coreData.activeBrowser = { path: 'path-to-browser-one' }
    vi.spyOn(ctx.browser, 'machineBrowsers').mockResolvedValue([
      {
        channel: 'stable',
        displayName: 'Electron',
        family: 'chromium',
        majorVersion: '123',
        name: 'electron',
        path: 'path-to-browser-one',
        version: '123.45.67',
      },
    ])

    vi.spyOn(ctx.actions.project, 'initializeActiveProject').mockReturnValue(undefined)
    vi.spyOn(preprocessor.emitter, 'on').mockReturnValue(undefined as any)
    vi.spyOn(preprocessor.emitter, 'off').mockReturnValue(undefined as any)

    Fixtures.scaffold()
    await ctx.actions.project.setCurrentProjectAndTestingTypeForTestSetup(Fixtures.projectPath('todos'))
    cfg = await ctx.lifecycleManager.getFullInitialConfig()
    server = new ServerBase(cfg)

    await server.open(cfg, {
      SocketCtor: SocketE2E,
      createRoutes,
      testingType: 'e2e',
      getCurrentBrowser: () => null as any,
    })

    // The socket.io client below CONNECTs through this server the way a proxied
    // browser does, and the server refuses CONNECT until the MITM path is selected.
    await server.setNetworkMode(false)

    automation = new Automation({
      cyNamespace: cfg.namespace,
      cookieNamespace: cfg.socketIoCookie,
      screenshotsFolder: cfg.screenshotsFolder,
    })

    const ctxAfter = getCtx()

    ctxAfter.coreData.studioLifecycleManager = {
      registerStudioReadyListener: vi.fn(() => () => {}),
    } as any

    ctxAfter.coreData.cyPromptLifecycleManager = {
      getCyPrompt: vi.fn().mockResolvedValue({}),
      resetCyPrompt: vi.fn(),
      registerCyPromptReadyListener: vi.fn(() => () => {}),
    } as any

    server.startWebsockets(automation, cfg, {})
    automation.use({
      onRequest: async (message) => {
        if (message !== 'get:cookies') {
          return undefined
        }

        return [{
          name: 'session',
          value: COOKIE_VALUE,
          domain: '127.0.0.1',
          path: '/',
          secure: false,
          httpOnly: true,
          hostOnly: true,
          sameSite: 'lax',
          expiry: null,
        }]
      },
    })

    await new Promise<void>((resolve, reject) => {
      const { proxyUrl, socketIoRoute } = cfg
      const agent = new httpsProxyAgent(`http://localhost:${cfg.port}`)

      server.socket.socketIo.once('connection', () => resolve())
      client = socketIo.client(proxyUrl, {
        agent,
        path: socketIoRoute,
        transports: ['websocket'],
        extraHeaders: { origin: new URL(proxyUrl).origin },
      })

      client.on('connect_error', reject)
    })
  })

  afterEach(async () => {
    privilegedCommandsManager.reset()
    client?.disconnect()
    Fixtures.remove()
    await server?.close()
    await getCtx()._reset()
    await clearCtx()
    vi.restoreAllMocks()
  })

  beforeAll(async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cypress-socket-request-'))

    cert = {
      key: path.join(dir, 'key.pem'),
      cert: path.join(dir, 'cert.pem'),
    }

    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048',
      '-keyout', cert.key,
      '-out', cert.cert,
      '-days', '1',
      '-nodes',
      '-subj', '/CN=localhost',
    ])
  })

  const verify = (options: unknown, name = SPEC_COMMAND) => {
    privilegedCommandsManager.channelKeys[CHANNEL_URL] = CHANNEL_KEY
    privilegedCommandsManager.addVerifiedCommand({
      hash: hashOptions(options),
      name,
      key: CHANNEL_KEY,
      url: CHANNEL_URL,
    }, CHANNEL_ORIGIN)
  }

  const emitHttp = (options: unknown) => {
    return new Promise<Reply>((resolve) => {
      client.emit('backend:request', 'http:request', options, resolve)
    })
  }

  const emitResolve = (url: string) => {
    return new Promise<Reply>((resolve) => {
      client.emit('backend:request', 'resolve:url', url, {}, resolve)
    })
  }

  it('returns the response, including the browser cookie, only when that exact request was verified as a spec command', async () => {
    const target = await record(200, 'billing-portal-profile')
    const options = {
      url: `${target.url}/profile`,
      method: 'POST',
      body: 'owner=jordan.lee@example.com',
      headers: { 'x-requesting-app': 'billing-portal' },
    }

    verify(options)

    try {
      const reply = await emitHttp(options)

      expect(reply.error).toBeUndefined()
      expect(reply.response).toEqual(expect.objectContaining({
        body: 'billing-portal-profile',
        status: 200,
      }))

      expect(target.hits).toEqual([
        expect.objectContaining({
          method: 'POST',
          url: '/profile',
          body: 'owner=jordan.lee@example.com',
        }),
      ])

      expect(target.hits[0].headers.cookie).toContain(`session=${COOKIE_VALUE}`)
      expect(target.hits[0].headers['x-requesting-app']).toBe('billing-portal')
    } finally {
      target.server.close()
    }
  })

  it('does not perform an http:request that the spec did not verify', async () => {
    const target = await record(200, 'billing-portal-profile')
    const options = {
      url: `${target.url}/profile`,
      method: 'POST',
      body: 'owner=jordan.lee@example.com',
      headers: { 'x-requesting-app': 'billing-portal' },
    }

    try {
      const reply = await emitHttp(options)

      expect({
        requested: target.hits.map((hit) => hit.url),
        reply: JSON.stringify(reply),
      }).toEqual({
        requested: [],
        reply: expect.not.stringContaining('billing-portal-profile'),
      })
    } finally {
      target.server.close()
    }
  })

  it('does not perform an http:request whose options differ from the verified command', async () => {
    const verifiedTarget = await record(200, 'verified-profile')
    const otherTarget = await record(200, 'metadata-identity')
    const verifiedOptions = { url: `${verifiedTarget.url}/profile`, method: 'GET' }
    const otherOptions = { url: `${otherTarget.url}/latest/meta-data/iam`, method: 'GET' }

    verify(verifiedOptions)

    try {
      const reply = await emitHttp(otherOptions)

      expect({
        verified: verifiedTarget.hits.map((hit) => hit.url),
        other: otherTarget.hits.map((hit) => hit.url),
        reply: JSON.stringify(reply),
      }).toEqual({
        verified: [],
        other: [],
        reply: expect.not.stringContaining('metadata-identity'),
      })
    } finally {
      verifiedTarget.server.close()
      otherTarget.server.close()
    }
  })

  it('does not perform the same http:request a second time after its verification was used', async () => {
    const target = await record(200, 'billing-portal-profile')
    const options = { url: `${target.url}/profile`, method: 'GET' }

    verify(options)

    try {
      const first = await emitHttp(options)

      expect(first.response).toEqual(expect.objectContaining({ body: 'billing-portal-profile' }))
      expect(target.hits).toHaveLength(1)

      const second = await emitHttp(options)

      expect(target.hits).toHaveLength(1)
      expect(JSON.stringify(second)).not.toContain('billing-portal-profile')
    } finally {
      target.server.close()
    }
  })

  it('does not follow a redirect for an http:request the spec did not verify', async () => {
    const destination = await record(200, 'metadata-identity')
    const redirect = await record(302, '', { location: `${destination.url}/latest/meta-data/iam` })

    try {
      const reply = await emitHttp({ url: `${redirect.url}/start`, method: 'GET' })

      expect({
        redirect: redirect.hits.map((hit) => hit.url),
        destination: destination.hits.map((hit) => hit.url),
        reply: JSON.stringify(reply),
      }).toEqual({
        redirect: [],
        destination: [],
        reply: expect.not.stringContaining('metadata-identity'),
      })
    } finally {
      redirect.server.close()
      destination.server.close()
    }
  })

  it('does not contact a server with an untrusted certificate for an unverified http:request', async () => {
    const hits: Hit[] = []
    let connections = 0
    const tlsServer = https.createServer({
      key: await fs.promises.readFile(cert.key),
      cert: await fs.promises.readFile(cert.cert),
    }, async (req, res) => {
      hits.push({
        method: req.method || '',
        url: req.url || '',
        headers: req.headers,
        body: await readBody(req),
      })

      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('untrusted-certificate-body')
    })

    tlsServer.on('connection', () => {
      connections += 1
    })

    const port = await new Promise<number>((resolve) => {
      tlsServer.listen(0, '127.0.0.1', () => resolve((tlsServer.address() as AddressInfo).port))
    })

    try {
      const reply = await emitHttp({ url: `https://127.0.0.1:${port}/identity`, method: 'GET' })

      expect({
        connections,
        requested: hits.map((hit) => hit.url),
        reply: JSON.stringify(reply),
      }).toEqual({
        connections: 0,
        requested: [],
        reply: expect.not.stringContaining('untrusted-certificate-body'),
      })
    } finally {
      tlsServer.close()
    }
  })

  it('performs resolve:url when that url was verified as a spec command', async () => {
    const target = await record(200, '<html><body>visited-application</body></html>', { 'content-type': 'text/html' })
    const url = `${target.url}/login`

    verify({ url }, 'resolve:url')

    try {
      await emitResolve(url)

      expect(target.hits.map((hit) => hit.url)).toEqual(['/login'])
    } finally {
      target.server.close()
    }
  })

  it('does not perform resolve:url for a url the spec did not verify', async () => {
    const target = await record(200, '<html><body>visited-application</body></html>', { 'content-type': 'text/html' })

    try {
      const reply = await emitResolve(`${target.url}/login`)

      expect({
        requested: target.hits.map((hit) => hit.url),
        reply: JSON.stringify(reply),
      }).toEqual({
        requested: [],
        reply: expect.not.stringContaining('visited-application'),
      })
    } finally {
      target.server.close()
    }
  })

  it('does not perform http:request from the main-frame automation binding without a verified command', async () => {
    const target = await record(200, 'billing-portal-profile')
    const options = { url: `${target.url}/profile`, method: 'GET' }
    const namespace = `${cfg.socketIoRoute}/default`
    const evaluated: string[] = []
    const cdp = Object.assign(new EventEmitter(), {
      send: vi.fn(async (command: string, params?: { expression?: string }) => {
        if (command === 'Page.getFrameTree') {
          return { frameTree: { frame: { id: 'main-frame' } } }
        }

        if (command === 'Runtime.evaluate' && params?.expression) {
          evaluated.push(params.expression)
        }

        return {}
      }),
    })

    try {
      await server.socket.cdpIo.attachCDPClient(cdp)
      cdp.emit('Runtime.executionContextCreated', {
        context: {
          id: 1,
          origin: `http://localhost:${server._port()}`,
          name: '',
          uniqueId: '1',
          auxData: { frameId: 'main-frame', isDefault: true },
        },
      })

      cdp.emit('Runtime.bindingCalled', {
        name: `cypressSendToServer-${namespace}`,
        executionContextId: 1,
        payload: JSON.stringify(await encode(
          ['backend:request', 'callback-id', ['http:request', options]],
          namespace,
        )),
      })

      await vi.waitFor(() => {
        expect(evaluated.length).toBeGreaterThan(0)
      }, { timeout: 5000 })

      expect({
        requested: target.hits.map((hit) => hit.url),
        reply: evaluated.join('\n'),
      }).toEqual({
        requested: [],
        reply: expect.not.stringContaining('billing-portal-profile'),
      })
    } finally {
      target.server.close()
    }
  })
})
