import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { DataContext } from '../../../src'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import { createTestDataContext } from '../helper'
import { getError } from '@packages/errors'
import type { FoundBrowser, FullConfig } from '@packages/types'

const browsers = [
  { name: 'electron', family: 'chromium', channel: 'stable', displayName: 'Electron', path: '', version: '' },
  { name: 'chrome', family: 'chromium', channel: 'stable', displayName: 'Chrome', path: '', version: '' },
  { name: 'chrome', family: 'chromium', channel: 'beta', displayName: 'Chrome Beta', path: '', version: '' },
  { name: 'firefox', family: 'firefox', channel: 'stable', displayName: 'Firefox', path: '', version: '' },
]

let ctx: DataContext

function createDataContext (modeOptions?: Parameters<typeof createTestDataContext>[1], mode: Parameters<typeof createTestDataContext>[0] = 'open') {
  const context = createTestDataContext(mode, modeOptions)

  vi.spyOn(context._apis.browserApi, 'getBrowsers').mockResolvedValue(browsers)
  context._apis.projectApi.insertProjectPreferencesToCache = vi.fn()
  vi.spyOn(context.actions.project, 'launchProject').mockResolvedValue(undefined)
  vi.spyOn(context.project, 'getProjectPreferences').mockResolvedValue(null)

  // @ts-expect-error - `_projectRoot` is private
  context.lifecycleManager._projectRoot = 'foo'

  return context
}

const fullConfig: FullConfig = {
  resolved: {},
  browsers: [],
}

