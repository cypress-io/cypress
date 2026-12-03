import http from 'http'
import os from 'os'
import path from 'path'
import { spawn, spawnSync, type ChildProcess } from 'child_process'
import fs from 'fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import chrome from '../../../lib/browsers/chrome'
import * as protocol from '../../../lib/browsers/protocol'

// Importing the browser launcher pulls in the data-context package, whose
// schema build rejects a second graphql realm in this worker.
vi.mock('@packages/data-context/graphql/schema', () => {
  return { graphqlSchema: {} }
})

vi.mock('@packages/data-context/graphql', () => {
  return { remoteSchemaWrapped: {} }
})

const repoRoot = path.resolve(__dirname, '../../../../../')
const electronBinary = path.join(repoRoot, 'node_modules/electron/dist/electron')
const electronTarget = path.join(__dirname, 'electron-debug-target.cjs')
const attackerClient = path.join(__dirname, 'other-user-devtools-client.cjs')
const victimName = 'cypress-debug-victim'
const attackerName = 'cypress-debug-attacker'

interface Account {
  name: string
  uid: number
  gid: number
  home: string
}

interface AttackResult {
  sawMarker: boolean
  ports?: number[]
  snippets?: string[]
  error?: string
}

const children: ChildProcess[] = []
const killTokens: string[] = []

const readAccount = (name: string): Account | null => {
  const line = fs.readFileSync('/etc/passwd', 'utf8').split('\n').find((entry) => {
    return entry.startsWith(`${name}:`)
  })

  if (!line) {
    return null
  }

  const [, , uid, gid, , home] = line.split(':')

  return {
    name,
    uid: Number(uid),
    gid: Number(gid),
    home,
  }
}

const ensureAccount = (name: string): Account => {
  const existing = readAccount(name)

  if (existing) {
    return existing
  }

  if (typeof process.getuid !== 'function' || process.getuid() !== 0) {
    throw new Error(`account ${name} does not exist, and this process cannot create it`)
  }

  const created = spawnSync('useradd', ['--create-home', '--shell', '/bin/bash', name], { encoding: 'utf8' })

  if (created.status !== 0) {
    throw new Error(`useradd ${name} failed: ${created.stderr}`)
  }

  const account = readAccount(name)

  if (!account) {
    throw new Error(`useradd ${name} did not create the account`)
  }

  return account
}

const chromeBinary = (): string => {
  const candidates = [
    process.env.CHROME_TEST_BINARY,
    '/opt/google/chrome/chrome',
    '/usr/bin/google-chrome-stable',
  ].filter((candidate): candidate is string => Boolean(candidate))

  const found = candidates.find((candidate) => fs.existsSync(candidate))

  if (!found) {
    throw new Error('Chrome binary not found')
  }

  return found
}

const loopbackPortIsListening = (port: number): boolean => {
  const text = fs.readFileSync('/proc/net/tcp', 'utf8')
  const hex = port.toString(16).toUpperCase().padStart(4, '0')

  return text.split('\n').some((line) => {
    const parts = line.trim().split(/\s+/)

    return parts[1] === `0100007F:${hex}` && parts[3] === '0A'
  })
}

const pidsWithToken = (token: string): number[] => {
  const pids: number[] = []

  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) {
      continue
    }

    let command: Buffer

    try {
      command = fs.readFileSync(`/proc/${entry}/cmdline`)
    } catch {
      continue
    }

    if (command.includes(token)) {
      pids.push(Number(entry))
    }
  }

  return pids
}

const stopSpawned = () => {
  for (const child of children.splice(0)) {
    if (child.pid && child.exitCode === null) {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
    }
  }

  for (const token of killTokens.splice(0)) {
    for (const pid of pidsWithToken(token)) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // already gone
      }
    }
  }
}

const privateLog = (): { path: string, fd: number } => {
  const file = path.join(os.tmpdir(), `cypress-debug-${process.pid}-${Math.random().toString(16).slice(2)}.log`)
  const fd = fs.openSync(file, 'w', 0o600)

  return { path: file, fd }
}

const runAs = (account: Account, command: string, args: string[], env: NodeJS.ProcessEnv, logFd: number, captureStdout: boolean): ChildProcess => {
  const child = spawn('runuser', ['-u', account.name, '--', 'env', ...Object.entries(env).map(([key, value]) => `${key}=${value}`), command, ...args], {
    detached: true,
    stdio: ['ignore', captureStdout ? 'pipe' : 'ignore', logFd],
  })

  children.push(child)

  return child
}

const attack = async (attacker: Account, victim: Account, marker: string): Promise<AttackResult> => {
  const log = privateLog()
  const stdout: Buffer[] = []
  const child = runAs(attacker, process.execPath, [attackerClient, String(victim.uid), marker], {
    PATH: process.env.PATH || '',
    HOME: attacker.home,
  }, log.fd, true)

  child.stdout?.on('data', (chunk) => stdout.push(chunk))

  const exitCode = await new Promise<number | null>((resolve) => {
    child.once('exit', resolve)
  })

  fs.closeSync(log.fd)
  const text = Buffer.concat(stdout).toString('utf8').trim()
  const line = text.split('\n').filter(Boolean).pop()

  if (!line) {
    throw new Error(`other-user client exited ${exitCode} with no result: ${fs.readFileSync(log.path, 'utf8')}`)
  }

  return JSON.parse(line) as AttackResult
}

