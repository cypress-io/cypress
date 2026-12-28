import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import type { Mock } from 'vitest'
import execa from 'execa'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import type { DataContext } from '../../../src'
import { ProjectActions } from '../../../src/actions/ProjectActions'
import { createTestDataContext } from '../helper'
import type { SpecWithRelativeRoot, TestingType } from '@packages/types'

vi.mock('execa')

describe('ProjectActions', () => {
  let ctx: DataContext
  let actions: ProjectActions

  beforeEach(() => {
    ctx = createTestDataContext('open')

    actions = new ProjectActions(ctx)
  })

  describe('hasNonExampleSpec', () => {
    describe('testing type not set yet', () => {
      it('should indicate there are NO non example spec files if empty', async () => {
        expect(ctx.project.specs).toHaveLength(0)

        const hasNonExampleSpec = await actions.hasNonExampleSpec()

        expect(hasNonExampleSpec).toBe(false)
      })
    })

    describe('testing type is e2e', () => {
      beforeEach(() => {
        ctx.coreData.currentTestingType = 'e2e'
      })

      it('should indicate there are NO non example spec files with only examples', async () => {
        const mockSpecs = [
          {
            name: 'todo.cy.js',
            relativeToCommonRoot: '1-getting-started/todo.cy.js',
          },
        ] as SpecWithRelativeRoot[]

        ctx.project.setSpecs(mockSpecs)

        expect(ctx.project.specs).toHaveLength(1)

        const hasNonExampleSpec = await actions.hasNonExampleSpec()

        expect(hasNonExampleSpec).toBe(false)
      })

      it('should indicate there are non example spec files with examples and non example', async () => {
        const mockSpecs = [
          {
            name: 'todo.cy.js',
            relativeToCommonRoot: '1-getting-started/todo.cy.js',
          },
          {
            name: 'my-example.cy.js',
            relativeToCommonRoot: 'my-example.cy.js',
          },
        ] as SpecWithRelativeRoot[]

        ctx.project.setSpecs(mockSpecs)

        expect(ctx.project.specs).toHaveLength(2)

        const hasNonExampleSpec = await actions.hasNonExampleSpec()

        expect(hasNonExampleSpec).toBe(true)
      })
    })

    describe('testing type is component', () => {
      it('should indicate there are NO non example spec files with no specs', async () => {
        const mockSpecs = [] as SpecWithRelativeRoot[]

        ctx.coreData.currentTestingType = 'component'
        ctx.project.setSpecs(mockSpecs)

        expect(ctx.project.specs).toHaveLength(0)

        const hasNonExampleSpec = await actions.hasNonExampleSpec()

        expect(hasNonExampleSpec).toBe(false)
      })

      // there are no examples for component tests, so any component spec file should be a non-example
      it('should indicate there are non example spec files with any spec', async () => {
        const mockSpecs = [
          { name: 'test-1.cy.js' },
        ] as SpecWithRelativeRoot[]

        ctx.coreData.currentTestingType = 'component'
        ctx.project.setSpecs(mockSpecs)

        expect(ctx.project.specs).toHaveLength(1)

        const hasNonExampleSpec = await actions.hasNonExampleSpec()

        expect(hasNonExampleSpec).toBe(true)
      })
    })
  })

  describe('runSpec', () => {
    describe('no project', () => {
      it('should fail with `NO_PROJECT`', async () => {
        const result = await ctx.actions.project.runSpec({ specPath: '/Users/blah/Desktop/application/cypress/e2e/abc.cy.ts' })

        expect(result).toMatchObject({
          code: 'NO_PROJECT',
          detailMessage: expect.any(String),
        })
      })
    })

    describe('empty specPath', () => {
      beforeEach(() => {
        ctx.coreData.currentProject = '/cy-project'
      })

      it('should fail with `NO_SPEC_PATH`', async () => {
        const result = await ctx.actions.project.runSpec({ specPath: '' })

        expect(result).toMatchObject({
          code: 'NO_SPEC_PATH',
          detailMessage: expect.any(String),
        })
      })
    })

    describe('no specPattern match', () => {
      beforeEach(() => {
        ctx.coreData.currentProject = '/cy-project'
        vi.spyOn(ctx.project, 'matchesSpecPattern').mockResolvedValue(false)
      })

      it('should fail with `NO_SPEC_PATTERN_MATCH`', async () => {
        const result = await ctx.actions.project.runSpec({ specPath: '/Users/blah/Desktop/application/e2e/abc.cy.ts' })

        expect(result).toMatchObject({
          code: 'NO_SPEC_PATTERN_MATCH',
          detailMessage: expect.any(String),
        })
      })
    })

    describe('spec file not found', () => {
      beforeEach(() => {
        ctx.coreData.currentProject = '/cy-project'
        vi.spyOn(ctx.project, 'matchesSpecPattern').mockImplementation((specFile: string) => {
          if (specFile.includes('e2e')) {
            return Promise.resolve(true)
          }

          return Promise.resolve(false)
        })

        vi.spyOn(ctx.fs, 'existsSync').mockReturnValue(false)
      })

      it('should fail with `SPEC_NOT_FOUND`', async () => {
        const result = await ctx.actions.project.runSpec({ specPath: '/Users/blah/Desktop/application/e2e/abc.cy.ts' })

        expect(result).toMatchObject({
          code: 'SPEC_NOT_FOUND',
          detailMessage: expect.any(String),
        })
      })
    })

    describe('matched testing type not configured', () => {
      beforeEach(() => {
        ctx.coreData.currentTestingType = null
        ctx.coreData.currentProject = '/cy-project'
        vi.spyOn(ctx.project, 'matchesSpecPattern').mockImplementation((specFile: string) => {
          if (specFile.includes('e2e')) {
            return Promise.resolve(true)
          }

          return Promise.resolve(false)
        })

        vi.spyOn(ctx.fs, 'existsSync').mockReturnValue(true)
        vi.spyOn(ctx.lifecycleManager, 'isTestingTypeConfigured').mockImplementation((testingType: TestingType) => {
          if (testingType === 'e2e') {
            return false
          }

          return true
        })
      })

      it('should fail with `TESTING_TYPE_NOT_CONFIGURED`', async () => {
        const result = await ctx.actions.project.runSpec({ specPath: '/Users/blah/Desktop/application/e2e/abc.cy.ts' })

        expect(result).toMatchObject({
          code: 'TESTING_TYPE_NOT_CONFIGURED',
          detailMessage: expect.any(String),
        })
      })
    })

    describe('spec can be executed', () => {
      beforeEach(() => {
        ctx.coreData.currentProject = '/cy-project'
        vi.spyOn(ctx.project, 'matchesSpecPattern').mockImplementation((specFile: string) => {
          if (specFile.includes('e2e')) {
            return Promise.resolve(true)
          }

          return Promise.resolve(false)
        })

        vi.spyOn(ctx.fs, 'existsSync').mockReturnValue(true)
        vi.spyOn(ctx.project, 'getCurrentSpecByAbsolute').mockReturnValue({ id: 'xyz' } as any)
        vi.spyOn(ctx.lifecycleManager, 'setInitialActiveBrowser')
        ctx.coreData.activeBrowser = { id: 'abc' } as any
        vi.spyOn(ctx.lifecycleManager, 'setCurrentTestingType').mockReturnValue(undefined)
        vi.spyOn(ctx.lifecycleManager, 'setAndLoadCurrentTestingType').mockReturnValue(undefined)
        vi.spyOn(ctx.actions.project, 'switchTestingTypesAndRelaunch')
        vi.spyOn(ctx.actions.browser, 'closeBrowser').mockReturnValue(undefined)
        ctx.coreData.app.browserStatus = 'open'
        vi.spyOn(ctx.emitter, 'subscribeTo').mockReturnValue({
          next: () => {},
          return: () => {},
        } as any)
      })

      describe('no current testing type', () => {
        beforeEach(() => {
          ctx.coreData.currentTestingType = null
          vi.spyOn(ctx.lifecycleManager, 'isTestingTypeConfigured').mockImplementation((testingType: TestingType) => {
            if (testingType === 'e2e') {
              return true
            }

            return false
          })
        })

        it('should succeed', async () => {
          const result = await ctx.actions.project.runSpec({ specPath: '/Users/blah/Desktop/application/e2e/abc.cy.ts' })

          expect(result).toMatchObject({
            testingType: 'e2e',
            browser: expect.any(Object),
            spec: expect.any(Object),
          })

          expect(ctx.lifecycleManager.setCurrentTestingType).toHaveBeenCalledWith('e2e')
          expect(ctx.actions.project.switchTestingTypesAndRelaunch).toHaveBeenCalledWith('e2e')
          expect(ctx._apis.projectApi.runSpec).toHaveBeenCalled()
        })
      })

      describe('testing type needs to change', () => {
        beforeEach(() => {
          ctx.coreData.currentTestingType = 'component'
          vi.spyOn(ctx.lifecycleManager, 'isTestingTypeConfigured').mockImplementation((testingType: TestingType) => {
            if (testingType === 'e2e') {
              return true
            }

            return false
          })
        })

        it('should succeed', async () => {
          const result = await ctx.actions.project.runSpec({ specPath: '/Users/blah/Desktop/application/e2e/abc.cy.ts' })

          expect(result).toMatchObject({
            testingType: 'e2e',
            browser: expect.any(Object),
            spec: expect.any(Object),
          })

          expect(ctx.lifecycleManager.setCurrentTestingType).toHaveBeenCalledWith('e2e')
          expect(ctx.actions.project.switchTestingTypesAndRelaunch).toHaveBeenCalledWith('e2e')
          expect(ctx._apis.projectApi.runSpec).toHaveBeenCalled()
        })

        // The testing type is set for a moment only to pick a browser for it, then set back.
        // An error that kept the project from loading is still there, so it must still be reported.
        it('keeps a recorded load error through the brief switch it makes to pick a browser', async () => {
          vi.spyOn(ctx.lifecycleManager, 'setCurrentTestingType').mockRestore()
          vi.spyOn(ctx.lifecycleManager, 'setInitialActiveBrowser').mockResolvedValue(undefined)
          vi.spyOn(ctx.actions.project, 'switchTestingTypesAndRelaunch').mockResolvedValue(undefined)
          const setTestingType = vi.fn()

          // @ts-expect-error - only the call that switches the testing type is needed
          ctx.lifecycleManager._configManager = { setTestingType }

          ctx.reportLoadError('Your configFile is invalid')

          const result = await ctx.actions.project.runSpec({ specPath: '/Users/blah/Desktop/application/e2e/abc.cy.ts' })

          // The spec ran, after the switch to its testing type and back
          expect(result).toMatchObject({ testingType: 'e2e' })
          expect(setTestingType.mock.calls).toEqual([['e2e'], ['component']])
          expect(ctx._apis.projectApi.clearSessionLoadError).not.toHaveBeenCalled()
        })
      })

      // Such as a `--headless` session whose requested browser could not be found or driven, which
      // chooses no other browser in its place
      describe('no browser to run in', () => {
        beforeEach(() => {
          ctx.coreData.activeBrowser = null
          vi.spyOn(ctx.lifecycleManager, 'setInitialActiveBrowser').mockResolvedValue(undefined)
          vi.spyOn(ctx.lifecycleManager, 'isTestingTypeConfigured').mockReturnValue(true)
        })

        it('says so instead of launching, when no browser is running yet', async () => {
          const launch = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)

          ctx._apis.projectApi.launchProject = launch
          ctx.coreData.currentTestingType = 'e2e'
          ctx.coreData.app.browserStatus = 'closed'

          const result = await ctx.actions.project.runSpec({ specPath: '/Users/blah/Desktop/application/e2e/abc.cy.ts' })

          expect(result).toEqual({
            code: 'GENERAL_ERROR',
            detailMessage: expect.stringContaining('Cypress has no browser to run the spec in'),
          })

          expect(launch).not.toHaveBeenCalled()
        })

        it('says so before switching testing types', async () => {
          ctx.coreData.currentTestingType = 'component'

          const result = await ctx.actions.project.runSpec({ specPath: '/Users/blah/Desktop/application/e2e/abc.cy.ts' })

          expect(result).toEqual({
            code: 'GENERAL_ERROR',
            detailMessage: expect.stringContaining('Cypress has no browser to run the spec in'),
          })

          expect(ctx.actions.project.switchTestingTypesAndRelaunch).not.toHaveBeenCalled()
        })
      })

      describe('testing type does not need to change', () => {
        beforeEach(() => {
          ctx.coreData.currentTestingType = 'e2e'
        })

        it('should succeed', async () => {
          const result = await ctx.actions.project.runSpec({ specPath: '/Users/blah/Desktop/application/e2e/abc.cy.ts' })

          expect(result).toMatchObject({
            testingType: 'e2e',
            browser: expect.any(Object),
            spec: expect.any(Object),
          })

          expect(ctx.lifecycleManager.setCurrentTestingType).not.toHaveBeenCalled()
          expect(ctx.actions.project.switchTestingTypesAndRelaunch).not.toHaveBeenCalled()

          expect(ctx._apis.projectApi.runSpec).toHaveBeenCalled()
        })
      })
    })
  })

  describe('addProject', () => {
    it('rejects with the cause for a directory that does not exist', async () => {
      const enoent = Object.assign(new Error(`ENOENT: no such file or directory, stat '/projects/missing'`), { code: 'ENOENT' })

      vi.spyOn(ctx.fs, 'stat').mockRejectedValue(enoent)

      await expect(actions.addProject({ path: '/projects/missing' })).rejects.toMatchObject({
        message: 'Cannot add /projects/missing to projects as it does not exist in the file system',
        cause: enoent,
      })

      expect(ctx._apis.projectApi.insertProjectToCache).not.toHaveBeenCalled()
    })
  })

  describe('without a current project', () => {
    beforeEach(() => {
      ctx.coreData.currentProject = null
    })

    it('does not create a config file', async () => {
      await expect(actions.createConfigFile('e2e')).rejects.toThrow('Cannot create config file without currentProject.')
    })

    it('does not save preferences', () => {
      expect(() => actions.setProjectPreferencesInGlobalCache({ testingType: 'e2e' })).toThrow('Cannot save preferences without currentProject.')
    })
  })

  describe('setProjectIdInConfigFile', () => {
    let projectRoot: string

    beforeEach(async () => {
      projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'set-project-id-'))
    })

    afterEach(async () => {
      await fs.rm(projectRoot, { recursive: true })
    })

    const useConfigFile = async (name: string, contents: string) => {
      const configFilePath = path.join(projectRoot, name)

      await fs.writeFile(configFilePath, contents)
      vi.spyOn(ctx.lifecycleManager, 'configFilePath', 'get').mockReturnValue(configFilePath)

      return configFilePath
    }

    it('writes the project id', async () => {
      const configFilePath = await useConfigFile('cypress.config.js', 'module.exports = { e2e: {} }')

      await actions.setProjectIdInConfigFile('z9dxah')

      expect(await fs.readFile(configFilePath, 'utf8')).toMatch(/projectId: ["']z9dxah["']/)
    })

    it('rejects with an Error when the config file cannot be updated', async () => {
      await useConfigFile('cypress.config.js', `module.exports = { projectId: getProjectId() }`)

      await expect(actions.setProjectIdInConfigFile('z9dxah')).rejects.toStrictEqual(new Error('COULD_NOT_UPDATE_CONFIG_FILE'))
    })
  })

  describe('launchProject', () => {
    beforeEach(() => {
      ctx.coreData.currentProject = '/cy-project'
      ctx.coreData.currentTestingType = 'e2e'
      ctx.coreData.activeBrowser = { id: 'abc' } as any
    })

    it('counts the launch before it settles so a concurrent auto-launch check does not launch again', async () => {
      let resolveLaunch!: () => void
      const launchProject = vi.fn().mockReturnValue(new Promise<void>((resolve) => {
        resolveLaunch = resolve
      }))

      Object.assign(ctx._apis.projectApi, { launchProject })

      expect(actions.launchCount).toBe(0)

      const launching = actions.launchProject('e2e')

      expect(launchProject).toHaveBeenCalledTimes(1)
      expect(actions.launchCount).toBe(1)

      resolveLaunch()
      await launching

      expect(actions.launchCount).toBe(1)
    })

    it('does not count a launch that rejects', async () => {
      const launchProject = vi.fn().mockRejectedValue(new Error('browser failed to launch'))

      Object.assign(ctx._apis.projectApi, { launchProject })

      await expect(actions.launchProject('e2e')).rejects.toThrow('browser failed to launch')

      expect(actions.launchCount).toBe(0)
    })
  })

  describe('debugCloudRun', () => {
    beforeEach(() => {
      vi.spyOn(ctx.relevantRuns, 'moveToRun')
    })

    it('should call moveToRun and routeToDebug', async () => {
      await ctx.actions.project.debugCloudRun(123)

      expect(ctx.relevantRuns.moveToRun).toHaveBeenCalledWith(123, [])
      expect(ctx._apis.projectApi.routeToDebug).toHaveBeenCalled()
    })
  })

  describe('clearCurrentProject', () => {
    // `after:run` is dispatched from the project server's close and has to be answered by
    // the plugins process the config manager owns, so the project must close first
    it('closes the active project before tearing down the lifecycle', async () => {
      const calls: string[] = []

      // closeActiveProject yields before resolving, so running the two concurrently would
      // interleave the markers rather than just reordering them
      ;(ctx._apis.projectApi.closeActiveProject as Mock).mockImplementation(async () => {
        calls.push('closeActiveProject:start')
        await new Promise((resolve) => setImmediate(resolve))
        calls.push('closeActiveProject:end')
      })

      vi.spyOn(ctx.lifecycleManager, 'clearCurrentProject').mockImplementation(async () => {
        calls.push('clearCurrentProject:start')
      })

      await actions.clearCurrentProject()

      expect(calls).toEqual([
        'closeActiveProject:start',
        'closeActiveProject:end',
        'clearCurrentProject:start',
      ])
    })
  })

  describe('openDirectoryInIDE', () => {
    beforeEach(() => {
      vi.mocked(execa).mockReset().mockReturnValue(Promise.resolve() as any)
      ctx._apis.electronApi.showItemInFolder = vi.fn()
      ctx.coreData.localSettings.availableEditors = [
        { id: 'computer', name: 'Finder', binary: 'computer' },
        { id: 'code', name: 'Visual Studio Code', binary: 'code' },
      ]
    })

    it('shows the directory in the file manager without running a binary for "computer"', async () => {
      ctx.coreData.localSettings.preferences.preferredEditorBinary = 'computer'

      await actions.openDirectoryInIDE('/project')

      expect(ctx._apis.electronApi.showItemInFolder).toHaveBeenCalledWith('/project')
      expect(execa).not.toHaveBeenCalled()
    })

    it('runs the preferred editor with the directory', async () => {
      ctx.coreData.localSettings.preferences.preferredEditorBinary = 'code'

      await actions.openDirectoryInIDE('/project')

      expect(execa).toHaveBeenCalledWith('code', ['/project'])
      expect(ctx._apis.electronApi.showItemInFolder).not.toHaveBeenCalled()
    })

    it('does not let a failed editor launch reject', async () => {
      ctx.coreData.localSettings.preferences.preferredEditorBinary = 'code'
      vi.mocked(execa).mockReturnValueOnce(Promise.reject(new Error('spawn code ENOENT')) as any)

      await expect(actions.openDirectoryInIDE('/project')).resolves.toBeUndefined()
    })

    it('does not run an editor Cypress did not detect', async () => {
      ctx.coreData.localSettings.preferences.preferredEditorBinary = '/bin/sh'

      await actions.openDirectoryInIDE('/project')

      expect(execa).not.toHaveBeenCalled()
      expect(ctx._apis.electronApi.showItemInFolder).not.toHaveBeenCalled()
    })
  })
})
