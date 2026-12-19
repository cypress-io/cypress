import { describe, it, expect, beforeEach, vi } from 'vitest'
import os from 'os'
import cp from 'child_process'
import fs from 'fs-extra'
import { PassThrough } from 'stream'
import type { FoundBrowser } from '@packages/types'
import * as darwinHelper from '../../lib/darwin'
import * as linuxHelper from '../../lib/linux'
import { utils } from '../../lib/utils'
import type * as darwinUtil from '../../lib/darwin/util'
import { findApp } from '../../lib/darwin/util'
import { launch } from '../../lib/browsers'
import { knownBrowsers } from '../../lib/known-browsers'

vi.mock('os', async (importActual) => {
  const actual = await importActual()

  return {
    default: {
      // @ts-expect-error - importActual() returns unknown
      ...actual.default,
      arch: vi.fn(),
      homedir: vi.fn(),
      platform: vi.fn(),
    },
  }
})

vi.mock('fs-extra', async (importActual) => {
  const actual = await importActual()

  return {
    default: {
      // @ts-expect-error - importActual() returns unknown
      ...actual.default,
      readFile: vi.fn(),
    },
  }
})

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

function generatePlist (key, value) {
  return `
    <?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
    <plist version="1.0">
      <dict>
        <key>${key}</key>
        <string>${value}</string>
      </dict>
    </plist>
  `
}

