import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import os from 'os'
import osPath from 'ospath'
import path from 'path'
import Promise from 'bluebird'
import { fs } from '../../../lib/util/fs'
import * as AppData from '../../../lib/util/app_data'

// app_data.ts uses named `path` imports, so route them through the default export where vi.spyOn can reach them.
vi.mock('path', async (importOriginal) => {
  const actual = await importOriginal<typeof import('path') & { default: typeof import('path') }>()
  const defaultExport = { ...actual.default }
  const named = Object.fromEntries(Object.entries(defaultExport).map(([key, value]) => {
    return [key, typeof value === 'function' ? (...args: unknown[]) => defaultExport[key](...args) : value]
  }))

  return { ...named, default: defaultExport }
})

describe('lib/util/app_data', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('#toHashName', () => {
    const projectRoot = '/foo/bar'

    it('starts with folder name', () => {
      const hash = AppData.toHashName(projectRoot)

      expect(hash).toMatch(/^bar-/)
    })

    it('computed for given path', () => {
      const hash = AppData.toHashName(projectRoot)
      const expected = 'bar-1df481b1ec67d4d8bec721f521d4937d'

      expect(hash).toBe(expected)
    })

    // These hashes name per-project app data directories that already exist on users' machines, so they must stay the same.
    it.each([
      ['accented Latin letters', '/Users/zoë.lindqvist/Projects/café-ordering', 'café-ordering-013a15938b9c45fab8a4b7c5c376b1f0'],
      // macOS HFS+ returns paths in this form, so hashing must not normalize them.
      ['decomposed (NFD) accented Latin letters', '/Users/zoe\u0308.lindqvist/Projects/cafe\u0301-ordering', 'cafe\u0301-ordering-56057b1fda9f09a4363c204789a3e469'],
      ['Japanese', '/home/tanaka.yui/プロジェクト/在庫管理', '在庫管理-7d5befebab8b0f1148350421192347af'],
      ['an emoji outside the BMP', '/Users/priya.raman/Code/🚀-launch-site', '🚀-launch-site-ec5232ca0f404263d0a233d29fe94930'],
    ])('hashes the UTF-8 bytes of a path with %s', (_label, root, expected) => {
      expect(AppData.toHashName(root)).toBe(expected)
    })

    it.each([
      ['high', String.fromCharCode(0xd800)],
      ['low', String.fromCharCode(0xdc00)],
    ])('rejects a project path with an unpaired %s surrogate', (_half, surrogate) => {
      expect(() => AppData.toHashName(`/Users/zoë.lindqvist/Projects/café-ordering-${surrogate}`)).toThrow('found an unpaired surrogate')
    })

    it('does not handle empty project path', () => {
      const tryWithoutPath = () => {
        return AppData.toHashName()
      }

      expect(tryWithoutPath).toThrow('Missing project path')
    })
  })

  describe('#path development workspace', () => {
    beforeEach(() => {
      vi.spyOn(osPath, 'data').mockReturnValue('/app-data')
      vi.stubEnv('CYPRESS_INTERNAL_ENV', 'development')
      vi.stubEnv('CYPRESS_CONFIG_ENV', undefined)
      vi.stubEnv('CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM', undefined)
      vi.stubEnv('CYPRESS_INTERNAL_E2E_TESTING_SELF', undefined)
    })

    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it.each([1, 2, 3, 4, 5])('isolates cached user data for workspace %s', (workspace) => {
      vi.stubEnv('CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM', String(workspace))

      expect(AppData.path('cache')).toBe(path.join('/app-data', 'Cypress', 'cy', `development-workspace-${workspace}`, 'cache'))
    })

    it.each([undefined, '0'])('preserves the default folder with selector %s', (workspace) => {
      vi.stubEnv('CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM', workspace)

      expect(AppData.path('cache')).toBe(path.join('/app-data', 'Cypress', 'cy', 'development', 'cache'))
    })

    it.each(['production', 'staging', 'test'])('does not alter the %s folder', (environment) => {
      vi.stubEnv('CYPRESS_INTERNAL_ENV', environment)
      vi.stubEnv('CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM', 'invalid')

      expect(AppData.path('cache')).toBe(path.join('/app-data', 'Cypress', 'cy', environment, 'cache'))
    })

    it('honors CYPRESS_CONFIG_ENV when it selects development', () => {
      vi.stubEnv('CYPRESS_INTERNAL_ENV', 'production')
      vi.stubEnv('CYPRESS_CONFIG_ENV', 'development')
      vi.stubEnv('CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM', '4')

      expect(AppData.path('cache')).toBe(path.join('/app-data', 'Cypress', 'cy', 'development-workspace-4', 'cache'))
    })

    it('ignores the workspace when CYPRESS_CONFIG_ENV overrides development', () => {
      vi.stubEnv('CYPRESS_CONFIG_ENV', 'staging')
      vi.stubEnv('CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM', 'invalid')

      expect(AppData.path('cache')).toBe(path.join('/app-data', 'Cypress', 'cy', 'staging', 'cache'))
    })

    it('keeps the self-testing suffix after the workspace suffix', () => {
      vi.stubEnv('CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM', '4')
      vi.stubEnv('CYPRESS_INTERNAL_E2E_TESTING_SELF', '1')

      expect(AppData.path('cache')).toBe(path.join('/app-data', 'Cypress', 'cy', 'development-workspace-4-e2e-test', 'cache'))
    })

    it.each(['', '6', '7'])('rejects invalid development workspace %j', (workspace) => {
      vi.stubEnv('CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM', workspace)

      expect(() => AppData.path('cache')).toThrow('CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM must be an integer from 0 to 5')
    })
  })

  describe('#ensure', () => {
    it('does not create the symlink until the appData directory exists', async () => {
      let ensureDirCompleted = false
      let ensureDirCompletedAtSymlinkCall = null

      vi.spyOn(fs, 'removeAsync').mockResolvedValue(undefined)
      vi.spyOn(fs, 'ensureDirAsync').mockImplementation(() => {
        return Promise.delay(50).then(() => {
          ensureDirCompleted = true
        })
      })

      vi.spyOn(fs, 'ensureSymlinkAsync').mockImplementation(() => {
        ensureDirCompletedAtSymlinkCall = ensureDirCompleted

        return Promise.resolve()
      })

      await AppData.ensure()

      expect(ensureDirCompletedAtSymlinkCall, 'ensureSymlinkAsync was called before the appData directory existed').toBe(true)
    })
  })

  describe('#findCommonAncestor', () => {
    it('posix', () => {
      expect(AppData.findCommonAncestor('/a/b/c/d', '/a/b/c/d/')).toBe('/a/b/c/d')
      expect(AppData.findCommonAncestor('/a/b/c', '/a/x/y')).toBe('/a')
      expect(AppData.findCommonAncestor('/a/b/', '/a/b/')).toBe('/a/b/')
      expect(AppData.findCommonAncestor('/a', '/a/b/c')).toBe('/a')
      expect(AppData.findCommonAncestor('/a/b/c', '/a')).toBe('/a')
    })

    it('win32', () => {
      vi.spyOn(os, 'platform').mockReturnValue('win32')

      expect(AppData.findCommonAncestor('c:\\a\\b\\c\\d', 'c:\\a\\b\\c\\d\\')).toBe('c:\\a\\b\\c\\d')
      expect(AppData.findCommonAncestor('c:\\a\\b\\c', 'c:\\a\\x\\y')).toBe('c:\\a')
      expect(AppData.findCommonAncestor('c:\\a\\b\\', 'c:\\a\\b\\')).toBe('c:\\a\\b\\')
      expect(AppData.findCommonAncestor('c:\\a\\b\\', 'd:\\a\\b\\')).toBe('')
      expect(AppData.findCommonAncestor('c:\\a', 'c:\\a\\b\\c')).toBe('c:\\a')
      expect(AppData.findCommonAncestor('c:\\a\\b\\c', 'c:\\a')).toBe('c:\\a')
    })
  })

  describe('#getBundledFilePath', () => {
    it('provides an absolute path to the bundled file', () => {
      const projectRoot = '/foo/bar'
      const expectedPrefix = 'bar-1df481b1ec67d4d8bec721f521d4937d'
      const imagePath = '/img/123.png'
      const result = AppData.getBundledFilePath(projectRoot, imagePath)

      expect(result).toContain(expectedPrefix)
      expect(result).toContain(imagePath)
    })

    // @see https://github.com/cypress-io/cypress/issues/8599
    describe('issue #8599: can find a path to bundle preprocessor files that live outside the project directory', () => {
      it('on windows', () => {
        // mock / stub out path and os variables as if we were on Windows
        vi.spyOn(os, 'platform').mockReturnValue('win32')
        vi.spyOn(osPath, 'data').mockReturnValue(`C:\\Users\\foo\\AppData\\Roaming`)

        vi.spyOn(path, 'basename').mockImplementation((...args) => path.win32.basename(...args))
        vi.spyOn(path, 'dirname').mockImplementation((...args) => path.win32.dirname(...args))
        vi.spyOn(path, 'isAbsolute').mockImplementation((...args) => path.win32.isAbsolute(...args))
        vi.spyOn(path, 'join').mockImplementation((...args) => path.win32.join(...args))
        vi.spyOn(path, 'parse').mockImplementation((...args) => path.win32.parse(...args))
        vi.spyOn(path, 'normalize').mockImplementation((...args) => path.win32.normalize(...args))
        const filePathNotInProjectDirectory = `C:\\Users\\foo\\project\\support\\index.js`

        const projectRoot = `C:\\Users\\foo\\project\\nested-project`

        const result = AppData.getBundledFilePath(projectRoot, filePathNotInProjectDirectory)

        expect(result).toBe(`C:\\Users\\foo\\AppData\\Roaming\\Cypress\\cy\\test\\projects\\nested-project-5ddfc54488859fd4a685e789cc5259c9\\bundles\\support\\index.js`)
      })

      it('on linux', () => {
        vi.spyOn(os, 'platform').mockReturnValue('linux')
        vi.spyOn(osPath, 'data').mockReturnValue(`/Users/foo/.cache`)

        const filePathNotInProjectDirectory = `/Users/foo/project/support/index.js`
        const projectRoot = `/Users/foo/project/nested-project`

        const result = AppData.getBundledFilePath(projectRoot, filePathNotInProjectDirectory)

        expect(result).toBe(`/Users/foo/.cache/Cypress/cy/test/projects/nested-project-48bc0cf1ee4dff159065e8a5813d3c7f/bundles/support/index.js`)
      })

      it('on darwin/mac', () => {
        vi.spyOn(os, 'platform').mockReturnValue('linux')
        vi.spyOn(osPath, 'data').mockReturnValue(`/Users/foo/Library/Caches`)

        const filePathNotInProjectDirectory = `/Users/foo/project/support/index.js`
        const projectRoot = `/Users/foo/project/nested-project`

        const result = AppData.getBundledFilePath(projectRoot, filePathNotInProjectDirectory)

        expect(result).toBe(`/Users/foo/Library/Caches/Cypress/cy/test/projects/nested-project-48bc0cf1ee4dff159065e8a5813d3c7f/bundles/support/index.js`)
      })
    })
  })
})
