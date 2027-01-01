/**
 * The "Project Lifecycle" is the centralized manager for the project,
 * config, browser, and the number of possible states that can occur based
 * on inputs that change these behaviors.
 *
 * See `guides/app-lifecycle.md` for documentation on the project & possible
 * states that exist, and how they are managed.
 */
import path from 'path'
import _ from 'lodash'
import fs from 'fs'

import { errorUtils, getError } from '@packages/errors'
import type { CypressError } from '@packages/errors'
import type { DataContext } from '..'
import assert from 'assert'
import type { AllModeOptions, FoundBrowser, FullConfig, TestingType } from '@packages/types'
import { autoBindDebug } from '../util/autoBindDebug'
import { EventCollectorSource, GitDataSource } from '../sources'
import { ProjectConfigManager } from './ProjectConfigManager'
import type { OnFinalConfigLoadedOptions } from './ProjectConfigManager'
import { EventRegistrar } from './EventRegistrar'
import { getServerPluginHandlers, resetPluginHandlers } from '../util/pluginHandlers'
import { detectLanguage } from '@packages/scaffold-config'
import { validateNeedToRestartOnChange } from '@packages/config'
import { GET_MAJOR_VERSION_FOR_CONTENT } from '@packages/types'
import { isAgentMode } from '@packages/agent-info'
import { isTapSupportedBrowser } from '@packages/cypress-sessions'
import { logError } from '@packages/stderr-filtering'
import { telemetry } from '@packages/telemetry'

const POTENTIAL_CONFIG_FILES = [
  'cypress.config.ts',
  'cypress.config.mjs',
  'cypress.config.cjs',
  'cypress.config.js',
  'cypress.config.mts',
  'cypress.config.cts',
]

interface ProjectMetaState {
  isUsingTypeScript: boolean
  hasCypressEnvFile: boolean
  hasValidConfigFile: boolean
  hasSpecifiedConfigViaCLI: false | string
  allFoundConfigFiles: string[]
  isProjectUsingESModules: boolean
}

const PROJECT_META_STATE: ProjectMetaState = {
  isUsingTypeScript: false,
  allFoundConfigFiles: [],
  hasCypressEnvFile: false,
  hasSpecifiedConfigViaCLI: false,
  hasValidConfigFile: false,
  isProjectUsingESModules: false,
}

export class ProjectLifecycleManager {
  private _currentTestingType: TestingType | null = null
  private _runModeExitEarly: ((error: Error) => void) | undefined
  private _projectRoot: string | undefined
  private _configManager: ProjectConfigManager | undefined
  private _projectMetaState: ProjectMetaState = { ...PROJECT_META_STATE }
  private _pendingInitialize?: PromiseWithResolvers<FullConfig>
  private _cachedInitialConfig: Cypress.ConfigOptions | undefined
  private _cachedFullConfig: FullConfig | undefined
  private _initializedProject: unknown | undefined
  private _eventRegistrar: EventRegistrar
  private _activeLifecycleRefresh: Promise<void> | null = null
  private _isLifecycleRefreshQueued = false

  constructor (private ctx: DataContext) {
    this._eventRegistrar = new EventRegistrar()

    if (ctx.coreData.currentProject) {
      this._setCurrentProject(ctx.coreData.currentProject)
    }

    return autoBindDebug(this)
  }

  get git () {
    return this.ctx.coreData.currentProjectGitInfo
  }

  get configDebugData () {
    return this._configManager?.debugData
  }

  async getProjectId (): Promise<string | null> {
    try {
      // An unconfigured project has no projectId, so skip loading the config.
      if (!this.metaState.hasValidConfigFile) {
        return null
      }

      const contents = await this.ctx.project.getConfig()

      return contents.projectId ?? null
    } catch {
      return null
    }
  }

  get metaState () {
    return Object.freeze(this._projectMetaState)
  }

  get configFile () {
    return this.ctx.modeOptions.configFile ?? (this._configManager?.configFilePath && path.basename(this._configManager.configFilePath)) ?? 'cypress.config.js'
  }

  get configFilePath () {
    assert(this._configManager, 'Cannot retrieve config file path without a config manager')

    return this._configManager.configFilePath
  }

  setConfigFilePath (fileName: string) {
    assert(this._configManager, 'Cannot set config file path without a config manager')
    this._configManager.configFilePath = this._pathToFile(fileName)
  }

  get envFilePath () {
    return path.join(this.projectRoot, 'cypress.env.json')
  }

  get browsers () {
    if (this.loadedFullConfig) {
      // The public config types its browsers as Cypress.Browser. A user's browser can still give a numeric
      // majorVersion, which GraphQL's String field serializes. isValidBrowser doesn't check channel.
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- Safe because config.browsers comes from machineBrowsers or from a user config typed as Cypress.Browser, which requires channel, and passes isValidBrowser, which checks the other FoundBrowser fields
      return this.loadedFullConfig.browsers as FoundBrowser[]
    }

    return null
  }