describe('darwin browser detection', () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    // spies on shared objects (like `utils.execa`) must not leak into other tests
    vi.restoreAllMocks()
    vi.resetAllMocks()
    vi.mocked(fs.readFile).mockRejectedValue({ code: 'ENOENT' })
    vi.mocked(os.homedir).mockReturnValue('/Users/someone')
  })

  it('detects browsers as expected', async () => {
    // this test uses the macOS detectors to stub out the expected calls
    const flatFindAppParams: darwinUtil.FindAppParams[] = []

    // mdfind only exists on macOS: stub it out so the /Applications fallback is
    // exercised deterministically on every OS
    vi.spyOn(utils, 'execa').mockRejectedValue(new Error('mdfind not available'))

    for (const browser in darwinHelper.browsers) {
      for (const channel in darwinHelper.browsers[browser]) {
        flatFindAppParams.push(darwinHelper.browsers[browser][channel])
      }
    }

    // @ts-expect-error - mock implementation doesn't match fs.readFile's overloads
    vi.mocked(fs.readFile).mockImplementation((file: string, _options: any): Promise<string> => {
      const foundAppParams = flatFindAppParams.find((findAppParams) => `/Applications/${findAppParams.appName}/Contents/Info.plist` === file)

      if (foundAppParams) {
        return Promise.resolve(generatePlist(foundAppParams.versionProperty, 'someVersion'))
      }

      throw new Error('File not found')
    })

    const mappedBrowsers = []

    for (const browser of knownBrowsers) {
      const foundBrowser = await darwinHelper.detect(browser)
      const findAppParams = darwinHelper.browsers[browser.name][browser.channel]

      mappedBrowsers.push({
        ...browser,
        ...foundBrowser,
        findAppParams,
      })
    }

    expect(mappedBrowsers).toMatchSnapshot()
  })

  describe('findApp mdfind lookup', () => {
    const chrome = {
      appName: 'Google Chrome.app',
      executable: 'Contents/MacOS/Google Chrome',
      bundleId: 'com.google.Chrome',
      versionProperty: 'KSVersion',
    }

    // the canonical install
    const applicationsApp = '/Applications/Google Chrome.app'
    // a renamed copy directly in /Applications
    const renamedApp = '/Applications/Google Chrome (old).app'
    // installed in a subfolder of /Applications
    const thirdPartyApp = '/Applications/3rdParty/Google Chrome.app'
    // user install in ~/Applications
    const userApp = '/Users/someone/Applications/Google Chrome.app'
    // copies elsewhere, e.g. old downloads or vendored builds
    const downloadsApp = '/Users/someone/Downloads/Google Chrome.app'
    const vendoredOldApp = '/Users/someone/work/chrome/mac-120/Google Chrome.app'
    const vendoredNewApp = '/Users/someone/work/chrome/mac-131/Google Chrome.app'
    // installed on another drive
    const volumeApp = '/Volumes/Work SSD/Applications/Google Chrome.app'

    // copies that are not installs the user can launch
    const trashApp = '/Users/someone/.Trash/Google Chrome.app'
    const cacheApp = '/Users/someone/Library/Caches/x/Google Chrome.app'

    const plistPath = (appPath: string) => `${appPath}/Contents/Info.plist`

    const stubMdFind = (stdout: string) => {
      // Safe because findApp only reads `stdout` from the execa result
      vi.spyOn(utils, 'execa').mockResolvedValue({ stdout } as any)
    }

    // each path maps to its version, or to null for a plist without the version key
    const stubPlists = (versions: Record<string, string | null>) => {
      // @ts-expect-error - mock implementation doesn't match fs.readFile's overloads
      vi.mocked(fs.readFile).mockImplementation((file: string): Promise<string> => {
        const version = versions[file]

        if (version === null) {
          return Promise.resolve(generatePlist('CFBundleName', 'Google Chrome'))
        }

        if (version) {
          return Promise.resolve(generatePlist(chrome.versionProperty, version))
        }

        return Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))
      })
    }

    const expectedApp = (appPath: string, version: string) => {
      return {
        path: `${appPath}/Contents/MacOS/Google Chrome`,
        version,
      }
    }

    it('uses /Applications/<App>.app without calling mdfind when its plist can be read', async () => {
      stubMdFind(`${thirdPartyApp}\n`)
      stubPlists({ [plistPath(applicationsApp)]: '101.0.2' })

      await expect(findApp(chrome)).resolves.toEqual(expectedApp(applicationsApp, '101.0.2'))

      expect(utils.execa).not.toHaveBeenCalled()
    })

    it('lists /Applications/<App>.app even when its plist has no version key', async () => {
      stubMdFind(`${thirdPartyApp}\n`)
      stubPlists({ [plistPath(applicationsApp)]: null, [plistPath(thirdPartyApp)]: '100.0.1' })

      await expect(findApp(chrome)).resolves.toEqual(expectedApp(applicationsApp, 'undefined'))
    })

    it('calls mdfind with the bundle id as an argument array and a timeout', async () => {
      stubMdFind(`${thirdPartyApp}\n`)
      stubPlists({ [plistPath(thirdPartyApp)]: '100.0.1' })

      await expect(findApp(chrome)).resolves.toEqual(expectedApp(thirdPartyApp, '100.0.1'))

      expect(utils.execa).toHaveBeenCalledWith('mdfind', ['kMDItemCFBundleIdentifier=="com.google.Chrome"'], { timeout: 3000 })
    })

    it('keeps spaces at the start or end of a path and ignores empty lines', async () => {
      const spacedApp = '/Users/someone/Downloads/ Google Chrome.app '

      stubMdFind(`\n${spacedApp}\n\n`)
      stubPlists({ [plistPath(spacedApp)]: '99.0.0' })

      await expect(findApp(chrome)).resolves.toEqual(expectedApp(spacedApp, '99.0.0'))
    })

    it('picks the highest version among renamed copies directly in /Applications', async () => {
      stubMdFind([renamedApp, '/Applications/Google Chrome 2.app', userApp].join('\n'))
      stubPlists({
        [plistPath(renamedApp)]: '99.0.0',
        [plistPath('/Applications/Google Chrome 2.app')]: '101.0.2',
        [plistPath(userApp)]: '102.0.0',
      })

      await expect(findApp(chrome)).resolves.toEqual(expectedApp('/Applications/Google Chrome 2.app', '101.0.2'))
    })

    it('prefers copies inside /Applications or ~/Applications over a newer copy elsewhere', async () => {
      stubMdFind([downloadsApp, thirdPartyApp, userApp].join('\n'))
      stubPlists({
        [plistPath(downloadsApp)]: '120.0.0',
        [plistPath(thirdPartyApp)]: '100.0.1',
        [plistPath(userApp)]: '99.0.0',
      })

      await expect(findApp(chrome)).resolves.toEqual(expectedApp(thirdPartyApp, '100.0.1'))
    })

    it('picks the highest version, not the first path, among copies elsewhere', async () => {
      stubMdFind([vendoredOldApp, vendoredNewApp].join('\n'))
      stubPlists({
        [plistPath(vendoredOldApp)]: '120.0.6099.109',
        [plistPath(vendoredNewApp)]: '131.0.6778.85',
      })

      await expect(findApp(chrome)).resolves.toEqual(expectedApp(vendoredNewApp, '131.0.6778.85'))
    })

    it('compares beta version numbers, so 140.0b10 is newer than 140.0b9', async () => {
      stubMdFind([vendoredOldApp, vendoredNewApp].join('\n'))
      stubPlists({
        [plistPath(vendoredOldApp)]: '140.0b10',
        [plistPath(vendoredNewApp)]: '140.0b9',
      })

      await expect(findApp(chrome)).resolves.toEqual(expectedApp(vendoredOldApp, '140.0b10'))
    })

    it('breaks a version tie with the alphabetical path order, whatever mdfind returns', async () => {
      stubMdFind([vendoredNewApp, downloadsApp].join('\n'))
      stubPlists({
        [plistPath(vendoredNewApp)]: '99.0.0',
        [plistPath(downloadsApp)]: '99.0.0',
      })

      await expect(findApp(chrome)).resolves.toEqual(expectedApp(downloadsApp, '99.0.0'))
    })

    it('skips copies with an unreadable plist or no version key', async () => {
      stubMdFind([thirdPartyApp, userApp, '/Applications/Other/Google Chrome.app'].join('\n'))
      stubPlists({
        [plistPath(thirdPartyApp)]: null,
        [plistPath(userApp)]: '99.0.0',
      })

      await expect(findApp(chrome)).resolves.toEqual(expectedApp(userApp, '99.0.0'))
    })

    it('uses a copy on another volume only when there is no other candidate', async () => {
      stubMdFind([volumeApp, downloadsApp].join('\n'))
      stubPlists({
        [plistPath(volumeApp)]: '120.0.0',
        [plistPath(downloadsApp)]: '99.0.0',
      })

      await expect(findApp(chrome)).resolves.toEqual(expectedApp(downloadsApp, '99.0.0'))

      stubMdFind(`${volumeApp}\n`)

      await expect(findApp(chrome)).resolves.toEqual(expectedApp(volumeApp, '120.0.0'))
    })

    it('never reads copies in the Trash or in a cache', async () => {
      stubMdFind([trashApp, cacheApp, downloadsApp].join('\n'))
      stubPlists({
        [plistPath(trashApp)]: '1.0.0',
        [plistPath(cacheApp)]: '3.0.0',
        [plistPath(downloadsApp)]: '99.0.0',
      })

      await expect(findApp(chrome)).resolves.toEqual(expectedApp(downloadsApp, '99.0.0'))

      expect(fs.readFile).not.toHaveBeenCalledWith(plistPath(trashApp), 'utf8')
      expect(fs.readFile).not.toHaveBeenCalledWith(plistPath(cacheApp), 'utf8')
    })

    it('rejects with the /Applications error when no copy is usable', async () => {
      stubMdFind([trashApp, thirdPartyApp].join('\n'))
      stubPlists({ [plistPath(thirdPartyApp)]: null })

      await expect(findApp(chrome)).rejects.toThrow(`Info.plist not found: ${plistPath(applicationsApp)}`)
    })

    it.each([
      ['an empty document', '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"></plist>'],
      ['a single value', '<plist version="1.0"><string>Google Chrome</string></plist>'],
    ])('rejects with a clear error when the plist holds %s', async (_name, contents) => {
      stubMdFind('')
      // @ts-expect-error - mock implementation doesn't match fs.readFile's overloads
      vi.mocked(fs.readFile).mockResolvedValue(contents)

      await expect(findApp(chrome)).rejects.toThrow(`Info.plist has no properties: ${plistPath(applicationsApp)}`)
    })

    it('rejects when mdfind returns nothing and /Applications has no plist', async () => {
      stubMdFind('')

      await expect(findApp(chrome)).rejects.toThrow('Info.plist not found')
    })

    it('rejects when mdfind fails and /Applications has no plist', async () => {
      vi.spyOn(utils, 'execa').mockRejectedValue(new Error('mdfind not available'))

      await expect(findApp(chrome)).rejects.toThrow('Info.plist not found')
    })

    it('skips mdfind for a while after it times out', async () => {
      const now = Date.now()

      vi.spyOn(Date, 'now').mockReturnValue(now)
      vi.spyOn(utils, 'execa').mockRejectedValue(Object.assign(new Error('timed out'), { timedOut: true }))

      await expect(findApp(chrome)).rejects.toThrow('Info.plist not found')
      await expect(findApp(chrome)).rejects.toThrow('Info.plist not found')

      expect(utils.execa).toHaveBeenCalledTimes(1)

      // once the backoff is over, mdfind runs again
      vi.mocked(Date.now).mockReturnValue(now + 60000)
      stubMdFind(`${downloadsApp}\n`)
      stubPlists({ [plistPath(downloadsApp)]: '99.0.0' })

      await expect(findApp(chrome)).resolves.toEqual(expectedApp(downloadsApp, '99.0.0'))
    })
  })

  it('getVersionString is re-exported from linuxHelper', () => {
    expect(darwinHelper.getVersionString).toEqual(linuxHelper.getVersionString)
  })

  describe('forces correct architecture', () => {
    beforeEach(() => {
      vi.unstubAllEnvs()
      vi.stubEnv('env2', 'false')
      vi.stubEnv('env3', 'true')
      vi.mocked(os.platform).mockReturnValue('darwin')
      vi.spyOn(utils, 'which').mockResolvedValue('/usr/local/bin/google-chrome')
      vi.mocked(cp.spawn).mockImplementation(() => {
        const mock: any = {
          on: vi.fn(),
          once: vi.fn(),
          stdout: new PassThrough(),
          stderr: new PassThrough(),
          kill: vi.fn(),
        }

        mock.on.mockImplementation((event: string, callback: (...args: any[]) => void) => {
          if (event === 'exit') {
            setTimeout(() => callback(), 0)
          }

          if (event === 'close') {
            setTimeout(() => callback(), 0)
          }
        })

        mock.stderr.end()
        mock.stdout.end()

        return mock as cp.ChildProcess
      })
    })

    describe('in version detection', () => {
      it('uses arch and ARCHPREFERENCE on arm64', async () => {
        vi.mocked(os.arch).mockReturnValue('arm64')

        // this will error since we aren't setting stdout
        await (darwinHelper.detect(knownBrowsers[0]).catch(() => {}))

        expect(cp.spawn).toHaveBeenNthCalledWith(1, 'arch', [knownBrowsers[0].binary, '--version'], expect.objectContaining({
          env: expect.objectContaining({
            ARCHPREFERENCE: 'arm64,x86_64',
            env2: 'false',
            env3: 'true',
          }),
        }))
      })

      it('does not use `arch` on x64', async () => {
        vi.mocked(os.arch).mockReturnValue('x64')

        // this will error since we aren't setting stdout
        await (darwinHelper.detect(knownBrowsers[0]).catch(() => {}))

        expect(cp.spawn).toHaveBeenNthCalledWith(1, knownBrowsers[0].binary, ['--version'], expect.objectContaining({
          env: expect.objectContaining({
            env2: 'false',
            env3: 'true',
          }),
        }))
      })
    })

    describe('in browser launching', () => {
      it('uses arch and ARCHPREFERENCE on arm64', async () => {
        vi.mocked(os.arch).mockReturnValue('arm64')

        await launch({ path: 'chrome' } as unknown as FoundBrowser, 'url', 123, ['arg1'], { env1: 'true', env2: 'true' })

        expect(cp.spawn).toHaveBeenNthCalledWith(1, 'arch', ['chrome', 'url', 'arg1'], expect.objectContaining({
          env: expect.objectContaining({
            ARCHPREFERENCE: 'arm64,x86_64',
            env1: 'true',
            env2: 'false',
            env3: 'true',
          }),
        }))
      })

      it('does not use `arch` on x64', async () => {
        vi.mocked(os.arch).mockReturnValue('x64')

        await launch({ path: 'chrome' } as unknown as FoundBrowser, 'url', 123, ['arg1'], { env1: 'true', env2: 'true' })

        expect(cp.spawn).toHaveBeenNthCalledWith(1, 'chrome', ['url', 'arg1'], expect.objectContaining({
          env: expect.objectContaining({
            env1: 'true',
            env2: 'false',
            env3: 'true',
          }),
        }))

        // @ts-expect-error - cp.spawn is typed as the real function, not a vi mock
        expect(cp.spawn.mock.calls[0][2].env).not.toHaveProperty('ARCHPREFERENCE')
      })
    })
  })
})
