import { createHash } from 'crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  parseDarwinIoreg,
  parseLinuxMachineId,
  parseWindowsReg,
  resolveMachineIdentity,
} from '../../../src/util/machineId'
import type { MachineIdDeps } from '../../../src/util/machineId'

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

// Contents of /etc/machine-id captured from a Linux container.
const CAPTURED_LINUX_MACHINE_ID = '86bc6de5ee66085fd19c8d780ef28d86\n'

// Format-only: follows the documented `ioreg -rd1 -c IOPlatformExpertDevice`
// output shape, not a capture from a real Mac.
const FORMAT_ONLY_IOREG = [
  '{',
  '  "IOPlatformSerialNumber" = "C02ZK0RTMD6T"',
  '  "IOPlatformUUID" = "5E7A0C1B-3D4F-4A2B-9C8D-1E2F3A4B5C6D"',
  '  "IOPolledInterface" = "AppleARMWatchdogTimerHibernateHandler is not serializable"',
  '}',
  '',
].join('\n')

// Format-only: follows the documented `reg.exe QUERY ... /v MachineGuid`
// output shape, not a capture from a real Windows machine.
const FORMAT_ONLY_REG_QUERY = [
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography',
  '    MachineGuid    REG_SZ    8F1E5A3C-27B4-4D6E-9A0F-3C5B7D9E1F24',
  '',
  '',
].join('\r\n')

const makeDeps = (overrides: Partial<MachineIdDeps> = {}): MachineIdDeps => {
  return {
    platform: 'linux',
    env: {},
    hostname: () => 'ci-runner-7f3c9',
    readFile: vi.fn().mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' })),
    execFile: vi.fn().mockRejectedValue(new Error('not stubbed')),
    ...overrides,
  }
}

