import { execFile } from 'child_process'
import { createHash } from 'crypto'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import Debug from 'debug'

const debug = Debug('cypress:data-context:util:machineId')

/**
 * Where the id came from, so telemetry can tell a machine's own identifier from
 * a hostname (which in a container usually changes with each container) or a
 * missing one.
 */
export type MachineIdSource = 'os' | 'hostname' | 'none'

export interface MachineIdentity {
  id: string | null
  source: MachineIdSource
}

export interface MachineIdDeps {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  hostname: () => string
  readFile: (filePath: string) => Promise<string>
  execFile: (file: string, args: string[]) => Promise<string>
}

// A hung `ioreg` or `reg.exe` would otherwise hold up every request that
// carries the id, such as the update check and Cloud requests.
const EXEC_TIMEOUT_MS = 5000

const LINUX_MACHINE_ID_FILES = ['/var/lib/dbus/machine-id', '/etc/machine-id']

// machine-id(5): 32 lowercase hex characters. An empty file and systemd's
// first-boot placeholder `uninitialized` don't match, so neither is used.
const LINUX_MACHINE_ID_RE = /^[0-9a-f]{32}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ALL_ZEROS_RE = /^[0-]+$/

const DARWIN_UUID_RE = /"IOPlatformUUID"\s*=\s*"([^"]+)"/
const WINDOWS_GUID_RE = /MachineGuid\s+REG_SZ\s+(\S+)/

// Hostnames that many unrelated machines share, which would merge them into one.
const SHARED_HOSTNAMES = new Set(['', 'localhost', 'localhost.localdomain', '(none)'])

// The id is the sha256 of the identifier, lowercased with whitespace removed.
// Changing either step would give every existing machine a new id in telemetry.
const normalize = (raw: string) => raw.replace(/\s+/g, '').toLowerCase()

const hash = (raw: string) => createHash('sha256').update(raw).digest('hex')

const isUsableUuid = (value: string) => UUID_RE.test(value) && !ALL_ZEROS_RE.test(value)

/**
 * `"IOPlatformUUID" = "4C4C4544-0000-1010-8030-B8C04F4E3732"` becomes
 * `4c4c4544-0000-1010-8030-b8c04f4e3732`. Returns null when the output has no
 * usable UUID.
 */
export const parseDarwinIoreg = (stdout: string): string | null => {
  const match = DARWIN_UUID_RE.exec(stdout)
  const value = match?.[1] ? normalize(match[1]) : null

  return value && isUsableUuid(value) ? value : null
}

/**
 * `MachineGuid    REG_SZ    8F1E5A3C-27B4-4D6E-9A0F-3C5B7D9E1F24` becomes
 * `8f1e5a3c-27b4-4d6e-9a0f-3c5b7d9e1f24`. Returns null when the output has no
 * usable GUID.
 */
export const parseWindowsReg = (stdout: string): string | null => {
  const match = WINDOWS_GUID_RE.exec(stdout)
  const value = match?.[1] ? normalize(match[1]) : null

  return value && isUsableUuid(value) ? value : null
}

export const parseLinuxMachineId = (contents: string): string | null => {
  const value = normalize(contents.split('\n')[0] ?? '')

  return LINUX_MACHINE_ID_RE.test(value) && !ALL_ZEROS_RE.test(value) ? value : null
}

const tryExec = async (deps: MachineIdDeps, file: string, args: string[]): Promise<string | null> => {
  try {
    return await deps.execFile(file, args)
  } catch (err) {
    debug('failed to run %s: %o', file, err)

    return null
  }
}

const readOsId = async (deps: MachineIdDeps): Promise<string | null> => {
  switch (deps.platform) {
    case 'darwin': {
      // Absolute path: `ioreg` lives in /usr/sbin, which a trimmed PATH can leave out.
      const stdout = await tryExec(deps, '/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'])

      return stdout === null ? null : parseDarwinIoreg(stdout)
    }
    case 'win32': {
      // reg.exe runs directly by path, without cmd.exe, which policy can disable.
      // The path falls back to C:\Windows because a trimmed environment can lack
      // both variables. `/reg:64` reads the 64-bit registry view even from a
      // 32-bit process.
      const systemRoot = deps.env.SystemRoot || deps.env.windir || 'C:\\Windows'
      const regExe = path.win32.join(systemRoot, 'System32', 'reg.exe')
      const stdout = await tryExec(deps, regExe, ['QUERY', 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'])

      return stdout === null ? null : parseWindowsReg(stdout)
    }
    case 'linux': {
      for (const file of LINUX_MACHINE_ID_FILES) {
        try {
          const id = parseLinuxMachineId(await deps.readFile(file))

          if (id) {
            return id
          }

          debug('%s holds no usable machine id', file)
        } catch (err) {
          debug('could not read %s: %o', file, err)
        }
      }

      return null
    }
    default:
      return null
  }
}

const readHostname = (deps: MachineIdDeps): string | null => {
  try {
    const name = normalize(deps.hostname())

    return SHARED_HOSTNAMES.has(name) ? null : name
  } catch (err) {
    debug('could not read hostname: %o', err)

    return null
  }
}

/**
 * Resolves this machine's id: the OS identifier when one is usable, else the
 * hostname on Linux (where machine-id is often missing in containers), else
 * none. Never rejects.
 */
export const resolveMachineIdentity = async (deps: MachineIdDeps): Promise<MachineIdentity> => {
  try {
    const osId = await readOsId(deps)

    if (osId) {
      return { id: hash(osId), source: 'os' }
    }

    if (deps.platform === 'linux') {
      const hostname = readHostname(deps)

      if (hostname) {
        return { id: hash(hostname), source: 'hostname' }
      }
    }
  } catch (err) {
    debug('failed to resolve machine id: %o', err)
  }

  return { id: null, source: 'none' }
}

const defaultDeps = (): MachineIdDeps => {
  return {
    platform: process.platform,
    env: process.env,
    hostname: os.hostname,
    readFile: (filePath) => fs.readFile(filePath, 'utf8'),
    execFile: (file, args) => {
      return new Promise((resolve, reject) => {
        execFile(file, args, { timeout: EXEC_TIMEOUT_MS, windowsHide: true }, (err, stdout) => {
          return err ? reject(err) : resolve(String(stdout))
        })
      })
    },
  }
}

let cachedIdentity: Promise<MachineIdentity> | undefined

/**
 * Resolved once per process and shared, so every consumer reports the same id
 * and the OS is only queried once.
 */
export const getMachineIdentity = (): Promise<MachineIdentity> => {
  cachedIdentity ??= resolveMachineIdentity(defaultDeps())

  return cachedIdentity
}

export const getMachineId = async (): Promise<string | null> => {
  return (await getMachineIdentity()).id
}