const startPage = (): Promise<{ url: string, marker: string, hits: () => number, close: () => void }> => {
  const marker = `page-marker-${Math.random().toString(16).slice(2)}`
  const body = Buffer.from(`<!doctype html><title>aut</title><p id="secret">${marker}</p>`)
  let hits = 0
  const server = http.createServer((req, res) => {
    hits += 1
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Set-Cookie': 'session=example-session; Path=/',
      'Content-Length': body.length,
    })

    res.end(body)
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()

      if (!address || typeof address === 'string') {
        throw new Error('page server has no port')
      }

      resolve({
        url: `http://127.0.0.1:${address.port}/`,
        marker,
        hits: () => hits,
        close: () => server.close(),
      })
    })
  })
}

const waitFor = async (predicate: () => boolean, label: string) => {
  const deadline = Date.now() + 20_000

  while (Date.now() < deadline) {
    if (predicate()) {
      return
    }

    await new Promise((resolve) => setTimeout(resolve, 100))
  }

  throw new Error(`timed out waiting for ${label}`)
}

describe('unauthenticated debugging ports', () => {
  let victim: Account
  let attacker: Account

  beforeAll(() => {
    victim = ensureAccount(victimName)
    attacker = ensureAccount(attackerName)
  })

  afterEach(() => {
    stopSpawned()
  })

  it.each([
    ['headless', true],
    ['headed', false],
  ] as const)('does not let another local account drive %s Chromium Cypress launches', async (label, isHeadless) => {
    const binary = chromeBinary()
    const page = await startPage()
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cypress-chrome-'))

    fs.chownSync(profile, victim.uid, victim.gid)
    fs.chmodSync(profile, 0o700)
    killTokens.push(profile)

    try {
      delete process.env.CYPRESS_REMOTE_DEBUGGING_PORT
      const port = await protocol.getRemoteDebuggingPort()
      // Safe because this launch only needs the fields _getArgs reads: isHeadless.
      const args = chrome._getArgs({ isHeadless, name: 'chrome', family: 'chromium' } as any, {} as any, String(port))
      const requestsTcpDebug = args.some((arg) => {
        return arg === '--remote-debugging-port' || arg.startsWith('--remote-debugging-port=')
      })
      const log = privateLog()
      const command = isHeadless ? binary : 'xvfb-run'
      const commandArgs = isHeadless
        ? [...args, `--user-data-dir=${profile}`, page.url]
        : ['-a', binary, ...args, `--user-data-dir=${profile}`, page.url]

      const child = runAs(victim, command, commandArgs, {
        PATH: process.env.PATH || '',
        HOME: victim.home,
      }, log.fd, false)

      await waitFor(() => page.hits() > 0 || child.exitCode !== null, `chrome ${label} to load the page`)

      if (page.hits() === 0) {
        throw new Error(`Chrome (${label}) exited before loading the page:\n${fs.readFileSync(log.path, 'utf8').slice(-2000)}`)
      }

      if (requestsTcpDebug && !loopbackPortIsListening(Number(port))) {
        throw new Error(`Cypress passes --remote-debugging-port=${port} for ${label} Chrome, but nothing is listening there`)
      }

      const result = await attack(attacker, victim, page.marker)

      expect(result.sawMarker, `another local account ran script in the ${label} browser`).toBe(false)
      fs.closeSync(log.fd)
    } finally {
      page.close()
      stopSpawned()
    }
  }, 90_000)

  it('does not let another local account drive the Electron desktop app', async () => {
    expect(fs.existsSync(electronBinary)).toBe(true)

    const page = await startPage()
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cypress-electron-'))
    const portFile = path.join(os.tmpdir(), `cypress-electron-port-${process.pid}-${Math.random().toString(16).slice(2)}`)
    const log = privateLog()

    fs.chownSync(userData, victim.uid, victim.gid)
    fs.chmodSync(userData, 0o700)
    killTokens.push(electronTarget)

    const child = runAs(victim, 'xvfb-run', [
      '-a',
      electronBinary,
      '--no-sandbox',
      '--disable-gpu',
      electronTarget,
    ], {
      PATH: process.env.PATH || '',
      HOME: victim.home,
      CYPRESS_DEBUG_NODE_PATH: path.join(repoRoot, 'node_modules'),
      CYPRESS_APPEND_SWITCHES: path.join(repoRoot, 'packages/server/lib/append_electron_switches.ts'),
      CYPRESS_ELECTRON_APP: path.join(repoRoot, 'packages/server/lib/util/electron-app.ts'),
      CYPRESS_DEBUG_PAGE_URL: page.url,
      CYPRESS_DEBUG_PORT_FILE: portFile,
      CYPRESS_DEBUG_USER_DATA: userData,
    }, log.fd, true)

    const stdout: Buffer[] = []

    child.stdout?.on('data', (chunk) => stdout.push(chunk))

    try {
      await waitFor(() => Buffer.concat(stdout).toString('utf8').includes('READY') || child.exitCode !== null, 'electron ready')

      if (!Buffer.concat(stdout).toString('utf8').includes('READY')) {
        throw new Error(`Electron target exited before it was ready:\n${fs.readFileSync(log.path, 'utf8').slice(-2000)}`)
      }

      const configured = fs.readFileSync(portFile, 'utf8').trim()

      if (configured) {
        const port = Number(configured)

        if (!loopbackPortIsListening(port)) {
          throw new Error(`setRemoteDebuggingPort selected ${port}, but nothing is listening there`)
        }
      }

      const result = await attack(attacker, victim, page.marker)

      expect(result.sawMarker, 'another local account ran script in the Electron window').toBe(false)
    } finally {
      page.close()
    }
  }, 90_000)
})