  get isLoadingConfigFile () {
    return this._configManager?.isLoadingConfigFile
  }

  get isLoadingNodeEvents () {
    return this._configManager?.isLoadingNodeEvents
  }

  get isFullConfigReady () {
    return this._configManager?.isFullConfigReady
  }

  get loadedConfigFile (): Partial<Cypress.ConfigOptions> | null {
    return this._cachedInitialConfig ?? null
  }

  get loadedFullConfig (): FullConfig | null {
    return this._cachedFullConfig ?? null
  }

  get projectRoot () {
    assert(this._projectRoot, 'Expected projectRoot to be set in ProjectLifecycleManager')

    return this._projectRoot
  }

  get projectTitle () {
    return path.basename(this.projectRoot)
  }

  get fileExtensionToUse () {
    return this.metaState.isUsingTypeScript ? 'ts' : 'js'
  }

  get eventProcessPid () {
    return this._configManager?.eventProcessPid
  }

  async clearCurrentProject () {
    await this.resetInternalState()
    this._initializedProject = undefined
    this._projectRoot = undefined
  }

  /**
   * Lockfile precedence when multiple files exist: `package-lock.json` wins, then `yarn.lock`,
   * then `pnpm-lock.yaml`, then Bun (`bun.lock` / `bun.lockb`). Projects should ship only one
   * package-manager lockfile; mixed lockfiles are ambiguous and may not reflect the tool in use.
   */
  private getPackageManagerUsed (projectRoot: string) {
    if (fs.existsSync(path.join(projectRoot, 'package-lock.json'))) {
      return 'npm'
    }

    if (fs.existsSync(path.join(projectRoot, 'yarn.lock'))) {
      return 'yarn'
    }

    if (fs.existsSync(path.join(projectRoot, 'pnpm-lock.yaml'))) {
      return 'pnpm'
    }

    if (
      fs.existsSync(path.join(projectRoot, 'bun.lock')) ||
      fs.existsSync(path.join(projectRoot, 'bun.lockb'))
    ) {
      return 'bun'
    }

    return 'npm'
  }

