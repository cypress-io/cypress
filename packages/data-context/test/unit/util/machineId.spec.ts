import { createHash } from 'crypto'
import { describe, expect, it, vi } from 'vitest'
import { resolveMachineIdentity } from '../../../src/util/machineId'
import type { MachineIdDeps } from '../../../src/util/machineId'

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

// Contents of /etc/machine-id captured from a Linux container.
const CAPTURED_LINUX_MACHINE_ID = '86bc6de5ee66085fd19c8d780ef28d86'

// Format-only: shaped like an IOPlatformUUID or MachineGuid, not captured from a real machine.
const FORMAT_ONLY_UUID = '5E7A0C1B-3D4F-4A2B-9C8D-1E2F3A4B5C6D'

const makeDeps = (overrides: Partial<MachineIdDeps> = {}): MachineIdDeps => {
  return {
    platform: 'linux',
    hostname: () => 'ci-runner-7f3c9',
    getRawOsId: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  }
}

describe('resolveMachineIdentity', () => {
  describe('linux', () => {
    it('hashes the machine-id', async () => {
      const getRawOsId = vi.fn().mockResolvedValue(`${CAPTURED_LINUX_MACHINE_ID}\n`)

      expect(await resolveMachineIdentity(makeDeps({ getRawOsId }))).toEqual({
        id: sha256(CAPTURED_LINUX_MACHINE_ID),
        source: 'os',
      })
    })

    it.each([
      ['no id', undefined],
      ['an empty id', ''],
      ['systemd\'s first-boot placeholder', 'uninitialized'],
      ['all zeros', '00000000000000000000000000000000'],
      ['a truncated id', '86bc6de5ee66'],
    ])('falls back to the hostname for %s', async (_label, raw) => {
      expect(await resolveMachineIdentity(makeDeps({ getRawOsId: vi.fn().mockResolvedValue(raw) }))).toEqual({
        id: sha256('ci-runner-7f3c9'),
        source: 'hostname',
      })
    })

    it('falls back to the hostname when reading the id throws', async () => {
      const getRawOsId = vi.fn().mockRejectedValue(new Error('Cannot find module \'../build/Release/native_machine_id.node\''))

      expect(await resolveMachineIdentity(makeDeps({ getRawOsId }))).toEqual({
        id: sha256('ci-runner-7f3c9'),
        source: 'hostname',
      })
    })

    it.each(['localhost', 'Localhost.Localdomain', '', '(none)'])('reports no id rather than the shared hostname %j', async (hostname) => {
      expect(await resolveMachineIdentity(makeDeps({ hostname: () => hostname }))).toEqual({ id: null, source: 'none' })
    })

    it('never reports the hash of an empty string', async () => {
      const identity = await resolveMachineIdentity(makeDeps({
        getRawOsId: vi.fn().mockResolvedValue(''),
        hostname: () => '',
      }))

      expect(identity.id).not.toBe(sha256(''))
      expect(identity).toEqual({ id: null, source: 'none' })
    })
  })

  describe.each(['darwin', 'win32'] as const)('%s', (platform) => {
    it('hashes the lowercased UUID', async () => {
      const getRawOsId = vi.fn().mockResolvedValue(FORMAT_ONLY_UUID)

      expect(await resolveMachineIdentity(makeDeps({ platform, getRawOsId }))).toEqual({
        id: sha256('5e7a0c1b-3d4f-4a2b-9c8d-1e2f3a4b5c6d'),
        source: 'os',
      })
    })

    it.each([
      ['no id', undefined],
      ['an all-zero UUID', '00000000-0000-0000-0000-000000000000'],
      ['a value that is not a UUID', 'not-a-uuid'],
    ])('reports no id, without falling back to the hostname, for %s', async (_label, raw) => {
      expect(await resolveMachineIdentity(makeDeps({ platform, getRawOsId: vi.fn().mockResolvedValue(raw) }))).toEqual({ id: null, source: 'none' })
    })

    it('reports no id when reading the id throws', async () => {
      const getRawOsId = vi.fn().mockRejectedValue(new Error('Cannot find module \'../build/Release/native_machine_id.node\''))

      expect(await resolveMachineIdentity(makeDeps({ platform, getRawOsId }))).toEqual({ id: null, source: 'none' })
    })
  })
})
