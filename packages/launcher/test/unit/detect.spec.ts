import { describe, it, expect, beforeEach, vi } from 'vitest'
import _ from 'lodash'
import cp from 'child_process'
import { EventEmitter } from 'stream'
import { detect, detectByPath, getMajorVersion } from '../../lib/detect'
import { goalBrowsers } from '../fixtures'
import os from 'os'
import { log } from '../log'
import { detect as linuxDetect } from '../../lib/linux'
import { detect as darwinDetect } from '../../lib/darwin'
import { detect as windowsDetect } from '../../lib/windows'
import type { Browser } from '@packages/types'

vi.mock('child_process', async (importActual) => {
  const actual = await importActual()

  return {
    default: {
      // @ts-expect-error - importActual() returns unknown
      ...actual.default,
      spawn: vi.fn(),
    },
  }
})

vi.mock('../../lib/linux', async (importActual) => {
  const actual = await importActual()

  return {
    // @ts-expect-error - importActual() returns unknown
    ...actual,
    detect: vi.fn(),
  }
})

vi.mock('../../lib/darwin', async (importActual) => {
  const actual = await importActual()

  return {
    // @ts-expect-error - importActual() returns unknown
    ...actual,
    detect: vi.fn(),
  }
})

vi.mock('../../lib/windows', async (importActual) => {
  const actual = await importActual()

  return {
    // @ts-expect-error - importActual() returns unknown
    ...actual,
    detect: vi.fn(),
  }
})