  private createConfigManager () {
    return new ProjectConfigManager({
      ctx: this.ctx,
      configFile: this.configFile,
      projectRoot: this.projectRoot,
      handlers: getServerPluginHandlers(),
      hasCypressEnvFile: this._projectMetaState.hasCypressEnvFile,
      eventRegistrar: this._eventRegistrar,
      onError: this.onLoadError,
      onInitialConfigLoaded: (initialConfig: Cypress.ConfigOptions) => {
        this._cachedInitialConfig = initialConfig

        // With no testing type, no session will start to replace an error that kept the
        // configuration from loading, so loading it is what withdraws the error. With one,
        // `onFinalConfigLoaded` withdraws it once the session has started. A setup or browser
        // error stays: loading the file does not fix it.
        if (!this._currentTestingType) {
          this.ctx.clearLoadError(['config'])
        }

        this.ctx.emitter.toLaunchpad()
        this.ctx.emitter.toApp()
      },
      onFinalConfigLoaded: async (finalConfig: FullConfig, options: OnFinalConfigLoadedOptions) => {
        // if we no longer have a project, just return
        // can happen when the user clears the project while setupNodeEvents is in flight
        if (!this._projectRoot) {
          return
        }

        if (this._currentTestingType && finalConfig.specPattern) {
          await this.ctx.actions.project.setSpecsFoundBySpecPattern({
            projectRoot: this.projectRoot,
            testingType: this._currentTestingType,
            specPattern: this.ctx.modeOptions.spec || finalConfig.specPattern,
            configSpecPattern: finalConfig.specPattern,
            excludeSpecPattern: finalConfig.excludeSpecPattern,
            additionalIgnorePattern: finalConfig.additionalIgnorePattern,
          })
        }

        if (this._currentTestingType === 'component') {
          const span = telemetry.startSpan({ name: 'dataContext:ct:startDevServer' })

          /**
           * We need to start the dev server in the ProjectLifecycleManager when:
           *   1. GA component testing is running so we can compile the dev server will all specs matching the specPattern
           *   2. justInTimeCompile is enabled (for webpack-dev-server). In this case, we start a dev server
           *      with an empty specs list to initially compile the support file and related dependencies in order to hopefully
           *      leverage the dev server cache for recompiling for when we actually have a spec to add to the dev server entry.
           *      The empty specs are handled within the @cypress/webpack-dev-server package as this has no impact on vite.
           */
          // a spawned `--workers` process uses the coordinator's dev server rather than starting its own. A Cypress
          // started from a worker's plugins child inherits the port too, so the mode options say whether this is that worker
          const sharedDevServerPort = this.ctx.modeOptions.workerIndex ? Number(process.env.CYPRESS_INTERNAL_SHARED_DEV_SERVER_PORT) || undefined : undefined
          const devServerOptions = sharedDevServerPort ? { port: sharedDevServerPort } : await this.ctx._apis.projectApi.getDevServer().start({ specs: this.ctx.project.specs, config: finalConfig })
          .catch((err) => {
            span?.end()
            const devServer = this.loadedConfigFile?.component?.devServer

            throw getError('DEV_SERVER_START_FAILED', this.configFile, typeof devServer === 'object' ? devServer.bundler : undefined, err)
          })

          // If we received a cypressConfig.port we want to null it out
          // because we propagated it into the devServer.port and it is
          // later set as baseUrl which cypress is launched into
          //
          // The special case is cypress in cypress testing. If that's the case, we still need
          // the wrapper cypress to be running on 4455
          if (!process.env.CYPRESS_INTERNAL_E2E_TESTING_SELF) {
            finalConfig.port = null
          } else {
            finalConfig.port = 4455
          }

          if (!devServerOptions?.port) {
            span?.end()
            throw getError('CONFIG_FILE_DEV_SERVER_INVALID_RETURN', devServerOptions)
          }

          finalConfig.baseUrl = `http://localhost:${devServerOptions?.port}`

          span?.end()
        }

        const pingBaseUrl = this._cachedFullConfig && this._cachedFullConfig.baseUrl !== finalConfig.baseUrl

        const restartOnChange = validateNeedToRestartOnChange(this._cachedFullConfig, finalConfig)

        this._cachedFullConfig = finalConfig

        // This happens automatically with openProjectCreate in run mode
        if (!this.ctx.isRunMode) {
          const shouldRelaunchBrowser = this.ctx.coreData.app.browserStatus !== 'closed'

          if (!this._initializedProject) {
            this._initializedProject = await this.ctx.actions.project.initializeActiveProject({})
          } else if (restartOnChange.server) {
            this.ctx.project.setRelaunchBrowser(shouldRelaunchBrowser)
            this._initializedProject = await this.ctx.actions.project.initializeActiveProject({})
          } else if ((restartOnChange.browser || options.shouldRestartBrowser) && shouldRelaunchBrowser) {
            this.ctx.project.setRelaunchBrowser(shouldRelaunchBrowser)
            await this.ctx.actions.browser.closeBrowser()
            await this.ctx.actions.browser.relaunchBrowser()
          }

          if (pingBaseUrl) {
            this.ctx.actions.project.pingBaseUrl().catch((err) => this.onLoadError(err, { stopsProject: false }))
          }
        }

        // The configuration loaded with its testing type set up, so an error with either no
        // longer applies. Withdrawn only once the session has started, so a project that failed
        // to start keeps its error until the session replaces it, instead of `cypress tap status`
        // reporting nothing in between. A browser error is for choosing the browser to settle.
        this.ctx.clearLoadError(['config', 'setup'])
        this.ctx.clearPluginsError()

        await this.setInitialActiveBrowser()

        this._pendingInitialize?.resolve(finalConfig)
        this.ctx.emitter.configChange()
      },
      refreshLifecycle: async () => this.refreshLifecycle(),
    })
  }

  /**
   * No person is there to answer the Launchpad: an agent drives Cypress, or `--headless` hid the window
   */
  private get isUnattended () {
    return this.ctx.isOpenMode && Boolean(this.ctx.modeOptions.headless || isAgentMode())
  }

  /**
   * An unattended launch that names the project and testing type on the command line, and has a
   * browser from `--browser` or from `defaultBrowser` in the config, has no one to dismiss the
   * welcome screen that would otherwise launch the browser. The dismissal is not saved, so a
   * person's first launch still sees the welcome.
   */
  get isWelcomeBypassed () {
    const { project, testingType, isBrowserGivenByCli } = this.ctx.modeOptions

    // Neither `cliBrowser` nor `modeOptions.browser` is evidence of this: a config reload copies the
    // active browser into both. `isBrowserGivenByCli` is set once, from the command line.
    const hasBrowser = Boolean(isBrowserGivenByCli || this.configDefaultBrowser)

    return this.isUnattended && Boolean(project && testingType && hasBrowser)
  }

  /**
   * The Launchpad asks about the welcome screen as soon as the config file loads, while
   * `setupNodeEvents` may still be running, so until the full config exists this reads
   * `defaultBrowser` from the config file, where a testing type's own value wins.
   */
  private get configDefaultBrowser () {
    if (this.loadedFullConfig) {
      return this.loadedFullConfig.defaultBrowser
    }

    const testingType = this.ctx.modeOptions.testingType

    return (testingType && this.loadedConfigFile?.[testingType]?.defaultBrowser) || this.loadedConfigFile?.defaultBrowser
  }