describe('ProjectLifecycleManager', () => {
  beforeEach(() => {
    ctx = createDataContext()
    vi.spyOn(ctx.lifecycleManager, 'getFullInitialConfig').mockResolvedValue(fullConfig)
  })

  afterEach(() => {
    // reset the working directory to the root of @packages/data-context
    process.chdir(path.join(__dirname, '../../../'))
  })

  describe('#onLoadError', () => {
    const loadErrorCtx = () => {
      const context = createDataContext({ project: 'foo' })
      const setSessionLoadError = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)

      context._apis.projectApi.setSessionLoadError = setSessionLoadError as any
      context.coreData.currentProject = '/projects/foo'
      vi.spyOn(context, 'onError').mockImplementation(() => {})

      return { context, setSessionLoadError }
    }

    it('records an error that stops the project for cypress tap status', () => {
      const { context, setSessionLoadError } = loadErrorCtx()

      context.lifecycleManager.onLoadError(new Error('boom') as any)

      expect(setSessionLoadError).toHaveBeenCalledTimes(1)
    })

    it('does not record an error that leaves the project running', () => {
      const { context, setSessionLoadError } = loadErrorCtx()

      context.lifecycleManager.onLoadError(new Error('both config files') as any, { stopsProject: false })

      expect(context.onError).toHaveBeenCalledTimes(1)
      expect(setSessionLoadError).not.toHaveBeenCalled()
    })
  })

  describe('#initializeProjectSetup', () => {
    const originalEnv = process.env
    let consoleError: ReturnType<typeof vi.spyOn>
    let consoleLog: ReturnType<typeof vi.spyOn>

    const scaffolded = (...statuses: Array<'valid' | 'changes' | 'skipped' | 'error'>) => {
      return statuses.map((status, index) => ({ status, description: '', file: { absolute: `/projects/foo/file-${index}.js`, contents: '' } }))
    }

    const setupCtx = (files: ReturnType<typeof scaffolded>, modeOptions: Parameters<typeof createDataContext>[0] = { project: 'foo', testingType: 'e2e' }, mode: Parameters<typeof createDataContext>[1] = 'open') => {
      const setup = createDataContext(modeOptions, mode)

      vi.spyOn(setup.lifecycleManager, 'isTestingTypeConfigured').mockReturnValue(false)
      vi.spyOn(setup.actions.wizard, 'completeSetup').mockResolvedValue(undefined)
      vi.spyOn(setup.actions.wizard, 'detectFrameworks').mockResolvedValue(undefined)
      vi.spyOn(setup.actions.wizard, 'initialize').mockResolvedValue(undefined)
      vi.spyOn(setup.actions.wizard, 'scaffoldTestingType').mockImplementation(async () => {
        setup.coreData.scaffoldedFiles = files
      })

      return setup
    }

    beforeEach(() => {
      process.env = { PATH: originalEnv.PATH }
      consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})
    })

    afterEach(() => {
      process.env = originalEnv
      consoleError.mockRestore()
      consoleLog.mockRestore()
    })

    it('completes the setup after the e2e scaffold when an agent opens a project', async () => {
      process.env.CLAUDECODE = '1'

      const setup = setupCtx(scaffolded('valid', 'valid', 'skipped'))

      await setup.lifecycleManager.initializeProjectSetup('e2e')

      expect(setup.actions.wizard.scaffoldTestingType).toHaveBeenCalledTimes(1)
      expect(setup.actions.wizard.completeSetup).toHaveBeenCalledTimes(1)

      const scaffoldOrder = (setup.actions.wizard.scaffoldTestingType as Mock).mock.invocationCallOrder[0]
      const completeOrder = (setup.actions.wizard.completeSetup as Mock).mock.invocationCallOrder[0]

      expect(scaffoldOrder).toBeLessThan(completeOrder)
    })

    it('tells the agent which files it created', async () => {
      process.env.CLAUDECODE = '1'

      await setupCtx(scaffolded('valid', 'skipped', 'valid')).lifecycleManager.initializeProjectSetup('e2e')

      const printed = consoleLog.mock.calls.map((args) => args.join(' ')).join('\n')

      expect(printed).toContain(path.relative('foo', '/projects/foo/file-0.js'))
      expect(printed).toContain(path.relative('foo', '/projects/foo/file-2.js'))
      expect(printed).not.toContain('file-1.js')
      expect(consoleError).not.toHaveBeenCalled()
    })

    it('completes the setup when CYPRESS_AGENT_MODE forces agent mode on', async () => {
      process.env.CYPRESS_AGENT_MODE = '1'

      const setup = setupCtx(scaffolded('valid'))

      await setup.lifecycleManager.initializeProjectSetup('e2e')

      expect(setup.actions.wizard.completeSetup).toHaveBeenCalledTimes(1)
    })

    it('leaves the Continue step to a person when no agent is detected', async () => {
      const setup = setupCtx(scaffolded('valid'))

      await setup.lifecycleManager.initializeProjectSetup('e2e')

      expect(setup.actions.wizard.scaffoldTestingType).toHaveBeenCalledTimes(1)
      expect(setup.actions.wizard.completeSetup).not.toHaveBeenCalled()
    })

    describe('with --headless', () => {
      const headlessCtx = (files: ReturnType<typeof scaffolded>, testingType: 'e2e' | 'component' = 'e2e') => {
        const setup = setupCtx(files, { project: 'foo', testingType, headless: true })

        setup.coreData.currentProject = '/projects/foo'
        setup._apis.projectApi.setSessionLoadError = vi.fn<() => Promise<void>>().mockResolvedValue(undefined) as any

        return setup
      }

      it('completes the e2e setup without an agent, since the window that has the Continue button is hidden', async () => {
        const setup = headlessCtx(scaffolded('valid'))

        await setup.lifecycleManager.initializeProjectSetup('e2e')

        expect(setup.actions.wizard.completeSetup).toHaveBeenCalledTimes(1)
        expect(setup._apis.projectApi.setSessionLoadError).not.toHaveBeenCalled()
      })

      it('reports a scaffolded file that needs changes made by a person, and keeps the window hidden', async () => {
        const setup = headlessCtx(scaffolded('valid', 'changes'))

        await setup.lifecycleManager.initializeProjectSetup('e2e')

        expect(setup.actions.wizard.completeSetup).not.toHaveBeenCalled()
        expect(setup._apis.projectApi.setSessionLoadError).toHaveBeenCalledWith(expect.objectContaining({
          loadError: expect.stringContaining('need changes made by hand'),
        }))

        expect(setup.isHeadless).toBe(true)
      })

      it('reports that component testing needs setting up, and keeps the window hidden', async () => {
        const setup = headlessCtx([], 'component')

        await setup.lifecycleManager.initializeProjectSetup('component')

        const printed = consoleError.mock.calls.map((args) => args.join(' ')).join('\n')

        expect(printed).toContain('could not start component testing')
        expect(setup._apis.projectApi.setSessionLoadError).toHaveBeenCalledWith(expect.objectContaining({
          loadError: expect.stringContaining('could not start component testing'),
        }))

        expect(setup.isHeadless).toBe(true)
      })
    })

    it('leaves the component wizard to a person without --headless', async () => {
      process.env.CLAUDECODE = '1'

      const setup = setupCtx([], { project: 'foo', testingType: 'component' })

      await setup.lifecycleManager.initializeProjectSetup('component')

      expect(setup.actions.wizard.initialize).toHaveBeenCalledTimes(1)
      expect(consoleError).not.toHaveBeenCalled()
    })

    it('leaves the Continue step to a person when CYPRESS_AGENT_MODE forces agent mode off', async () => {
      process.env.CLAUDECODE = '1'
      process.env.CYPRESS_AGENT_MODE = '0'

      const setup = setupCtx(scaffolded('valid'))

      await setup.lifecycleManager.initializeProjectSetup('e2e')

      expect(setup.actions.wizard.completeSetup).not.toHaveBeenCalled()
    })

    it('does not continue without --project', async () => {
      process.env.CLAUDECODE = '1'

      const setup = setupCtx(scaffolded('valid'), { testingType: 'e2e' })

      await setup.lifecycleManager.initializeProjectSetup('e2e')

      expect(setup.actions.wizard.completeSetup).not.toHaveBeenCalled()
    })

    it('does not continue when a scaffolded file needs changes merged by a person, and says which', async () => {
      process.env.CLAUDECODE = '1'

      const setup = setupCtx(scaffolded('valid', 'changes'))

      await setup.lifecycleManager.initializeProjectSetup('e2e')

      expect(setup.actions.wizard.completeSetup).not.toHaveBeenCalled()

      const printed = consoleError.mock.calls.map((args) => args.join(' ')).join('\n')

      expect(printed).toContain('could not finish setting up e2e testing')
      expect(printed).toContain(path.relative('foo', '/projects/foo/file-1.js'))
      expect(printed).not.toContain('file-0.js')
    })

    it('reports a config that fails to load after the scaffold instead of rejecting', async () => {
      process.env.CLAUDECODE = '1'

      const setup = setupCtx(scaffolded('valid'))
      const failure = new Error('Cannot find module cypress')

      vi.spyOn(setup.actions.wizard, 'completeSetup').mockRejectedValue(failure)

      const onLoadError = vi.spyOn(setup.lifecycleManager, 'onLoadError').mockImplementation(() => {})

      await expect(setup.lifecycleManager.initializeProjectSetup('e2e')).resolves.toBeUndefined()

      expect(onLoadError).toHaveBeenCalledWith(failure)
    })

    it('records the reason for cypress tap status when a file needs changes made by a person', async () => {
      process.env.CLAUDECODE = '1'

      const setup = setupCtx(scaffolded('valid', 'changes'))
      const setSessionLoadError = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)

      setup._apis.projectApi.setSessionLoadError = setSessionLoadError as any
      setup.coreData.currentProject = '/projects/foo'

      await setup.lifecycleManager.initializeProjectSetup('e2e')

      expect(setSessionLoadError).toHaveBeenCalledWith(expect.objectContaining({
        loadError: expect.stringContaining('need changes made by hand'),
      }))
    })

    it('says nothing about created files when every file was skipped', async () => {
      process.env.CLAUDECODE = '1'

      const setup = setupCtx(scaffolded('skipped', 'skipped'))

      await setup.lifecycleManager.initializeProjectSetup('e2e')

      expect(setup.actions.wizard.completeSetup).toHaveBeenCalledTimes(1)
      expect(consoleError).not.toHaveBeenCalled()
    })

    it('does not continue when a scaffolded file errored', async () => {
      process.env.CLAUDECODE = '1'

      const setup = setupCtx(scaffolded('error'))

      await setup.lifecycleManager.initializeProjectSetup('e2e')

      expect(setup.actions.wizard.completeSetup).not.toHaveBeenCalled()
    })

    it('does not continue for component testing, which needs a framework and bundler chosen', async () => {
      process.env.CLAUDECODE = '1'

      const setup = setupCtx(scaffolded('valid'), { project: 'foo', testingType: 'component' })

      await setup.lifecycleManager.initializeProjectSetup('component')

      expect(setup.actions.wizard.scaffoldTestingType).not.toHaveBeenCalled()
      expect(setup.actions.wizard.completeSetup).not.toHaveBeenCalled()
    })

    it('does nothing when the testing type is already configured', async () => {
      process.env.CLAUDECODE = '1'

      const setup = setupCtx(scaffolded('valid'))

      vi.spyOn(setup.lifecycleManager, 'isTestingTypeConfigured').mockReturnValue(true)

      await setup.lifecycleManager.initializeProjectSetup('e2e')

      expect(setup.actions.wizard.scaffoldTestingType).not.toHaveBeenCalled()
      expect(setup.actions.wizard.completeSetup).not.toHaveBeenCalled()
    })
  })

  describe('#setInitialActiveBrowser', () => {
    it('falls back to browsers[0] if preferences and cliBrowser do not exist', async () => {
      ctx.coreData.activeBrowser = null
      ctx.coreData.cliBrowser = null

      await ctx.lifecycleManager.setInitialActiveBrowser()

      expect(ctx.coreData.activeBrowser).toEqual(expect.objectContaining({ name: 'electron' }))
      expect(ctx.actions.project.launchProject).not.toHaveBeenCalled()
    })

    it('uses cli --browser option if one is set', async () => {
      vi.spyOn(ctx._apis.browserApi, 'ensureAndGetByNameOrPath').mockImplementation((name) => {
        if (name === 'electron') {
          return Promise.resolve(browsers[0])
        }

        throw new Error('Browser not found')
      })

      ctx.coreData.activeBrowser = null
      ctx.coreData.cliBrowser = 'electron'

      await ctx.lifecycleManager.setInitialActiveBrowser()

      expect(ctx.coreData.cliBrowser).toEqual('electron')
      expect(ctx.coreData.activeBrowser).toEqual(expect.objectContaining({ name: 'electron' }))
      expect(ctx.actions.project.launchProject).not.toHaveBeenCalled()
    })

    it('uses cli --browser option and launches project if `--project --testingType` were used', async () => {
      ctx = createDataContext({
        project: 'foo',
        testingType: 'e2e',
      })

      vi.spyOn(ctx._apis.browserApi, 'ensureAndGetByNameOrPath').mockImplementation((name) => {
        if (name === 'electron') {
          return Promise.resolve(browsers[0])
        }

        throw new Error('Browser not found')
      })

      ctx.coreData.activeBrowser = null
      ctx.coreData.cliBrowser = 'electron'

      await ctx.lifecycleManager.setInitialActiveBrowser()

      expect(ctx.coreData.cliBrowser).toEqual('electron')
      expect(ctx.coreData.activeBrowser).toEqual(expect.objectContaining({ name: 'electron' }))
      expect(ctx.actions.project.launchProject).toHaveBeenCalledTimes(1)
    })

    it('warns with the CypressError it gets when the cli --browser is not found', async () => {
      const browserNotFound = getError('BROWSER_NOT_FOUND_BY_NAME', 'firefox', ['chrome', 'electron'])
      const onWarning = vi.spyOn(ctx, 'onWarning')

      vi.spyOn(ctx._apis.browserApi, 'ensureAndGetByNameOrPath').mockRejectedValue(browserNotFound)
      ctx.coreData.cliBrowser = 'firefox'

      await ctx.lifecycleManager.setInitialActiveBrowser()

      expect(onWarning).toHaveBeenCalledWith(browserNotFound)
    })

    it('warns with an unexpected internal error when looking up the cli --browser fails otherwise', async () => {
      const onWarning = vi.spyOn(ctx, 'onWarning')

      vi.spyOn(ctx._apis.browserApi, 'ensureAndGetByNameOrPath').mockRejectedValue(new Error('EACCES: permission denied, open \'/usr/bin/firefox\''))
      ctx.coreData.cliBrowser = 'firefox'

      await ctx.lifecycleManager.setInitialActiveBrowser()

      expect(onWarning).toHaveBeenCalledWith(expect.objectContaining({ type: 'UNEXPECTED_INTERNAL_ERROR' }))
    })

    it('warns with an unexpected internal error when looking up the cli --browser rejects with a value that is not an error', async () => {
      const onWarning = vi.spyOn(ctx, 'onWarning')

      vi.spyOn(ctx._apis.browserApi, 'ensureAndGetByNameOrPath').mockRejectedValue('Browser not found')
      ctx.coreData.cliBrowser = 'firefox'

      await ctx.lifecycleManager.setInitialActiveBrowser()

      expect(onWarning).toHaveBeenCalledWith(expect.objectContaining({ type: 'UNEXPECTED_INTERNAL_ERROR', details: expect.stringContaining('Browser not found') }))
    })

    describe('when the welcome screen has not been dismissed', () => {
      const originalEnv = process.env

      const agentCtx = (modeOptions: Parameters<typeof createDataContext>[0] = { project: 'foo', testingType: 'e2e', browser: 'electron', isBrowserGivenByCli: true }) => {
        const agent = createDataContext(modeOptions)

        vi.spyOn(agent.lifecycleManager, 'getFullInitialConfig').mockResolvedValue(fullConfig)
        vi.spyOn(agent._apis.localSettingsApi, 'getPreferences').mockResolvedValue({})
        vi.spyOn(agent._apis.browserApi, 'ensureAndGetByNameOrPath').mockResolvedValue(browsers[0])
        agent.coreData.activeBrowser = null
        agent.coreData.cliBrowser = 'electron'

        return agent
      }

      beforeEach(() => {
        process.env = { PATH: originalEnv.PATH }
      })

      afterEach(() => {
        process.env = originalEnv
      })

      it('launches the project for an agent that gave --project, --testingType and --browser', async () => {
        process.env.CLAUDECODE = '1'

        const agent = agentCtx()

        await agent.lifecycleManager.setInitialActiveBrowser()

        expect(agent.actions.project.launchProject).toHaveBeenCalledTimes(1)
      })

      it('launches the project when CYPRESS_AGENT_MODE forces agent mode on', async () => {
        process.env.CYPRESS_AGENT_MODE = '1'

        const agent = agentCtx()

        await agent.lifecycleManager.setInitialActiveBrowser()

        expect(agent.actions.project.launchProject).toHaveBeenCalledTimes(1)
      })

      it('does not launch when the browser it was given cannot be found', async () => {
        process.env.CLAUDECODE = '1'

        const agent = agentCtx()

        vi.spyOn(agent._apis.browserApi, 'ensureAndGetByNameOrPath').mockRejectedValue(new Error('Browser not found'))
        vi.spyOn(agent.project, 'getProjectPreferences').mockResolvedValue(null)

        await agent.lifecycleManager.setInitialActiveBrowser()

        expect(agent.actions.project.launchProject).not.toHaveBeenCalled()
      })

      it('waits for the person to dismiss it when no agent is detected', async () => {
        const person = agentCtx()

        await person.lifecycleManager.setInitialActiveBrowser()

        expect(person.actions.project.launchProject).not.toHaveBeenCalled()
      })

      it('waits for the person to dismiss it when CYPRESS_AGENT_MODE forces agent mode off', async () => {
        process.env.CLAUDECODE = '1'
        process.env.CYPRESS_AGENT_MODE = '0'

        const person = agentCtx()

        await person.lifecycleManager.setInitialActiveBrowser()

        expect(person.actions.project.launchProject).not.toHaveBeenCalled()
      })

      it('applies when the browser comes from defaultBrowser in the config, which stands in for --browser', async () => {
        process.env.CLAUDECODE = '1'

        const agent = agentCtx({ project: 'foo', testingType: 'e2e', isBrowserGivenByCli: false })

        agent.coreData.cliBrowser = null

        vi.spyOn(agent.lifecycleManager, 'loadedFullConfig', 'get').mockReturnValue({ defaultBrowser: 'electron' } as unknown as FullConfig)

        await agent.lifecycleManager.setInitialActiveBrowser()

        expect(agent.actions.project.launchProject).toHaveBeenCalledTimes(1)
      })

      it('applies to a defaultBrowser in the config file before setupNodeEvents finishes', () => {
        process.env.CLAUDECODE = '1'

        const agent = agentCtx({ project: 'foo', testingType: 'e2e', isBrowserGivenByCli: false })

        vi.spyOn(agent.lifecycleManager, 'loadedConfigFile', 'get').mockReturnValue({ defaultBrowser: 'electron' })

        expect(agent.lifecycleManager.loadedFullConfig).toBeNull()
        expect(agent.lifecycleManager.isWelcomeBypassed).toBe(true)
      })

      it('applies to a defaultBrowser in the config file\'s testing type before setupNodeEvents finishes', () => {
        process.env.CLAUDECODE = '1'

        const agent = agentCtx({ project: 'foo', testingType: 'e2e', isBrowserGivenByCli: false })

        vi.spyOn(agent.lifecycleManager, 'loadedConfigFile', 'get').mockReturnValue({ e2e: { defaultBrowser: 'electron' } })

        expect(agent.lifecycleManager.isWelcomeBypassed).toBe(true)
      })

      it('follows the full config once it exists, even when setupNodeEvents removed the defaultBrowser', () => {
        process.env.CLAUDECODE = '1'

        const agent = agentCtx({ project: 'foo', testingType: 'e2e', isBrowserGivenByCli: false })

        vi.spyOn(agent.lifecycleManager, 'loadedConfigFile', 'get').mockReturnValue({ defaultBrowser: 'electron' })
        vi.spyOn(agent.lifecycleManager, 'loadedFullConfig', 'get').mockReturnValue({ defaultBrowser: null } as unknown as FullConfig)

        expect(agent.lifecycleManager.isWelcomeBypassed).toBe(false)
      })

      it('is not bypassed without --testingType', () => {
        process.env.CLAUDECODE = '1'

        expect(agentCtx({ project: 'foo' }).lifecycleManager.isWelcomeBypassed).toBe(false)
      })

      it('is not bypassed without --browser or a defaultBrowser', () => {
        process.env.CLAUDECODE = '1'

        const agent = agentCtx({ project: 'foo', testingType: 'e2e' })

        expect(agent.lifecycleManager.isWelcomeBypassed).toBe(false)
      })

      it('is not bypassed by a browser that a config reload copied into cliBrowser', async () => {
        process.env.CLAUDECODE = '1'

        const agent = agentCtx({ project: 'foo', testingType: 'e2e' })

        agent.coreData.cliBrowser = null

        // the first load has no browser to launch, so one is chosen without launching it
        await agent.lifecycleManager.setInitialActiveBrowser()

        expect(agent.coreData.activeBrowser).not.toBeNull()

        // a reload then copies the active browser into cliBrowser
        await agent.lifecycleManager.setInitialActiveBrowser()

        expect(agent.coreData.cliBrowser).not.toBeNull()
        expect(agent.lifecycleManager.isWelcomeBypassed).toBe(false)
        expect(agent.actions.project.launchProject).not.toHaveBeenCalled()
      })

      it('is not bypassed in run mode', () => {
        process.env.CLAUDECODE = '1'

        const runCtx = createDataContext({ project: 'foo', testingType: 'e2e' }, 'run')

        runCtx.coreData.cliBrowser = 'electron'

        expect(runCtx.lifecycleManager.isWelcomeBypassed).toBe(false)
      })

      describe('--headless', () => {
        it('launches the project without an agent, since no one can dismiss the welcome screen', async () => {
          const headless = agentCtx({ project: 'foo', testingType: 'e2e', browser: 'electron', isBrowserGivenByCli: true, headless: true })

          await headless.lifecycleManager.setInitialActiveBrowser()

          expect(headless.lifecycleManager.isWelcomeBypassed).toBe(true)
          expect(headless.actions.project.launchProject).toHaveBeenCalledTimes(1)
        })

        it('is not bypassed without a testing type', () => {
          expect(agentCtx({ project: 'foo', isBrowserGivenByCli: true, headless: true }).lifecycleManager.isWelcomeBypassed).toBe(false)
        })

        it('is not bypassed in run mode', () => {
          const runCtx = createDataContext({ project: 'foo', testingType: 'e2e', isBrowserGivenByCli: true, headless: true }, 'run')

          expect(runCtx.lifecycleManager.isWelcomeBypassed).toBe(false)
        })

        it('reports the browser it was given when it cannot be found, and keeps the window hidden', async () => {
          const headless = agentCtx({ project: 'foo', testingType: 'e2e', browser: 'nope', isBrowserGivenByCli: true, headless: true })

          vi.spyOn(headless._apis.browserApi, 'ensureAndGetByNameOrPath').mockRejectedValue(new Error('Browser not found'))
          headless.coreData.currentProject = '/projects/foo'

          await headless.lifecycleManager.setInitialActiveBrowser()

          expect(headless.isHeadless).toBe(true)
          expect(headless._apis.projectApi.setSessionLoadError).toHaveBeenCalledWith(expect.objectContaining({
            loadError: expect.stringContaining('Browser not found'),
          }))

          expect(headless.actions.project.launchProject).not.toHaveBeenCalled()
        })

        // A config reload chooses the browser again: falling back to another the first time would
        // have the reload launch it in place of the one asked for, and withdraw the error
        it('falls back to no other browser, so a reload asks for the same one again and keeps the error', async () => {
          const headless = agentCtx({ project: 'foo', testingType: 'e2e', browser: 'chrome', isBrowserGivenByCli: true, headless: true })
          const ensure = vi.spyOn(headless._apis.browserApi, 'ensureAndGetByNameOrPath').mockRejectedValue(new Error('Browser not found'))

          headless.coreData.currentProject = '/projects/foo'
          headless.coreData.cliBrowser = 'chrome'

          await headless.lifecycleManager.setInitialActiveBrowser()
          await headless.lifecycleManager.setInitialActiveBrowser()

          expect(headless.coreData.activeBrowser).toBeNull()
          expect(ensure.mock.calls.map(([nameOrPath]) => nameOrPath)).toEqual(['chrome', 'chrome'])
          expect(headless._apis.projectApi.setSessionLoadError).toHaveBeenCalledTimes(2)
          expect(headless._apis.projectApi.clearSessionLoadError).not.toHaveBeenCalled()
          expect(headless.actions.project.launchProject).not.toHaveBeenCalled()
        })

        it('withdraws a browser error once the browser it was given is found', async () => {
          const headless = agentCtx({ project: 'foo', testingType: 'e2e', browser: 'electron', isBrowserGivenByCli: true, headless: true })

          headless.coreData.currentProject = '/projects/foo'
          headless.reportLoadError('Browser not found', 'browser')

          await headless.lifecycleManager.setInitialActiveBrowser()

          expect(headless._apis.projectApi.clearSessionLoadError).toHaveBeenCalledTimes(1)
        })

        it('launches nothing, and reports why, for a browser cypress tap cannot drive', async () => {
          const headless = agentCtx({ project: 'foo', testingType: 'e2e', browser: 'firefox', isBrowserGivenByCli: true, headless: true })

          vi.spyOn(headless._apis.browserApi, 'ensureAndGetByNameOrPath').mockResolvedValue(browsers[3])
          headless.coreData.currentProject = '/projects/foo'

          await headless.lifecycleManager.setInitialActiveBrowser()
          // A config reload, which must not settle on some other browser
          await headless.lifecycleManager.setInitialActiveBrowser()

          expect(headless.coreData.activeBrowser).toBeNull()
          expect(headless.actions.project.launchProject).not.toHaveBeenCalled()
          expect(headless._apis.projectApi.clearSessionLoadError).not.toHaveBeenCalled()
          expect(headless._apis.projectApi.setSessionLoadError).toHaveBeenCalledWith(expect.objectContaining({
            loadError: expect.stringContaining('`cypress tap` can only drive Chromium-based browsers'),
          }))
        })

        it('launches the defaultBrowser from the config when --browser is not given', async () => {
          const headless = agentCtx({ project: 'foo', testingType: 'e2e', headless: true })

          vi.spyOn(headless.lifecycleManager, 'loadedFullConfig', 'get').mockReturnValue({ defaultBrowser: 'electron' } as unknown as FullConfig)
          headless.coreData.cliBrowser = null
          headless.coreData.currentProject = '/projects/foo'

          await headless.lifecycleManager.setInitialActiveBrowser()

          expect(headless.coreData.cliBrowser).toBe('electron')
          expect(headless.coreData.activeBrowser).not.toBeNull()
          expect(headless.actions.project.launchProject).toHaveBeenCalledTimes(1)
          expect(headless._apis.projectApi.setSessionLoadError).not.toHaveBeenCalled()
        })

        it('reports the missing browser, and falls back to no other, when neither --browser nor defaultBrowser is given', async () => {
          const headless = agentCtx({ project: 'foo', testingType: 'e2e', headless: true })

          headless.coreData.cliBrowser = null
          headless.coreData.currentProject = '/projects/foo'

          await headless.lifecycleManager.setInitialActiveBrowser()

          expect(headless.coreData.activeBrowser).toBeNull()
          expect(headless.actions.project.launchProject).not.toHaveBeenCalled()
          expect(headless._apis.projectApi.setSessionLoadError).toHaveBeenCalledWith(expect.objectContaining({
            loadError: expect.stringContaining('no browser was given'),
          }))
        })

        it('launches a browser cypress tap cannot drive when not --headless', async () => {
          process.env.CLAUDECODE = '1'

          const agent = agentCtx({ project: 'foo', testingType: 'e2e', browser: 'firefox', isBrowserGivenByCli: true })

          vi.spyOn(agent._apis.browserApi, 'ensureAndGetByNameOrPath').mockResolvedValue(browsers[3])

          await agent.lifecycleManager.setInitialActiveBrowser()

          expect(agent.coreData.activeBrowser).toEqual(browsers[3])
        })

        it('does not report a missing browser for cypress tap status without --headless', async () => {
          process.env.CLAUDECODE = '1'

          const agent = agentCtx()

          vi.spyOn(agent._apis.browserApi, 'ensureAndGetByNameOrPath').mockRejectedValue(new Error('Browser not found'))
          agent.coreData.currentProject = '/projects/foo'

          await agent.lifecycleManager.setInitialActiveBrowser()

          expect(agent._apis.projectApi.setSessionLoadError).not.toHaveBeenCalled()
        })
      })
    })

    it('uses lastBrowser if available', async () => {
      vi.spyOn(ctx.project, 'getProjectPreferences').mockResolvedValue({ lastBrowser: { name: 'chrome', channel: 'beta' } })
      ctx.coreData.activeBrowser = null
      ctx.coreData.cliBrowser = null

      await ctx.lifecycleManager.setInitialActiveBrowser()

      expect(ctx.coreData.activeBrowser).toEqual(expect.objectContaining({ name: 'chrome', displayName: 'Chrome Beta' }))
      expect(ctx.actions.project.launchProject).not.toHaveBeenCalled()
    })

    it('falls back to browsers[0] if lastBrowser does not exist', async () => {
      vi.spyOn(ctx.project, 'getProjectPreferences').mockResolvedValue({ lastBrowser: { name: 'chrome', channel: 'dev' } })
      ctx.coreData.activeBrowser = null
      ctx.coreData.cliBrowser = null

      await ctx.lifecycleManager.setInitialActiveBrowser()

      expect(ctx.coreData.activeBrowser).toEqual(expect.objectContaining({ name: 'electron' }))
      expect(ctx.actions.project.launchProject).not.toHaveBeenCalled()
    })

    it('uses config defaultBrowser option if --browser is not given', async () => {
      ctx = createDataContext({
        project: 'foo',
        testingType: 'e2e',
        isBrowserGivenByCli: false,
      })

      vi.spyOn(ctx._apis.browserApi, 'ensureAndGetByNameOrPath').mockImplementation((name) => {
        if (name === 'chrome') {
          return Promise.resolve(browsers[1])
        }

        throw new Error('Browser not found')
      })

      vi.spyOn(ctx.lifecycleManager, 'loadedFullConfig', 'get').mockReturnValue({ defaultBrowser: 'chrome' } as unknown as FullConfig)

      expect(ctx.modeOptions.browser).toEqual(undefined)
      expect(ctx.coreData.cliBrowser).toEqual(null)
      expect(ctx.coreData.activeBrowser).toEqual(null)

      await ctx.lifecycleManager.setInitialActiveBrowser()

      expect(ctx.modeOptions.browser).toEqual('chrome')
      expect(ctx.coreData.cliBrowser).toEqual('chrome')
      expect(ctx.coreData.activeBrowser).toEqual(browsers[1])
    })

    it('doesn\'t use config defaultBrowser option if --browser is given', async () => {
      ctx = createDataContext({
        project: 'foo',
        testingType: 'e2e',
        browser: 'firefox',
        isBrowserGivenByCli: true,
      })

      vi.spyOn(ctx.lifecycleManager, 'getFullInitialConfig').mockResolvedValue(fullConfig)
      vi.spyOn(ctx._apis.browserApi, 'ensureAndGetByNameOrPath').mockImplementation((name) => {
        if (name === 'firefox') {
          return Promise.resolve(browsers[3])
        }

        throw new Error('Browser not found')
      })

      vi.spyOn(ctx.lifecycleManager, 'loadedFullConfig', 'get').mockReturnValue({ defaultBrowser: 'chrome' } as unknown as FullConfig)

      expect(ctx.modeOptions.browser).toEqual('firefox')
      expect(ctx.coreData.cliBrowser).toEqual('firefox')
      expect(ctx.coreData.activeBrowser).toEqual(null)

      await ctx.lifecycleManager.setInitialActiveBrowser()

      expect(ctx.modeOptions.browser).toEqual('firefox')
      expect(ctx.coreData.cliBrowser).toEqual('firefox')
      expect(ctx.coreData.activeBrowser).toEqual(browsers[3])
    })

    it('ignores the defaultBrowser if there is an active browser and updates the CLI browser to the active browser', async () => {
      ctx = createDataContext({
        project: 'foo',
        testingType: 'e2e',
        isBrowserGivenByCli: false,
      })

      vi.spyOn(ctx.lifecycleManager, 'getFullInitialConfig').mockResolvedValue(fullConfig)
      vi.spyOn(ctx._apis.browserApi, 'ensureAndGetByNameOrPath').mockImplementation((name) => {
        if (name === 'chrome:beta') {
          return Promise.resolve(browsers[2])
        }

        throw new Error('Browser not found')
      })

      // the default browser will be ignored since we have an active browser
      vi.spyOn(ctx.lifecycleManager, 'loadedFullConfig', 'get').mockReturnValue({ defaultBrowser: 'firefox' } as unknown as FullConfig)

      // set the active browser to chrome:beta
      ctx.actions.browser.setActiveBrowser(browsers[2] as FoundBrowser)

      expect(ctx.modeOptions.browser).toEqual(undefined)
      expect(ctx.coreData.cliBrowser).toBeNull()
      expect(ctx.coreData.activeBrowser).toEqual(browsers[2])

      await ctx.lifecycleManager.setInitialActiveBrowser()

      expect(ctx.modeOptions.browser).toEqual('chrome:beta')
      expect(ctx.coreData.cliBrowser).toEqual('chrome:beta')
      expect(ctx.coreData.activeBrowser).toEqual(browsers[2])
    })

    it('returns early without throwing if the project was cleared mid-setup', async () => {
      // Simulates the user clearing the project (e.g. clicking "back to projects"
      // or switching projects) while setupNodeEvents is still in flight.
      // @ts-expect-error - private field
      ctx.lifecycleManager._projectRoot = undefined
      ctx.coreData.activeBrowser = null
      ctx.coreData.cliBrowser = null

      await expect(ctx.lifecycleManager.setInitialActiveBrowser()).resolves.toBeUndefined()
      expect(ctx.coreData.activeBrowser).toBeNull()
    })

    describe('in run mode', () => {
      it('uses lastBrowser without writing it back to the cache', async () => {
        ctx = createDataContext({}, 'run')
        vi.spyOn(ctx.lifecycleManager, 'getFullInitialConfig').mockResolvedValue(fullConfig)
        vi.spyOn(ctx.project, 'getProjectPreferences').mockResolvedValue({ lastBrowser: { name: 'chrome', channel: 'beta' } })

        await ctx.lifecycleManager.setInitialActiveBrowser()

        expect(ctx.coreData.activeBrowser).toEqual(expect.objectContaining({ name: 'chrome', displayName: 'Chrome Beta' }))
        expect(ctx._apis.projectApi.insertProjectPreferencesToCache).not.toHaveBeenCalled()
      })

      it('uses the --browser option without writing it to the cache', async () => {
        ctx = createDataContext({
          project: 'foo',
          testingType: 'e2e',
          browser: 'firefox',
          isBrowserGivenByCli: true,
        }, 'run')

        vi.spyOn(ctx.lifecycleManager, 'getFullInitialConfig').mockResolvedValue(fullConfig)
        vi.spyOn(ctx._apis.browserApi, 'ensureAndGetByNameOrPath').mockResolvedValue(browsers[3])

        await ctx.lifecycleManager.setInitialActiveBrowser()

        expect(ctx.coreData.activeBrowser).toEqual(browsers[3])
        expect(ctx._apis.projectApi.insertProjectPreferencesToCache).not.toHaveBeenCalled()
      })
    })
  })

  describe('onFinalConfigLoaded', () => {
    it('returns early without throwing if the project was cleared mid-setup', async () => {
      // Simulates the user clearing the project (e.g. clicking "back to projects"
      // or switching projects) while setupNodeEvents is still in flight.

      // Grab the onFinalConfigLoaded callback the way the ProjectConfigManager
      // would when it finishes resolving setupNodeEvents.
      // @ts-expect-error - private method
      const configManager = ctx.lifecycleManager.createConfigManager()
      const onFinalConfigLoaded = (configManager as any).options.onFinalConfigLoaded as (config: FullConfig, options: { shouldRestartBrowser: boolean }) => Promise<void>

      const setSpecsSpy = vi.spyOn(ctx.actions.project, 'setSpecsFoundBySpecPattern').mockResolvedValue(undefined)
      const setInitialActiveBrowserSpy = vi.spyOn(ctx.lifecycleManager, 'setInitialActiveBrowser').mockResolvedValue(undefined)

      // @ts-expect-error - private field
      ctx.lifecycleManager._projectRoot = undefined

      await expect(onFinalConfigLoaded(fullConfig, { shouldRestartBrowser: false })).resolves.toBeUndefined()

      expect(setSpecsSpy).not.toHaveBeenCalled()
      expect(setInitialActiveBrowserSpy).not.toHaveBeenCalled()
      // @ts-expect-error - private field
      expect(ctx.lifecycleManager._cachedFullConfig).toBeUndefined()
    })

    // Withdrawn only after the session has started, so a project that failed to start keeps
    // its error until the session replaces it, and before the browser is chosen, so a browser
    // that cannot be found is recorded again
    it('withdraws a load error for cypress tap status once the session has started again', async () => {
      // @ts-expect-error - private method
      const configManager = ctx.lifecycleManager.createConfigManager()
      // Safe because the config manager keeps the options it was created with, private, as `options`
      const onFinalConfigLoaded = (configManager as any).options.onFinalConfigLoaded as (config: FullConfig, options: { shouldRestartBrowser: boolean }) => Promise<void>

      const initialize = vi.spyOn(ctx.actions.project, 'initializeActiveProject').mockResolvedValue(undefined)
      const chooseBrowser = vi.spyOn(ctx.lifecycleManager, 'setInitialActiveBrowser').mockResolvedValue(undefined)
      const cleared = ctx._apis.projectApi.clearSessionLoadError as Mock

      ctx.coreData.currentProject = '/projects/foo'
      ctx.reportLoadError('Your configFile is invalid')

      await onFinalConfigLoaded(fullConfig, { shouldRestartBrowser: false })

      expect(cleared).toHaveBeenCalledTimes(1)
      expect(initialize.mock.invocationCallOrder[0]).toBeLessThan(cleared.mock.invocationCallOrder[0])
      expect(cleared.mock.invocationCallOrder[0]).toBeLessThan(chooseBrowser.mock.invocationCallOrder[0])
    })

    // Loading the configuration again starts a new plugins process, so a crash of the old one no
    // longer applies. Withdrawn after the session starts, since a session that is not running yet
    // has no live state to withdraw it from.
    it('withdraws a plugins error for cypress tap once the session has started again', async () => {
      // @ts-expect-error - private method
      const configManager = ctx.lifecycleManager.createConfigManager()
      // Safe because the config manager keeps the options it was created with, private, as `options`
      const onFinalConfigLoaded = (configManager as any).options.onFinalConfigLoaded as (config: FullConfig, options: { shouldRestartBrowser: boolean }) => Promise<void>

      const initialize = vi.spyOn(ctx.actions.project, 'initializeActiveProject').mockResolvedValue(undefined)

      vi.spyOn(ctx.lifecycleManager, 'setInitialActiveBrowser').mockResolvedValue(undefined)

      const setPluginsError = ctx._apis.projectApi.setSessionPluginsError as Mock

      ctx.coreData.currentProject = '/projects/foo'

      await onFinalConfigLoaded(fullConfig, { shouldRestartBrowser: false })

      expect(setPluginsError).toHaveBeenCalledTimes(1)
      expect(setPluginsError).toHaveBeenCalledWith(null)
      expect(initialize.mock.invocationCallOrder[0]).toBeLessThan(setPluginsError.mock.invocationCallOrder[0])
    })
  })

  describe('onInitialConfigLoaded', () => {
    const onInitialConfigLoaded = () => {
      // @ts-expect-error - private method
      const configManager = ctx.lifecycleManager.createConfigManager()

      // Safe because the config manager keeps the options it was created with, private, as `options`
      return (configManager as any).options.onInitialConfigLoaded as (config: Cypress.ConfigOptions) => void
    }

    const recordError = (kind?: 'config' | 'setup' | 'browser') => {
      ctx.coreData.currentProject = '/projects/foo'
      ctx.reportLoadError('boom', kind)
    }

    // Such as Try again once a configuration that failed at startup is fixed. A testing type passed
    // on the command line, such as `--e2e`, is applied only once the configuration first loads, so
    // after a failure there is none and no session will replace the error.
    it('withdraws a configuration error when no testing type is set, since no session will replace it', () => {
      ctx = createDataContext({ project: 'foo', testingType: 'e2e' })
      recordError('config')

      onInitialConfigLoaded()({})

      expect(ctx._apis.projectApi.clearSessionLoadError).toHaveBeenCalledTimes(1)
    })

    // Such as `--headless --e2e` whose scaffold needs a hand merge: a refresh that finds e2e still
    // unconfigured drops the testing type, and the error says what setup is missing
    it('leaves a setup or browser error, which loading the file does not fix', () => {
      recordError('setup')
      onInitialConfigLoaded()({})

      recordError('browser')
      onInitialConfigLoaded()({})

      expect(ctx._apis.projectApi.clearSessionLoadError).not.toHaveBeenCalled()
    })

    it('leaves a configuration error for the session to replace when a testing type is set', () => {
      // @ts-expect-error - private field
      ctx.lifecycleManager._currentTestingType = 'e2e'
      recordError('config')

      onInitialConfigLoaded()({})

      expect(ctx._apis.projectApi.clearSessionLoadError).not.toHaveBeenCalled()
    })
  })

  describe('#getPackageManagerUsed', () => {
    let tmpDir: string

    beforeEach(async () => {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cy-plm-pm-'))
    })

    afterEach(async () => {
      await fs.remove(tmpDir).catch(() => {})
    })

    it('detects bun when bun.lockb is present (legacy Bun binary lockfile)', () => {
      fs.writeFileSync(path.join(tmpDir, 'bun.lockb'), Buffer.alloc(0))

      // @ts-expect-error — private method
      expect(ctx.lifecycleManager.getPackageManagerUsed(tmpDir)).toEqual('bun')
    })

    it('detects bun when bun.lock is present', () => {
      fs.writeFileSync(path.join(tmpDir, 'bun.lock'), '{}')

      // @ts-expect-error — private method
      expect(ctx.lifecycleManager.getPackageManagerUsed(tmpDir)).toEqual('bun')
    })
  })

  describe('#setCurrentProject', () => {
    let tmpDir: string

    beforeEach(async () => {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cy-plm-root-'))
    })

    afterEach(async () => {
      await fs.remove(tmpDir).catch(() => {})
    })

    it('throws NO_PROJECT_FOUND_AT_PROJECT_ROOT for a path that does not exist', async () => {
      const projectRoot = path.join(tmpDir, 'missing-project')

      await expect(ctx.lifecycleManager.setCurrentProject(projectRoot)).rejects.toMatchObject({
        type: 'NO_PROJECT_FOUND_AT_PROJECT_ROOT',
        messageMarkdown: expect.stringContaining(projectRoot),
      })
    })

    it('throws NO_PROJECT_FOUND_AT_PROJECT_ROOT for a path that is a file', async () => {
      const projectRoot = path.join(tmpDir, 'package.json')

      await fs.writeFile(projectRoot, '{}\n')

      await expect(ctx.lifecycleManager.setCurrentProject(projectRoot)).rejects.toMatchObject({
        type: 'NO_PROJECT_FOUND_AT_PROJECT_ROOT',
        messageMarkdown: expect.stringContaining(projectRoot),
      })
    })

    it('leaves the working directory and current project unchanged for a bad root', async () => {
      const cwdBefore = process.cwd()
      const currentProjectBefore = ctx.coreData.currentProject

      await expect(ctx.lifecycleManager.setCurrentProject(path.join(tmpDir, 'missing-project'))).rejects.toMatchObject({
        type: 'NO_PROJECT_FOUND_AT_PROJECT_ROOT',
      })

      expect(process.cwd()).toBe(cwdBefore)
      expect(ctx.coreData.currentProject).toBe(currentProjectBefore)
      expect(ctx.lifecycleManager.projectRoot).toBe('foo')
    })

    it('changes into a project root that is a directory', async () => {
      ctx = createDataContext(undefined, 'run')

      await ctx.lifecycleManager.setCurrentProject(tmpDir)

      expect(await fs.realpath(process.cwd())).toBe(await fs.realpath(tmpDir))
      expect(ctx.lifecycleManager.projectRoot).toBe(tmpDir)
      expect(ctx.coreData.currentProject).toBe(tmpDir)
    })

    it('throws NO_PROJECT_FOUND_AT_PROJECT_ROOT from the constructor for a --project that does not exist', () => {
      const projectRoot = path.join(tmpDir, 'missing-project')

      expect(() => createTestDataContext('run', { projectRoot })).toThrow(expect.objectContaining({
        type: 'NO_PROJECT_FOUND_AT_PROJECT_ROOT',
        messageMarkdown: expect.stringContaining(projectRoot),
      }))
    })
  })

  describe('#refreshMetaState', () => {
    let tmpDir: string

    beforeEach(async () => {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cy-plm-meta-'))

      // @ts-expect-error - `_projectRoot` is private
      ctx.lifecycleManager._projectRoot = tmpDir
      // @ts-expect-error - a partial config manager stub on the private `_configManager`
      ctx.lifecycleManager._configManager = {
        configFilePath: '',
        destroy: () => {},
      }
    })

    afterEach(async () => {
      await fs.remove(tmpDir).catch(() => {})
    })

    it('detects ES modules from "type": "module" in package.json', async () => {
      await fs.writeJson(path.join(tmpDir, 'package.json'), { name: 'storefront-web', version: '1.4.0', type: 'module' })

      const metaState = ctx.lifecycleManager.refreshMetaState()

      expect(metaState.isProjectUsingESModules).toBe(true)
    })

    it('does not detect ES modules from a package.json without "type": "module"', async () => {
      await fs.writeJson(path.join(tmpDir, 'package.json'), { name: 'storefront-web', version: '1.4.0', type: 'commonjs' })

      const metaState = ctx.lifecycleManager.refreshMetaState()

      expect(metaState.isProjectUsingESModules).toBe(false)
    })

    it.each([
      ['missing', null],
      ['malformed', '{ "name": "storefront-web",\n'],
    ])('falls back to the defaults when package.json is %s', async (_description, contents) => {
      if (contents !== null) {
        await fs.writeFile(path.join(tmpDir, 'package.json'), contents)
      }

      const metaState = ctx.lifecycleManager.refreshMetaState()

      expect(metaState.isProjectUsingESModules).toBe(false)
      expect(metaState.isUsingTypeScript).toBe(false)
      expect(ctx.lifecycleManager.configFilePath).toEqual(path.join(tmpDir, 'cypress.config.js'))
    })

    it.each(['ts', 'mts', 'cts', 'js', 'mjs', 'cjs'])('detects cypress.config.%s without --config-file', async (extension) => {
      const fileName = `cypress.config.${extension}`

      await fs.writeFile(path.join(tmpDir, fileName), 'export default {}\n')

      const metaState = ctx.lifecycleManager.refreshMetaState()

      expect(metaState.hasValidConfigFile).toBe(true)
      expect(metaState.allFoundConfigFiles).toEqual([fileName])
      expect(ctx.lifecycleManager.configFilePath).toEqual(path.join(tmpDir, fileName))
    })

    it('keeps loading cypress.config.ts and reports a conflict when cypress.config.mts sits next to it', async () => {
      await fs.writeFile(path.join(tmpDir, 'cypress.config.ts'), 'export default {}\n')
      await fs.writeFile(path.join(tmpDir, 'cypress.config.mts'), 'export default {}\n')
      const onLoadError = vi.spyOn(ctx.lifecycleManager, 'onLoadError').mockImplementation(() => {})

      ctx.lifecycleManager.refreshMetaState()
      // @ts-expect-error — private method
      ctx.lifecycleManager.configFileWarningCheck()

      expect(ctx.lifecycleManager.configFilePath).toEqual(path.join(tmpDir, 'cypress.config.ts'))
      expect(onLoadError).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'CONFIG_FILES_LANGUAGE_CONFLICT',
          messageMarkdown: expect.stringContaining('cypress.config.ts, cypress.config.mts'),
        }),
        { stopsProject: false },
      )
    })

    it.each(['mts', 'cts'])('keeps loading cypress.config.js and reports a conflict when cypress.config.%s sits next to it', async (extension) => {
      const newFileName = `cypress.config.${extension}`

      await fs.writeFile(path.join(tmpDir, 'cypress.config.js'), 'module.exports = {}\n')
      await fs.writeFile(path.join(tmpDir, newFileName), 'export default {}\n')
      const onLoadError = vi.spyOn(ctx.lifecycleManager, 'onLoadError').mockImplementation(() => {})

      ctx.lifecycleManager.refreshMetaState()
      // @ts-expect-error — private method
      ctx.lifecycleManager.configFileWarningCheck()

      expect(ctx.lifecycleManager.configFilePath).toEqual(path.join(tmpDir, 'cypress.config.js'))
      expect(onLoadError).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'CONFIG_FILES_LANGUAGE_CONFLICT',
          messageMarkdown: expect.stringContaining(`cypress.config.js, ${newFileName}`),
        }),
        { stopsProject: false },
      )
    })
  })

  describe('#eventProcessPid', () => {
    it('returns process id from config manager', () => {
      // @ts-expect-error - a partial config manager stub on the private `_configManager`
      ctx.lifecycleManager._configManager = {
        eventProcessPid: 12399,
        destroy: () => {},
      }

      expect(ctx.lifecycleManager.eventProcessPid).toEqual(12399)
    })

    it('does not throw if config manager is not initialized', () => {
      // @ts-expect-error - `_configManager` is private
      ctx.lifecycleManager._configManager = undefined
      expect(ctx.lifecycleManager.eventProcessPid).toEqual(undefined)
    })
  })

  describe('#getProjectId', () => {
    it('returns null without loading the config when the project has no config file', async () => {
      // @ts-expect-error - private field
      ctx.lifecycleManager._projectMetaState = { hasValidConfigFile: false }

      const getConfigSpy = vi.spyOn(ctx.project, 'getConfig')

      await expect(ctx.lifecycleManager.getProjectId()).resolves.toBeNull()
      expect(getConfigSpy).not.toHaveBeenCalled()
    })

    it('loads the config and returns the projectId when a valid config file exists', async () => {
      // @ts-expect-error - private field
      ctx.lifecycleManager._projectMetaState = { hasValidConfigFile: true }

      const getConfigSpy = vi.spyOn(ctx.project, 'getConfig').mockResolvedValue({ projectId: 'abc123' } as FullConfig)

      await expect(ctx.lifecycleManager.getProjectId()).resolves.toEqual('abc123')
      expect(getConfigSpy).toHaveBeenCalledTimes(1)
    })
  })

  describe('#refreshLifecycle', () => {
    type Deferred = { promise: Promise<void>, resolve: () => void, reject: (err: Error) => void }

    function deferred (): Deferred {
      let resolve!: () => void
      let reject!: (err: Error) => void
      const promise = new Promise<void>((res, rej) => {
        resolve = res
        reject = rej
      })

      return { promise, resolve, reject }
    }

    function setupReady () {
      // @ts-expect-error - private field
      ctx.lifecycleManager._configManager = { destroy: () => {} }
      // @ts-expect-error - private method
      vi.spyOn(ctx.lifecycleManager, 'readyToInitialize').mockReturnValue(true)
    }

    it('skips when the project is not ready to initialize', async () => {
      const spy = vi.spyOn(ctx.lifecycleManager as any, '_doRefreshLifecycle').mockResolvedValue(undefined)

      // _projectRoot is set in createDataContext, but _configManager is undefined
      // and readyToInitialize will be false in this state
      await ctx.lifecycleManager.refreshLifecycle()

      expect(spy).not.toHaveBeenCalled()
    })

    it('runs the refresh exactly once for a single call', async () => {
      setupReady()
      const spy = vi.spyOn(ctx.lifecycleManager as any, '_doRefreshLifecycle').mockResolvedValue(undefined)

      await ctx.lifecycleManager.refreshLifecycle()

      expect(spy).toHaveBeenCalledTimes(1)
    })

    it('coalesces concurrent calls into a single re-run after the in-flight refresh', async () => {
      setupReady()

      const first = deferred()
      const second = deferred()
      const calls: Array<Deferred> = [first, second]

      const spy = vi.spyOn(ctx.lifecycleManager as any, '_doRefreshLifecycle')
      .mockImplementation(() => calls.shift()?.promise ?? Promise.resolve())

      // First call kicks off the refresh
      const a = ctx.lifecycleManager.refreshLifecycle()

      // Two more calls arrive while the first is still in flight — they should
      // queue exactly one extra iteration, not two
      const b = ctx.lifecycleManager.refreshLifecycle()
      const c = ctx.lifecycleManager.refreshLifecycle()

      expect(spy).toHaveBeenCalledTimes(1)

      first.resolve()
      // Yield so the do/while loop can pick up the queued flag and start the
      // second iteration before we assert on the call count
      await Promise.resolve()
      await Promise.resolve()

      expect(spy).toHaveBeenCalledTimes(2)

      second.resolve()
      await Promise.all([a, b, c])

      // Only one extra run, even though two concurrent calls came in
      expect(spy).toHaveBeenCalledTimes(2)
    })

    it('makes awaited callers wait for the queued iteration to finish, not just the in-flight one', async () => {
      setupReady()

      const first = deferred()
      const second = deferred()
      const calls = [first, second]
      const resolved: string[] = []

      vi.spyOn(ctx.lifecycleManager as any, '_doRefreshLifecycle')
      .mockImplementation(() => calls.shift()?.promise ?? Promise.resolve())

      const a = ctx.lifecycleManager.refreshLifecycle().then(() => resolved.push('a'))
      const b = ctx.lifecycleManager.refreshLifecycle().then(() => resolved.push('b'))

      // Resolve only the first iteration. `b` was queued during `a`, so it
      // should still be pending until the second iteration finishes too.
      first.resolve()
      await Promise.resolve()
      await Promise.resolve()

      expect(resolved).toEqual([])

      second.resolve()
      await Promise.all([a, b])

      expect(resolved).toEqual(['a', 'b'])
    })

    it('serializes overlapping refreshes so initializeConfig never runs concurrently', async () => {
      // Regression for the race that surfaced as ERR_STREAM_DESTROYED on
      // packages/app/cypress/e2e/subscriptions/specChange-subscription.cy.ts:
      // when a watcher fired a second refresh while the first was still
      // running, both calls hit `initializeConfig` concurrently and corrupted
      // the shared IPC state. This test asserts that no two `initializeConfig`
      // calls are ever in flight at once.

      // @ts-expect-error - private field
      ctx.lifecycleManager._configManager = { destroy: () => {}, resetLoadingState: () => {} }
      // @ts-expect-error - private method
      vi.spyOn(ctx.lifecycleManager, 'readyToInitialize').mockReturnValue(true)
      ctx._apis.projectApi.getRemoteStates = (() => undefined) as any
      vi.spyOn(ctx.lifecycleManager, 'setAndLoadCurrentTestingType').mockImplementation(() => {})

      let inFlight = 0
      let maxInFlight = 0
      const gates = [deferred(), deferred()]
      let callIndex = 0

      vi.spyOn(ctx.lifecycleManager, 'initializeConfig').mockImplementation(async () => {
        inFlight++
        maxInFlight = Math.max(maxInFlight, inFlight)
        await gates[callIndex++]?.promise
        inFlight--

        return {} as any
      })

      const a = ctx.lifecycleManager.refreshLifecycle()
      const b = ctx.lifecycleManager.refreshLifecycle()

      gates[0]!.resolve()
      await Promise.resolve()
      await Promise.resolve()

      gates[1]!.resolve()
      await Promise.all([a, b])

      expect(maxInFlight).toBe(1)
      expect(callIndex).toBe(2)
    })

    it('does not hand stale refresh promises to callers after a project switch', async () => {
      // If a project switch (resetInternalState) happens while a refresh is
      // in flight, the in-flight promise is doomed (its config manager is
      // about to be destroyed). The new project's first refresh must start a
      // fresh chain instead of latching onto the old promise.
      setupReady()

      const oldRefresh = deferred()
      const newRefresh = deferred()

      const spy = vi.spyOn(ctx.lifecycleManager as any, '_doRefreshLifecycle')
      .mockImplementationOnce(() => oldRefresh.promise)
      .mockImplementationOnce(() => newRefresh.promise)
      .mockImplementation(() => Promise.resolve())

      // First call kicks off the in-flight refresh on the old project
      const a = ctx.lifecycleManager.refreshLifecycle()

      // Project switch happens — must drop the in-flight reference so the
      // new project doesn't get handed the old (doomed) promise
      // @ts-expect-error - private method
      await ctx.lifecycleManager.resetInternalState()

      // Re-arm the project so the next refresh passes the readiness guard
      setupReady()

      // A new refresh on the (new) project starts a fresh chain — confirms
      // resetInternalState cleared `_activeLifecycleRefresh`
      const b = ctx.lifecycleManager.refreshLifecycle()

      expect(spy).toHaveBeenCalledTimes(2)

      // The old promise settles WHILE the new chain is still in flight. The
      // old IIFE's `finally` must not clobber the new chain's slot — if it
      // does, a follow-up call would skip the in-flight new chain and start
      // a third one, breaking serialization.
      oldRefresh.reject(new Error('config manager destroyed'))
      await a.catch(() => {})

      // The new chain is still in flight, so a follow-up call should reuse
      // that chain without a new `_doRefreshLifecycle` call. Without the ownership-check
      // guard, the old IIFE's finally would have nulled
      // `_activeLifecycleRefresh` and this call would synchronously kick
      // off a third chain.
      const c = ctx.lifecycleManager.refreshLifecycle()

      expect(spy).toHaveBeenCalledTimes(2)

      newRefresh.resolve()
      await Promise.all([b, c])
    })

    it('rejects all in-flight callers and clears state when a refresh throws', async () => {
      setupReady()

      const failing = deferred()
      const succeeding = deferred()

      const spy = vi.spyOn(ctx.lifecycleManager as any, '_doRefreshLifecycle')
      .mockImplementationOnce(() => failing.promise)
      .mockImplementationOnce(() => succeeding.promise)

      const a = ctx.lifecycleManager.refreshLifecycle()
      const b = ctx.lifecycleManager.refreshLifecycle()

      failing.reject(new Error('boom'))

      await expect(a).rejects.toThrow('boom')
      await expect(b).rejects.toThrow('boom')

      // After rejection, state should be cleared so the next call kicks off
      // a fresh chain rather than re-throwing the previous error.
      const c = ctx.lifecycleManager.refreshLifecycle()

      succeeding.resolve()
      await c

      expect(spy).toHaveBeenCalledTimes(2)
    })
  })
})
