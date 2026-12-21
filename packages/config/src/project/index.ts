import _ from 'lodash'
import path from 'path'
import Debug from 'debug'
import deepDiff from 'return-deep-diff'

import type { ConfigValidationFailureInfo, CypressError } from '@packages/errors'
import errors from '@packages/errors'
import type {
  ResolvedFromConfig, TestingType, FullConfig,
} from '@packages/types'

import {
  validate,
  validateNoBreakingConfig,
} from '../browser'
import {
  setPluginResolvedOn,
  mergeDefaults,
  shouldHonorNumTestsKeptInMemory,
  workerFolderName,
} from './utils'
import { setUrls } from '../utils'
import type { GetFilesByGlob } from './types'

export type { GetFilesByGlob }

const debug = Debug('cypress:config:project')

// TODO: any -> SetupFullConfigOptions in data-context/src/data/ProjectConfigManager.ts
export function setupFullConfigWithDefaults (obj: any = {}, getFilesByGlob: GetFilesByGlob): Promise<FullConfig> {
  debug('setting config object %o', obj)
  const { projectRoot, projectName, envFile, options, cliConfig, repoRoot } = obj

  // just force config to be an object so we dont have to do as much
  // work in our tests
  const config = obj.config ?? {}

  debug('config is %o', config)

  // flatten the object's properties into the master config object
  config.envFile = envFile
  config.projectRoot = projectRoot
  config.projectName = projectName
  config.repoRoot = repoRoot

  // @ts-expect-error - mergeDefaults is typed to return Promise<Config>, but it sets resolved and the other FullConfig fields
  return mergeDefaults(config, options, cliConfig, getFilesByGlob)
}

// TODO: update types from data-context/src/data/ProjectLifecycleManager.ts
// updateWithPluginValues(config: FullConfig, modifiedConfig: Partial<Cypress.ConfigOptions>, testingType: TestingType): FullConfig
export function updateWithPluginValues (cfg: FullConfig, modifiedConfig: any, testingType: TestingType): FullConfig {
  // only CYPRESS_INTERNAL_EXPERIMENTAL_DRIVER switches the experimental driver, so setupNodeEvents can't
  modifiedConfig = _.omit(modifiedConfig ?? {}, 'experimentalDriver')

  debug('updateWithPluginValues %o', { cfg, modifiedConfig })

  // make sure every option returned from the plugins file
  // passes our validation functions
  validate(modifiedConfig, (validationResult: ConfigValidationFailureInfo | string) => {
    const configFile = cfg.configFile!

    if (_.isString(validationResult)) {
      return errors.throwErr('CONFIG_VALIDATION_MSG_ERROR', 'configFile', configFile, validationResult)
    }

    return errors.throwErr('CONFIG_VALIDATION_ERROR', 'configFile', configFile, validationResult)
  }, testingType)

  debug('validate that there is no breaking config options added by setupNodeEvents')

  function makeSetupError (cyError: CypressError) {
    cyError.name = `Error running ${testingType}.setupNodeEvents()`

    return cyError
  }

  validateNoBreakingConfig(modifiedConfig, errors.warning, (err, options) => {
    throw makeSetupError(errors.get(err, options))
  }, testingType)

  validateNoBreakingConfig(modifiedConfig[testingType], errors.warning, (err, options) => {
    throw makeSetupError(errors.get(err, {
      ...options,
      name: `${testingType}.${options.name}`,
    }))
  }, testingType)

  const originalResolvedBrowsers = _.cloneDeep(cfg?.resolved?.browsers) ?? {
    value: cfg.browsers,
    from: 'default',
  } as ResolvedFromConfig

  const diffs = deepDiff(cfg, modifiedConfig, true)

  debug('config diffs %o', diffs)

  const userBrowserList = diffs && diffs.browsers && _.cloneDeep(diffs.browsers)

  if (userBrowserList) {
    debug('user browser list %o', userBrowserList)
  }

  // for each override go through
  // and change the resolved values of cfg
  // to point to the plugin
  if (diffs) {
    debug('resolved config before diffs %o', cfg.resolved)
    setPluginResolvedOn(cfg.resolved, diffs)
    debug('resolved config object %o', cfg.resolved)
  }

  const diffsClone = _.cloneDeep(diffs) ?? {}

  // merge cfg into overrides
  const merged = _.defaultsDeep(diffs, cfg) ?? {}

  for (const [key, value] of Object.entries(diffsClone)) {
    if (Array.isArray(value)) {
      merged[key] = _.cloneDeep(value)
    }
  }

  debug('merged config object %o', merged)

  // the above _.defaultsDeep combines arrays,
  // if diffs.browsers = [1] and cfg.browsers = [1, 2]
  // then the merged result merged.browsers = [1, 2]
  // which is NOT what we want
  if (Array.isArray(userBrowserList) && userBrowserList.length) {
    merged.browsers = userBrowserList
    merged.resolved.browsers.value = userBrowserList
  }

  if (modifiedConfig.browsers === null) {
    // null breaks everything when merging lists
    debug('replacing null browsers with original list %o', originalResolvedBrowsers)
    merged.browsers = cfg.browsers
    if (originalResolvedBrowsers) {
      merged.resolved.browsers = originalResolvedBrowsers
    }
  }

  // setupNodeEvents may have returned a non-zero numTestsKeptInMemory, which
  // would otherwise stick after merging. In run mode we force it back to 0
  // (unless explicitly honored via env var) so that snapshots can be captured
  // properly when recording to protocol.
  if (merged.isTextTerminal && !shouldHonorNumTestsKeptInMemory()) {
    merged.numTestsKeptInMemory = 0
  }

  debug('merged plugins config %o', merged)

  const workerFolder = cfg.workerIndex != null ? workerFolderName(cfg.workerIndex) : null
  const pluginDownloadsFolder = diffsClone.downloadsFolder

  // a downloadsFolder from setupNodeEvents would otherwise drop this worker's subfolder
  if (pluginDownloadsFolder && workerFolder && cfg.downloadsFolder && path.basename(cfg.downloadsFolder) === workerFolder
    && path.basename(pluginDownloadsFolder) !== workerFolder) {
    merged.downloadsFolder = path.join(pluginDownloadsFolder, workerFolder)
  }

  // With a fixed port, the server doesn't recompute the urls once it starts,
  // so a baseUrl returned from setupNodeEvents has to be applied here
  return merged.port ? setUrls(merged, testingType) : merged
}