  /**
   * Sets the initial `activeBrowser` depending on these criteria, in order of preference:
   *  1. The value of `--browser` passed via CLI.
   *  2. The value of `defaultBrowser` in `cypress.config`.
   *  3. The last browser selected in `open` mode (by name and channel) for this project.
   *  4. The first browser found.
   * A `--headless` session stops after the second: when its browser cannot be found or driven, or
   * none was given, it is left with no `activeBrowser`.
   */
  async setInitialActiveBrowser () {
    // if we no longer have a project, just return
    // can happen when the user clears the project while we are setting up
    if (!this._projectRoot) {
      return
    }

    const configDefaultBrowser = this.loadedFullConfig?.defaultBrowser

    // if we have a default browser from the config and a CLI browser wasn't passed and the active browser hasn't been set
    // set the cliBrowser to the defaultBrowser from the config since we want the defaultBrowser to behave as if it was passed via CLI
    if (configDefaultBrowser && !this.ctx.modeOptions.isBrowserGivenByCli && !this.ctx.coreData.activeBrowser) {
      this.ctx.actions.browser.setCliBrowser(configDefaultBrowser)
    }

    // if we already have an activeBrowser, that means we are reloading the browser (e.g. after a config change in open mode)
    // so we need to set the CLI browser to the activeBrowser to ensure the GUI shows the correct browser
    if (this.ctx.coreData.activeBrowser && !process.env.CYPRESS_INTERNAL_E2E_TESTING_SELF) {
      this.ctx.actions.browser.setCliBrowser(`${this.ctx.coreData.activeBrowser.name}:${this.ctx.coreData.activeBrowser.channel}`)
    }

    if (this.ctx.coreData.cliBrowser) {
      await this.setActiveBrowserByNameOrPath(this.ctx.coreData.cliBrowser)

      // A `--headless` session runs only the browser it was given. Falling back to another
      // would have the next reload launch that one in its place and withdraw the error, so the
      // session is left with no browser and keeps reporting why.
      if (this.ctx.isHeadless && !this.ctx.coreData.activeBrowser) {
        return
      }

      const preferences = await this.ctx._apis.localSettingsApi.getPreferences()

      const hasWelcomeBeenDismissed = this.isWelcomeBypassed || Boolean(preferences.majorVersionWelcomeDismissed?.[GET_MAJOR_VERSION_FOR_CONTENT()])

      // only launch if the browser was successfully set; otherwise fall through to choose another
      // but if the user needs to dismiss a landing page, don't continue: dismissing it renders OpenBrowser
      // in the launchpad, whose auto-launch opens the active browser once the config is ready
      if (this.ctx.coreData.activeBrowser && hasWelcomeBeenDismissed) {
        // if `cypress open` was launched with a `--project` and `--testingType`, go ahead and launch the `--browser`
        if (this.ctx.modeOptions.project && this.ctx.modeOptions.testingType) {
          await this.ctx.actions.project.launchProject(this.ctx.coreData.currentTestingType)
        }

        return
      }
    }

    // Nobody can pick a browser in the window `--headless` keeps hidden, and a remembered or first-found
    // one may be a browser `cypress tap` cannot drive
    if (this.ctx.isHeadless) {
      const message = 'Cypress could not start this `--headless` session, because no browser was given. Pass `--browser`, or set `defaultBrowser` in your Cypress config, then start Cypress again.'

      logError(message)
      this.ctx.reportLoadError(message, 'browser')

      return
    }

    // lastBrowser is cached per-project.
    const prefs = await this.ctx.project.getProjectPreferences(path.basename(this.projectRoot))
    const browsers = await this.ctx.browser.allBrowsers()

    if (!browsers[0]) {
      this.ctx.onError(getError('UNEXPECTED_INTERNAL_ERROR', new Error('No browsers found, cannot set a browser')))

      return
    }

    const browser = (prefs?.lastBrowser && browsers.find((b) => {
      return b.name === prefs.lastBrowser!.name && b.channel === prefs.lastBrowser!.channel
    })) || browsers[0]

    this.ctx.actions.browser.setActiveBrowser(browser)
  }