describe('detect', () => {
  beforeEach(async () => {
    vi.unstubAllEnvs()
    vi.resetAllMocks()

    const { detect: linuxDetectActual } = await vi.importActual<typeof import('../../lib/linux')>('../../lib/linux')
    const { detect: darwinDetectActual } = await vi.importActual<typeof import('../../lib/darwin')>('../../lib/darwin')
    const { detect: windowsDetectActual } = await vi.importActual<typeof import('../../lib/windows')>('../../lib/windows')

    vi.mocked(linuxDetect).mockImplementation(linuxDetectActual)
    vi.mocked(darwinDetect).mockImplementation(darwinDetectActual)
    vi.mocked(windowsDetect).mockImplementation(windowsDetectActual)

    const { spawn } = await vi.importActual<typeof import('child_process')>('child_process')

    vi.mocked(cp.spawn).mockImplementation(spawn)
  })

  // making simple to debug tests
  // using DEBUG=... flag

  it('returns the browsers reported by the platform helper', async () => {
    const stubDetect = (browser: Browser) => {
      return Promise.resolve({
        name: browser.name,
        path: `/path/to/${browser.name}`,
        version: '130.0.0.0',
      })
    }

    // @ts-expect-error - stub resolves a partial FoundBrowser
    vi.mocked(linuxDetect).mockImplementation(stubDetect)
    vi.mocked(darwinDetect).mockImplementation(stubDetect)
    // @ts-expect-error - stub resolves a partial FoundBrowser
    vi.mocked(windowsDetect).mockImplementation(stubDetect)

    const browsers = await detect()

    log('detected browsers %j', browsers)
    expect(browsers).toBeInstanceOf(Array)

    const mainProps = browsers.map((val) => _.pick(val, ['name', 'version']))

    log('%d browsers\n%j', browsers.length, mainProps)

    expect(browsers.length).toBeGreaterThan(0)

    browsers.forEach((browser) => {
      expect(browser.majorVersion).toEqual('130')
    })
  })

  it('rejects on a platform without a helper', async () => {
    vi.spyOn(os, 'platform').mockReturnValue('freebsd')

    await expect(detect()).rejects.toThrow('Could not find helper for freebsd')
  })

  it('checks browser definitions one at a time and keeps their order', async () => {
    let inFlight = 0
    let maxInFlight = 0

    const stubDetect = async (browser: Browser) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)

      // later definitions finish first, so completion order differs from input order
      await new Promise((resolve) => setTimeout(resolve, 20 - Number(browser.name.split('-')[1])))

      inFlight--

      return {
        name: browser.name,
        path: `/path/to/${browser.name}`,
        version: '1.0.0',
      }
    }

    // @ts-expect-error - stub resolves a partial FoundBrowser
    vi.mocked(linuxDetect).mockImplementation(stubDetect)
    vi.mocked(darwinDetect).mockImplementation(stubDetect)
    // @ts-expect-error - stub resolves a partial FoundBrowser
    vi.mocked(windowsDetect).mockImplementation(stubDetect)

    const goal = _.range(10).map((i) => ({ name: `browser-${i}`, binary: `browser-${i}`, versionRegex: /(\S+)/ }))

    // @ts-expect-error - goal fixtures are partial Browser objects
    const browsers = await detect(goal)

    expect(browsers.map(({ name }) => name)).toEqual(goal.map(({ name }) => name))
    expect(maxInFlight).toBe(1)
  })

  describe('#getMajorVersion', () => {
    it('parses major version from provided string', () => {
      expect(getMajorVersion('123.45.67')).toEqual('123')
      expect(getMajorVersion('Browser 77.1.0')).toEqual('Browser 77')
      expect(getMajorVersion('999')).toEqual('999')
    })
  })

  describe('#detect', () => {
    const testBrowser = {
      name: 'test-browser',
      family: 'chromium',
      channel: 'test-channel',
      displayName: 'Test Browser',
      versionRegex: /Test Browser (\S+)/,
      binary: 'test-browser-beta',
    }

    it('validates browser with own validator property', async () => {
      // @ts-expect-error - stub resolves a partial FoundBrowser
      vi.mocked(linuxDetect).mockImplementation((browser) => {
        return Promise.resolve({
          name: browser.name,
          path: '/path/to/test-browser',
          version: '130',
        })
      })

      vi.mocked(darwinDetect).mockImplementation((browser) => {
        return Promise.resolve({
          name: browser.name,
          path: '/path/to/test-browser',
          version: '130',
        })
      })

      // @ts-expect-error - stub resolves a partial FoundBrowser
      vi.mocked(windowsDetect).mockImplementation((browser) => {
        return Promise.resolve({
          name: browser.name,
          path: '/path/to/test-browser',
          version: '130',
        })
      })

      const mockValidator = vi.fn().mockReturnValue({ isSupported: true })

      const foundBrowsers = await detect([{ ...testBrowser as Browser, validator: mockValidator }])

      expect(foundBrowsers).toHaveLength(1)

      const foundTestBrowser = foundBrowsers[0]

      expect(foundTestBrowser.name).toEqual('test-browser')
      expect(foundTestBrowser.displayName).toEqual('Test Browser')
      expect(foundTestBrowser.majorVersion, 'majorVersion').toEqual('130')
      expect(foundTestBrowser.unsupportedVersion, 'unsupportedVersion').toBeUndefined()
      expect(foundTestBrowser.warning, 'warning').toBeUndefined()
      expect(mockValidator).toHaveBeenCalled()
    })
  })

  describe('#detectByPath', () => {
    let cpSpawnCallback: (cmd: string, args: readonly string[], opts, cp: cp.ChildProcess) => void

    beforeEach(() => {
      vi.unstubAllEnvs()
      vi.resetAllMocks()

      vi.mocked(cp.spawn).mockImplementation((cmd, args, opts) => {
        const cpSpawnMock = {
          on: vi.fn(),
          stdout: new EventEmitter(),
          stderr: new EventEmitter(),
          kill: vi.fn(),
        }

        cpSpawnMock.on.mockImplementation((event: string, callback: (...args: any[]) => void) => {
          if (event === 'exit') {
            setTimeout(() => callback(), 0)
          }

          if (event === 'close') {
            setTimeout(() => callback(), 0)
          }
        })

        cpSpawnCallback(cmd, args, opts, cpSpawnMock as unknown as cp.ChildProcess)

        return cpSpawnMock as unknown as cp.ChildProcess
      })

      cpSpawnCallback = (cmd, args, opts, cpSpawnMock) => {
        // FIXME: these tests really should be reworked to run the same regardless of OS/CPU architecture
        const command = os.arch() === 'arm64' ? args[0] : cmd

        if (command === '/Applications/My Shiny New Browser.app') {
          setTimeout(() => {
            cpSpawnMock.stdout.emit('data', 'foo-browser v100.1.2.3')
          }, 0)

          return
        }

        if (command === '/foo/bar/browser') {
          setTimeout(() => {
            cpSpawnMock.stdout.emit('data', 'foo-browser v9001.1.2.3')
          }, 0)

          return
        }

        if (command === '/not/a/browser') {
          setTimeout(() => {
            cpSpawnMock.stdout.emit('data', 'not a browser version string')
          }, 0)

          return
        }

        if (command === '/crashes') {
          setTimeout(() => {
            cpSpawnMock.stderr.emit('data', 'error while loading shared libraries: libnss3.so')
          }, 0)

          return
        }

        if (command === '/very/noisy') {
          setTimeout(() => {
            cpSpawnMock.stderr.emit('data', 'x'.repeat(5000))
          }, 0)

          return
        }

        if (command === '/not/a/real/path') {
          setTimeout(() => {
            cpSpawnMock.stdout.emit('data', '')
          }, 0)

          return
        }
      }
    })

    it('detects by path', async () => {
      // @ts-expect-error - goal fixtures are partial Browser objects
      const foundBrowser = await detectByPath('/foo/bar/browser', goalBrowsers)

      const expectedBrowser = goalBrowsers.find(({ name }) => name === 'foo-browser')

      expect(foundBrowser).toEqual({
        ...expectedBrowser,
        displayName: 'Custom Foo Browser',
        info: 'Loaded from /foo/bar/browser',
        custom: true,
        version: '9001.1.2.3',
        majorVersion: '9001',
        path: '/foo/bar/browser',
      })
    })

    it('rejects when there was no matching versionRegex', async () => {
      try {
        // @ts-expect-error - goal fixtures are partial Browser objects
        await detectByPath('/not/a/browser', goalBrowsers)

        throw new Error('Should not find a browser')
      } catch (err) {
        expect(err.notDetectedAtPath).toBe(true)
        // The caller needs to see what the binary printed to know why it was not recognized
        expect(err.message).toContain('/not/a/browser --version')
        expect(err.message).toContain('not a browser version string')
      }
    })

    it('reports what the command wrote to stderr', async () => {
      try {
        // @ts-expect-error - goal fixtures are partial Browser objects
        await detectByPath('/crashes', goalBrowsers)

        throw new Error('Should not find a browser')
      } catch (err) {
        expect(err.message).toContain('printed: (nothing)')
        expect(err.message).toContain('wrote to stderr: error while loading shared libraries: libnss3.so')
      }
    })

    it('keeps a very long report short', async () => {
      try {
        // @ts-expect-error - goal fixtures are partial Browser objects
        await detectByPath('/very/noisy', goalBrowsers)

        throw new Error('Should not find a browser')
      } catch (err) {
        expect(err.message.length).toBeLessThan(1500)
        expect(err.message).toContain('...')
      }
    })

    it('says so when the command printed nothing', async () => {
      try {
        // @ts-expect-error - goal fixtures are partial Browser objects
        await detectByPath('/not/a/real/path', goalBrowsers)

        throw new Error('Should not find a browser')
      } catch (err) {
        expect(err.message).toContain('printed: (nothing)')
      }
    })

    it('rejects when there was an error executing the command', async () => {
      try {
        // @ts-expect-error - goal fixtures are partial Browser objects
        await detectByPath('/not/a/real/path', goalBrowsers)
        throw new Error('Should not find a browser')
      } catch (err) {
        expect(err.notDetectedAtPath).toBe(true)
      }
    })

    it('works with spaces in the path', async () => {
      // @ts-expect-error - goal fixtures are partial Browser objects
      const foundBrowser = await detectByPath('/Applications/My Shiny New Browser.app', goalBrowsers)

      const expectedBrowser = goalBrowsers.find(({ name }) => name === 'foo-browser')

      expect(foundBrowser).toEqual({
        ...expectedBrowser,
        displayName: 'Custom Foo Browser',
        info: 'Loaded from /Applications/My Shiny New Browser.app',
        custom: true,
        version: '100.1.2.3',
        majorVersion: '100',
        path: '/Applications/My Shiny New Browser.app',
      })
    })
  })
})
