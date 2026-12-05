import { createHash } from 'crypto'
import os from 'os'
import Debug from 'debug'

const debug = Debug('cypress:data-context:util:machineId')

export interface MachineIdDeps {
  platform: NodeJS.Platform
  hostname: () => string
  /** The raw OS identifier: IOPlatformUUID, MachineGuid or machine-id. */
  getRawOsId: () => Promise<string | undefined>
}

// machine-id(5) is 32 hex characters; IOPlatformUUID and MachineGuid are UUIDs.
// Anything else, such as an empty file or systemd's first-boot placeholder
// `uninitialized`, is not a usable id.
const LINUX_MACHINE_ID_RE = /^[0-9a-f]{32}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ALL_ZEROS_RE = /^[0-]+$/

// Hostnames that many unrelated machines share, which would merge them into one.
const SHARED_HOSTNAMES = new Set(['', 'localhost', 'localhost.localdomain', '(none)'])

// The id is the sha256 of the identifier, lowercased with whitespace removed.
// Changing either step would give every existing machine a new id in telemetry.
const normalize = (raw: string) => raw.replace(/\s+/g, '').toLowerCase()

const hash = (raw: string) => createHash('sha256').update(raw).digest('hex')

const isUsableOsId = (platform: NodeJS.Platform, id: string) => {
  const format = platform === 'linux' ? LINUX_MACHINE_ID_RE : UUID_RE

  return format.test(id) && !ALL_ZEROS_RE.test(id)
}

const readOsId = async (deps: MachineIdDeps): Promise<string | null> => {
  try {
    const raw = await deps.getRawOsId()
    const id = raw ? normalize(raw) : null

    if (id && isUsableOsId(deps.platform, id)) {
      return id
    }

    debug('no usable OS machine id, got %o', raw)
  } catch (err) {
    debug('could not read the OS machine id: %o', err)
  }

  return null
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
export const resolveMachineId = async (deps: MachineIdDeps): Promise<string | null> => {
  const osId = await readOsId(deps)

  if (osId) {
    return hash(osId)
  }

  const hostname = deps.platform === 'linux' ? readHostname(deps) : null

  return hostname ? hash(hostname) : null
}

const defaultDeps = (): MachineIdDeps => {
  return {
    platform: process.platform,
    hostname: os.hostname,
    getRawOsId: async () => {
      // Required here rather than imported: the package loads its native addon
      // as soon as it is required, and throws if the addon is missing, which
      // would otherwise stop data-context from loading at all.
      const { getMachineId } = require('@mongodb-js/native-machine-id') as typeof import('@mongodb-js/native-machine-id')

      return getMachineId({ raw: true })
    },
  }
}

let cachedId: Promise<string | null> | undefined

/**
 * Resolved once per process and shared, so every consumer reports the same id
 * and the OS is only queried once.
 */
export const getMachineId = (): Promise<string | null> => {
  cachedId ??= resolveMachineId(defaultDeps())

  return cachedId
}