  private async setActiveBrowserByNameOrPath (nameOrPath: string) {
    try {
      const browser = await this.ctx._apis.browserApi.ensureAndGetByNameOrPath(nameOrPath)

      this.ctx.debug('browser found to set', browser.name)

      // A hidden session only `cypress tap` can see, in a browser it cannot drive, is of no use
      // to anyone, so nothing launches
      if (this.ctx.isHeadless && !isTapSupportedBrowser(browser.family)) {
        const message = `Cypress could not start this \`--headless\` session in ${browser.displayName}, because \`cypress tap\` can only drive Chromium-based browsers, such as Chrome, Edge and Electron. Pass one of them with \`--browser\`, or set it as \`defaultBrowser\` in your Cypress config, then start Cypress again.`

        logError(message)
        this.ctx.reportLoadError(message, 'browser')

        return
      }

      this.ctx.clearLoadError(['browser'])
      this.ctx.actions.browser.setActiveBrowser(browser)
    } catch (e) {
      // ensureAndGetByNameOrPath throws a CypressError when it finds no such browser; anything else is unexpected
      const error: CypressError = e instanceof Error && errorUtils.isCypressErr(e) ? e : getError('UNEXPECTED_INTERNAL_ERROR', e instanceof Error ? e : new Error(String(e)))

      this.ctx.onWarning(error)

      // Without the browser it was asked for, nothing launches on its own, and no one can pick
      // another in a window `--headless` keeps hidden, so the session cannot start
      if (this.ctx.isHeadless) {
        this.ctx.reportLoadError(error, 'browser')
      }
    }
  }

  async refreshLifecycle (): Promise<void> {
    if (!this._projectRoot || !this._configManager || !this.readyToInitialize(this._projectRoot)) {
      return
    }

    // If a refresh is already running, flag that a follow-up iteration is
    // needed and return the in-flight promise. The flag is a single boolean,
    // so N concurrent calls all coalesce into the *same* follow-up iteration
    // — the next run reads the current config from disk, so collapsing many
    // events into one re-run captures the same final state. Awaited callers
    // (e.g. WizardActions) get the chain's full drain, not just the
    // in-flight iteration, so they don't race ahead against stale state.
    if (this._activeLifecycleRefresh) {
      this._isLifecycleRefreshQueued = true

      return this._activeLifecycleRefresh
    }

    // Capture the promise locally so the finally only clears the slot if it
    // still owns it. If `resetInternalState` (project switch) wipes
    // `_activeLifecycleRefresh` while this iteration is in flight, a fresh
    // chain may have taken its place — we don't want to clobber the new
    // chain's slot when this old one finally settles.
    let invokedLifecycleRefresh: Promise<void> | undefined

    const runLifecycleRefresh = async () => {
      try {
        do {
          this._isLifecycleRefreshQueued = false
          await this._doRefreshLifecycle()
        } while (this._isLifecycleRefreshQueued)
      } finally {
        if (this._activeLifecycleRefresh === invokedLifecycleRefresh) {
          this._activeLifecycleRefresh = null
        }
      }
    }

    invokedLifecycleRefresh = runLifecycleRefresh()

    this._activeLifecycleRefresh = invokedLifecycleRefresh

    return invokedLifecycleRefresh
  }

  private async _doRefreshLifecycle (): Promise<void> {
    // Make sure remote states in the server are reset when the project is reloaded.
    // TODO: maybe we should also reset the server state here as well?
    this.ctx._apis.projectApi.getRemoteStates()?.reset()

    this._configManager!.resetLoadingState()

    // Emit here so that the user gets the impression that we're loading rather than waiting for a full refresh of the config for an update
    this.ctx.emitter.toLaunchpad()
    this.ctx.emitter.toApp()

    await this.initializeConfig()

    if (this._currentTestingType && this.isTestingTypeConfigured(this._currentTestingType)) {
      if (this._currentTestingType === 'component') {
        // Since we refresh the dev-server on config changes, we need to close it and clean up it's listeners
        // before we can start a new one. This needs to happen before we have registered the events of the child process
        this.ctx._apis.projectApi.getDevServer().close()
      }

      this._configManager!.loadTestingType()
    } else {
      this.setAndLoadCurrentTestingType(null)
    }
  }

  async waitForInitializeSuccess (): Promise<boolean> {
    if (!this._configManager) {
      return false
    }

    if (this._configManager?.isLoadingConfigFile) {
      const span = telemetry.startSpan({ name: `dataContext:loadConfig` })

      try {
        await this.initializeConfig()

        return true
      } catch (error) {
        this.ctx.debug('error thrown by initializeConfig', error)

        return false
      } finally {
        span?.end()
      }
    }

    return !this._configManager?.isInError
  }

  async initializeConfig () {
    assert(this._configManager, 'Cannot initialize config without a config manager')

    return this._configManager.initializeConfig()
  }