describe('machineId', () => {
  describe('parseLinuxMachineId', () => {
    it('reads a captured machine-id', () => {
      expect(parseLinuxMachineId(CAPTURED_LINUX_MACHINE_ID)).toBe('86bc6de5ee66085fd19c8d780ef28d86')
    })

    it.each([
      ['an empty file', ''],
      ['a lone newline', '\n'],
      ['systemd\'s first-boot placeholder', 'uninitialized\n'],
      ['all zeros', '00000000000000000000000000000000\n'],
      ['a truncated id', '86bc6de5ee66\n'],
    ])('rejects %s', (_label, contents) => {
      expect(parseLinuxMachineId(contents)).toBeNull()
    })
  })

  describe('parseDarwinIoreg', () => {
    it('extracts and lowercases IOPlatformUUID', () => {
      expect(parseDarwinIoreg(FORMAT_ONLY_IOREG)).toBe('5e7a0c1b-3d4f-4a2b-9c8d-1e2f3a4b5c6d')
    })

    it.each([
      ['no output', ''],
      ['output without IOPlatformUUID', '{\n  "IOPlatformSerialNumber" = "C02ZK0RTMD6T"\n}\n'],
      ['an all-zero UUID', '  "IOPlatformUUID" = "00000000-0000-0000-0000-000000000000"\n'],
    ])('returns null for %s', (_label, stdout) => {
      expect(parseDarwinIoreg(stdout)).toBeNull()
    })
  })

  describe('parseWindowsReg', () => {
    it('extracts and lowercases MachineGuid', () => {
      expect(parseWindowsReg(FORMAT_ONLY_REG_QUERY)).toBe('8f1e5a3c-27b4-4d6e-9a0f-3c5b7d9e1f24')
    })

    it.each([
      ['no output', ''],
      ['output without REG_SZ', 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography\r\n'],
    ])('returns null for %s', (_label, stdout) => {
      expect(parseWindowsReg(stdout)).toBeNull()
    })
  })

  describe('resolveMachineIdentity', () => {
    describe('linux', () => {
      it('hashes the dbus machine-id first', async () => {
        const readFile = vi.fn().mockResolvedValue(CAPTURED_LINUX_MACHINE_ID)

        expect(await resolveMachineIdentity(makeDeps({ readFile }))).toEqual({
          id: sha256('86bc6de5ee66085fd19c8d780ef28d86'),
          source: 'os',
        })

        expect(readFile).toHaveBeenCalledWith('/var/lib/dbus/machine-id')
      })

      it('falls through an empty dbus file to /etc/machine-id', async () => {
        const readFile = vi.fn(async (file: string) => (file === '/etc/machine-id' ? CAPTURED_LINUX_MACHINE_ID : ''))

        expect(await resolveMachineIdentity(makeDeps({ readFile }))).toEqual({
          id: sha256('86bc6de5ee66085fd19c8d780ef28d86'),
          source: 'os',
        })
      })

      it('falls back to the hostname when no machine-id is usable', async () => {
        const readFile = vi.fn().mockResolvedValue('uninitialized\n')

        expect(await resolveMachineIdentity(makeDeps({ readFile }))).toEqual({
          id: sha256('ci-runner-7f3c9'),
          source: 'hostname',
        })
      })

      it.each(['localhost', 'Localhost.Localdomain', '', '(none)'])('reports no id rather than the shared hostname %j', async (hostname) => {
        expect(await resolveMachineIdentity(makeDeps({ hostname: () => hostname }))).toEqual({ id: null, source: 'none' })
      })

      it('never reports the hash of an empty string', async () => {
        const identity = await resolveMachineIdentity(makeDeps({
          readFile: vi.fn().mockResolvedValue(''),
          hostname: () => '',
        }))

        expect(identity.id).not.toBe(sha256(''))
        expect(identity).toEqual({ id: null, source: 'none' })
      })
    })

    describe('darwin', () => {
      it('runs ioreg by absolute path and hashes the UUID', async () => {
        const execFile = vi.fn().mockResolvedValue(FORMAT_ONLY_IOREG)

        expect(await resolveMachineIdentity(makeDeps({ platform: 'darwin', execFile }))).toEqual({
          id: sha256('5e7a0c1b-3d4f-4a2b-9c8d-1e2f3a4b5c6d'),
          source: 'os',
        })

        expect(execFile).toHaveBeenCalledWith('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'])
      })

      it('reports no id, without throwing, when ioreg output has no UUID', async () => {
        const execFile = vi.fn().mockResolvedValue('')

        expect(await resolveMachineIdentity(makeDeps({ platform: 'darwin', execFile }))).toEqual({ id: null, source: 'none' })
      })

      it('reports no id when ioreg fails, and does not fall back to the hostname', async () => {
        expect(await resolveMachineIdentity(makeDeps({ platform: 'darwin' }))).toEqual({ id: null, source: 'none' })
      })
    })

    describe('win32', () => {
      it('runs reg.exe from SystemRoot and hashes MachineGuid', async () => {
        const execFile = vi.fn().mockResolvedValue(FORMAT_ONLY_REG_QUERY)

        expect(await resolveMachineIdentity(makeDeps({ platform: 'win32', env: { SystemRoot: 'D:\\Windows' }, execFile }))).toEqual({
          id: sha256('8f1e5a3c-27b4-4d6e-9a0f-3c5b7d9e1f24'),
          source: 'os',
        })

        expect(execFile).toHaveBeenCalledWith('D:\\Windows\\System32\\reg.exe', ['QUERY', 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'])
      })

      it('finds reg.exe when the environment has neither SystemRoot nor windir', async () => {
        const execFile = vi.fn().mockResolvedValue(FORMAT_ONLY_REG_QUERY)

        await resolveMachineIdentity(makeDeps({ platform: 'win32', env: {}, execFile }))

        expect(execFile).toHaveBeenCalledWith('C:\\Windows\\System32\\reg.exe', expect.any(Array))
      })
    })

    it('reports no id on an unsupported platform', async () => {
      expect(await resolveMachineIdentity(makeDeps({ platform: 'freebsd' }))).toEqual({ id: null, source: 'none' })
    })
  })
})