  private _setCurrentProject (projectRoot: string) {
    try {
      process.chdir(projectRoot)
    } catch {
      throw getError('NO_PROJECT_FOUND_AT_PROJECT_ROOT', projectRoot)
    }

    this._projectRoot = projectRoot
    this._initializedProject = undefined

    this._configManager = this.createConfigManager()

    // Preemptively load these so that they are available when we need them later
    this.ctx.browser.machineBrowsers().catch((err) => this.onLoadError(err, { stopsProject: false }))

    const packageManagerUsed = this.getPackageManagerUsed(projectRoot)

    this.ctx.update((s) => {
      s.currentProject = projectRoot
      // destroy swallows the watcher's close errors, so it can't reject
      void s.currentProjectGitInfo?.destroy()
      s.currentProjectGitInfo = new GitDataSource({
        isRunMode: this.ctx.isRunMode,
        projectRoot,
        onError: this.ctx.onError,
        onBranchChange: () => {
          this.ctx.emitter.branchChange()
        },
        onGitInfoChange: (specPaths) => {
          this.ctx.emitter.gitInfoChange(specPaths)
        },
        onGitLogChange: async (shas) => {
          await this.ctx.relevantRuns.checkRelevantRuns(shas)
        },
      })

      s.eventCollectorSource?.destroy()
      if (this.ctx.isOpenMode) {
        s.eventCollectorSource = new EventCollectorSource(this.ctx)
      }

      s.diagnostics = { error: null, warnings: [] }
      s.packageManager = packageManagerUsed
    })

    this.ctx.clearLoadError()

    if (this.readyToInitialize(this._projectRoot)) {
      this._configManager.initializeConfig().catch(this.onLoadError)
    }
  }

  /**
   * When we set the current project, we need to cleanup the
   * previous project that might have existed. We use this as the
   * single location we should use to set the `projectRoot`, because
   * we can call it from legacy code and it'll be a no-op if the `projectRoot`
   * is already the same, otherwise it'll do the necessary cleanup
   */
  async setCurrentProject (projectRoot: string) {
    if (this._projectRoot === projectRoot) {
      return
    }

    await this.resetInternalState()

    this._setCurrentProject(projectRoot)
  }

  /**
   * Handles pre-initialization checks. These will display warnings or throw with errors if catastrophic.
   *
   * @param projectRoot the project's root
   * @returns true if we can initialize and false if not
   */
  private readyToInitialize (projectRoot: string): boolean {
    // This calls a lot of methods that are necessary to check config-wise upfront
    this.refreshMetaState()
    this.configFileWarningCheck()

    return this.metaState.hasValidConfigFile
  }

  get runModeExitEarly () {
    return this._runModeExitEarly
  }

  set runModeExitEarly (val: ((err: Error) => void) | undefined) {
    this._runModeExitEarly = val
  }

  /**
   * Sets, but doesn't load the current testing type. This is useful
   * for tests when we don't want to kick off node events
   */
  setCurrentTestingType (testingType: TestingType | null) {
    this.ctx.update((d) => {
      d.currentTestingType = testingType
      d.wizard.chosenBundler = null
      d.wizard.chosenFramework = null
      if (testingType) {
        d.diagnostics = {
          error: null,
          warnings: [],
        }
      }
    })

    this._currentTestingType = testingType

    assert(this._configManager, 'Cannot set a testing type without a config manager')
    this._configManager.setTestingType(testingType)
  }

  /**
   * Setting the testing type should automatically handle cleanup of existing
   * processes and load the config / initialize the plugin process associated
   * with the chosen testing type.
   */
  setAndLoadCurrentTestingType (testingType: TestingType | null) {
    this.ctx.update((d) => {
      d.currentTestingType = testingType
      d.wizard.chosenBundler = null
      d.wizard.chosenFramework = null
    })

    if (this._currentTestingType === testingType) {
      return
    }

    this._initializedProject = undefined
    this._currentTestingType = testingType

    assert(this._configManager, 'Cannot set a testing type without a config manager')
    this._configManager.setTestingType(testingType)

    if (!testingType) {
      return
    }

    if (this.ctx.isRunMode && this.loadedConfigFile && !this.isTestingTypeConfigured(testingType)) {
      return this.ctx.onError(getError('TESTING_TYPE_NOT_CONFIGURED', testingType))
    }

    if (this.ctx.isRunMode || (this.isTestingTypeConfigured(testingType) && !(this.ctx.coreData.forceReconfigureProject && this.ctx.coreData.forceReconfigureProject[testingType]))) {
      this._configManager.loadTestingType()
    }
  }

  private async resetInternalState () {
    // Drop our reference to any in-flight refresh chain — its config manager
    // is about to be destroyed, so the new project shouldn't be handed the
    // old (doomed) promise from the `_activeLifecycleRefresh` guard. The old
    // chain is left to settle and its `finally` will no-op since the slot
    // is null.
    this._activeLifecycleRefresh = null
    this._isLifecycleRefreshQueued = false

    if (this._configManager) {
      await this._configManager.destroy()
      this._configManager = undefined
    }

    await this.ctx.coreData.currentProjectGitInfo?.destroy()
    await this.ctx.project.destroy()
    await this.ctx.coreData.eventCollectorSource?.destroy()
    this._currentTestingType = null
    this._cachedInitialConfig = undefined
    this._cachedFullConfig = undefined
  }

  /**
   * Equivalent to the legacy "config.get()",
   * this sources the config from the various config sources
   */
  async getFullInitialConfig (options: Partial<AllModeOptions> = this.ctx.modeOptions, withBrowsers = true): Promise<FullConfig> {
    assert(this._configManager, 'Cannot get full config without a config manager')

    return this._configManager.getFullInitialConfig(options, withBrowsers)
  }

  async getConfigFileContents () {
    assert(this._configManager, 'Cannot get config file contents without a config manager')

    return this._configManager.getConfigFileContents()
  }

  async reinitializeCypress () {
    resetPluginHandlers()
    await this.resetInternalState()
  }

  registerEvent (event: string, callback: (...args: any[]) => any) {
    return this._eventRegistrar.registerEvent(event, callback)
  }

  hasNodeEvent (eventName: string) {
    return this._eventRegistrar.hasNodeEvent(eventName)
  }

  executeNodeEvent (event: string, args: any[]) {
    return this._eventRegistrar.executeNodeEvent(event, args)
  }

  /**
   * Find all information about the project we need to know to prompt different
   * onboarding screens, suggestions in the onboarding wizard, etc.
   */
  refreshMetaState (): ProjectMetaState {
    const configFile = this.ctx.modeOptions.configFile
    const metaState: ProjectMetaState = {
      ...PROJECT_META_STATE,
      hasCypressEnvFile: fs.existsSync(this._pathToFile('cypress.env.json')),
    }

    try {
      // eslint-disable-next-line no-restricted-syntax -- the constructor reaches this through _setCurrentProject and can't await
      const pkgJson = this.ctx.fs.readJsonSync(this._pathToFile('package.json'))

      if (pkgJson.type === 'module') {
        metaState.isProjectUsingESModules = true
      }

      metaState.isUsingTypeScript = detectLanguage({
        projectRoot: this.projectRoot,
        customConfigFile: configFile,
        pkgJson,
      }) === 'ts'
    } catch {
      // No need to handle
    }

    if (configFile) {
      metaState.hasSpecifiedConfigViaCLI = this._pathToFile(configFile)

      this.setConfigFilePath(configFile)
      if (fs.existsSync(this.configFilePath)) {
        metaState.hasValidConfigFile = true
      }

      this._projectMetaState = metaState

      return metaState
    }

    let configFilePathSet = false

    metaState.allFoundConfigFiles = []

    for (const fileName of POTENTIAL_CONFIG_FILES) {
      const filePath = this._pathToFile(fileName)
      const fileExists = fs.existsSync(filePath)

      if (fileExists) {
        // We'll collect all the found config files.
        // If we found more than one, this list will be used in an error message.
        metaState.allFoundConfigFiles.push(fileName)

        // We've found our first config file! We'll continue looping to make sure there's
        // only one. Looping over all config files is done so we can provide rich errors and warnings.
        if (!configFilePathSet) {
          metaState.hasValidConfigFile = true
          this.setConfigFilePath(fileName)
          configFilePathSet = true
        }
      }
    }

    // We finished looping through all of the possible config files
    // And we *still* didn't find anything. Set the configFilePath to JS or TS.
    if (!configFilePathSet) {
      this.setConfigFilePath(`cypress.config.${metaState.isUsingTypeScript ? 'ts' : 'js'}`)
    }

    this._projectMetaState = metaState

    return metaState
  }

  private _pathToFile (file: string) {
    return path.isAbsolute(file) ? file : path.join(this.projectRoot, file)
  }

  async destroy () {
    await this.resetInternalState()
  }

  isTestingTypeConfigured (testingType: TestingType): boolean {
    const config = this.loadedConfigFile

    if (!config) {
      return false
    }

    if (!_.has(config, testingType)) {
      return false
    }

    if (testingType === 'component') {
      return Boolean(config.component?.devServer)
    }

    return true
  }

  async initializeOpenMode (testingType: TestingType | null) {
    if (this._projectRoot && testingType && await this.waitForInitializeSuccess()) {
      this.setAndLoadCurrentTestingType(testingType)

      await this.initializeProjectSetup(testingType)
    }
  }

  /**
   * Prepare the setup process for a project if one exists, otherwise complete setup
   *
   * @param testingType
   * @returns
   */
  async initializeProjectSetup (testingType: TestingType) {
    if (this.isTestingTypeConfigured(testingType)) {
      return
    }

    if (testingType === 'e2e') {
      // E2E doesn't have a wizard, so if we have a testing type on load we just create/update their cypress.config.js.
      await this.ctx.actions.wizard.scaffoldTestingType()
      await this.completeE2ESetupUnattended()
    } else if (testingType === 'component') {
      await this.ctx.actions.wizard.detectFrameworks()
      await this.ctx.actions.wizard.initialize()
      this.reportComponentSetupForHeadless()
    }
  }

  /**
   * Component testing is set up through choices in the Launchpad's wizard, which a `--headless`
   * session keeps hidden, so the session cannot start
   */
  private reportComponentSetupForHeadless () {
    const { project, testingType } = this.ctx.modeOptions

    if (!this.ctx.isHeadless || !project || testingType !== 'component') {
      return
    }

    const message = 'Cypress could not start component testing for this project on its own, because it is not set up yet. Set it up by running `cypress open --component` without `--headless`, then start Cypress again.'

    logError(message)
    this.ctx.reportLoadError(message, 'setup')
  }

  /**
   * The Launchpad's Continue button is what loads the new config after the e2e scaffold, so
   * without it the project never starts. An unattended session has no one to press it, so it
   * continues on its own, unless a file needs a person to merge changes into it.
   */
  private async completeE2ESetupUnattended () {
    const { project, testingType } = this.ctx.modeOptions
    const scaffolded = this.ctx.coreData.scaffoldedFiles

    if (!this.isUnattended || !project || testingType !== 'e2e' || !scaffolded) {
      return
    }

    const relativePaths = (statuses: string[]) => {
      return scaffolded
      .filter((scaffoldedFile) => statuses.includes(scaffoldedFile.status))
      .map((scaffoldedFile) => path.relative(this.projectRoot, scaffoldedFile.file.absolute))
    }

    const needsAPerson = relativePaths(['changes', 'error'])

    if (needsAPerson.length) {
      const message = `Cypress could not finish setting up e2e testing for this project on its own, because these files need changes made by hand: ${needsAPerson.join(', ')}. Make the changes, then start Cypress again.`

      logError(message)
      this.ctx.reportLoadError(message, 'setup')

      return
    }

    const created = relativePaths(['valid'])

    if (created.length) {
      // eslint-disable-next-line no-console -- a success notice, so not stderr, where an unattended caller reads it as a failure
      console.log(`Cypress set up e2e testing for this project by creating or updating: ${created.join(', ')}. Review these files and commit them.`)
    }

    // A config that fails to load after the scaffold is reported like any other load error. Nothing
    // above this awaits the result, so a rejection would be unhandled in the main process.
    await this.ctx.actions.wizard.completeSetup().catch(this.onLoadError)
  }

  async initializeRunMode (testingType: TestingType | null) {
    this._pendingInitialize = Promise.withResolvers()

    if (await this.waitForInitializeSuccess()) {
      if (!this.metaState.hasValidConfigFile) {
        return this.ctx.onError(getError('NO_DEFAULT_CONFIG_FILE_FOUND', this.projectRoot))
      }

      const span = telemetry.startSpan({ name: 'dataContext:setAndLoadCurrentTestingType' })

      span?.setAttributes({ testingType: testingType ? testingType : 'undefined' })

      if (testingType) {
        this.setAndLoadCurrentTestingType(testingType)
      } else {
        this.setAndLoadCurrentTestingType('e2e')
      }
    }

    return this._pendingInitialize.promise.finally(() => {
      telemetry.getSpan('dataContext:setAndLoadCurrentTestingType')?.end()
      this._pendingInitialize = undefined
    })
  }

  private configFileWarningCheck () {
    // Only if they've explicitly specified a config file path do we error, otherwise they'll go through onboarding
    if (!this.metaState.hasValidConfigFile && this.metaState.hasSpecifiedConfigViaCLI !== false && this.ctx.isRunMode) {
      this.onLoadError(getError('CONFIG_FILE_NOT_FOUND', path.basename(this.metaState.hasSpecifiedConfigViaCLI), path.dirname(this.metaState.hasSpecifiedConfigViaCLI)))
    }

    if (this.metaState.allFoundConfigFiles.length > 1) {
      this.onLoadError(getError('CONFIG_FILES_LANGUAGE_CONFLICT', this.projectRoot, this.metaState.allFoundConfigFiles), { stopsProject: false })
    }
  }

  /**
   * When there is an error during any part of the lifecycle
   * initiation, we pass it through here. This allows us to intercept
   * centrally in the e2e tests, as well as notify the "pending initialization"
   * for run mode.
   *
   * An error that leaves the project running, such as two config files of different languages,
   * is not reported to `cypress tap status`, which would otherwise tell a poller to give up
   * on a start that is going to succeed.
   */
  onLoadError = (err: CypressError, { stopsProject = true }: { stopsProject?: boolean } = {}) => {
    if (this.ctx.isRunMode && this._pendingInitialize) {
      this._pendingInitialize.reject(err)
    } else {
      this.ctx.onError(err, 'Cypress configuration error')

      if (stopsProject) {
        this.ctx.reportLoadError(err)
      }
    }
  }

  mainProcessWillDisconnect (): Promise<void> {
    if (!this._configManager) {
      return Promise.resolve()
    }

    return this._configManager.mainProcessWillDisconnect()
  }
}
