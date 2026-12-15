import Bluebird from 'bluebird'
import debugModule from 'debug'
import assert from 'assert'
import _ from 'lodash'
import os from 'os'
import path from 'path'
import * as extension from '@packages/extension'
import mime from 'mime'
import { launch } from '@packages/launcher'

import * as appData from '../util/app_data'
import { fs } from '../util/fs'
import { CdpAutomation, screencastOpts } from './cdp-protocol/cdp_automation'
import * as protocol from './protocol'
import utils from './utils'
import * as errors from '../errors'
import { BrowserCriClient } from './browser-cri-client'
import type { BrowserExit } from './browser-cri-client'
import type { Browser, BrowserInstance, GracefulShutdownOptions } from './types'
import type { CriClient } from './cdp-protocol/cri-client'
import type { Automation } from '../automation'
import memory from './memory'

import type { BrowserLaunchOpts, BrowserNewTabOpts, ProtocolManagerShape, CyPromptManagerShape, StudioManagerShape, RunModeVideoApi } from '@packages/types'
import type { CDPSocketServer } from '@packages/socket'
import type { Protocol } from 'devtools-protocol'
import { DEFAULT_CHROME_FLAGS } from '../util/chromium_flags'

const debug = debugModule('cypress:server:browsers:chrome')

const LOAD_EXTENSION = '--load-extension='

const CHROME_PREFERENCE_PATHS = {
  default: path.join('Default', 'Preferences'),
  defaultSecure: path.join('Default', 'Secure Preferences'),
  localState: 'Local State',
}

type ChromePreferences = {
  default: object
  defaultSecure: object
  localState: object
}

const pathToExtension = extension.getPathToV3Extension()

let browserCriClient: BrowserCriClient | undefined

// Outlives each spec's CdpAutomation, so the reset that runs when the next
// spec's tab opens can clear the origins the previous spec's tab requested.
const storageOrigins = new Set<string>()

// Generates default Chrome preferences that Cypress applies to all Chrome instances
const _getDefaultChromePreferences = (): ChromePreferences => {
  return {
    default: {
      autofill: {
        profile_enabled: false, // Disable Chrome's "Save address" pop up
        credit_card_enabled: false, // Disable Chrome's "Save card" pop up
      },
      profile: {
        // Disable Chrome's "Change your password" pop up, which Chrome shows when a
        // password entered on a page appears in a known data breach. Shared test
        // credentials trigger it, and it covers the AUT until dismissed by hand.
        password_manager_leak_detection: false,
      },
      // Chrome 138+ gates the "Translate this page?" bubble on this pref alone.
      translate: {
        enabled: false,
      },
      // Stops HTTPS-First balanced mode from upgrading http:// navigations to https://, which strands the runner on the wrong origin.
      https_first_balanced_mode_enabled: false,
    },
    defaultSecure: {},
    localState: {
      browser: {
        // Hide security warnings when potentially dangerous command-line flags are used.
        command_line_flag_security_warnings_enabled: false,
        // Setting the policy controls the presentation of promotional content,
        // including the welcome pages that help users sign in to Google Chrome, set
        // Google Chrome as users' default browser, or otherwise inform them of product features.
        promotions_enabled: false,
      },
    },
  }
}

/**
 * Reads all known preference files (CHROME_PREFERENCE_PATHS) from disk and return
 * @param userDir
 */
const _getChromePreferences = (userDir: string): Promise<ChromePreferences> => {
  // skip reading the preferences if requested by the user,
  // typically used when the AUT encrypts the user data dir, causing relaunches of the browser not to work
  // see https://github.com/cypress-io/cypress/issues/29330
  if (process.env.IGNORE_CHROME_PREFERENCES) {
    debug('ignoring chrome preferences: not reading from chrome preference files')

    return Promise.resolve(_.mapValues(CHROME_PREFERENCE_PATHS, () => ({})))
  }

  debug('reading chrome preferences... %o', { userDir, CHROME_PREFERENCE_PATHS })

  return Bluebird.props(_.mapValues(CHROME_PREFERENCE_PATHS, (prefPath) => {
    return fs.readJson(path.join(userDir, prefPath))
    .catch((err) => {
      // return empty obj if it doesn't exist
      if (err.code === 'ENOENT') {
        return {}
      }

      throw err
    })
  }))
}

// Reads raw preferences from disk and merges them with defaults
const _getChromePreferencesWithDefaults = async (userDir: string): Promise<ChromePreferences> => {
  const existingPrefs = await _getChromePreferences(userDir)

  // Merge default preferences with existing preferences
  const defaultPrefs = module.exports._getDefaultChromePreferences()

  return _mergeChromePreferences(defaultPrefs, existingPrefs)
}

const _mergeChromePreferences = (originalPrefs: ChromePreferences, newPrefs: ChromePreferences): ChromePreferences => {
  return _.mapValues(CHROME_PREFERENCE_PATHS, (_v, prefPath) => {
    const original = _.cloneDeep(originalPrefs[prefPath])

    if (!newPrefs[prefPath]) {
      return original
    }

    const deletions: any[] = []

    _.mergeWith(original, newPrefs[prefPath], (_objValue, newValue, key, obj) => {
      if (newValue == null) {
        // setting a key to null should remove it
        deletions.push([obj, key])
      }
    })

    deletions.forEach(([obj, key]) => {
      delete obj[key]
    })

    return original
  })
}

/**
 * Removes `extensions.theme` from a profile when it points at the browser theme
 * that Cypress 16.3.0 and earlier loaded, so the browser draws its default frame.
 * The `cypress open` profile is reused across Cypress versions, and the browser
 * keeps drawing a saved theme for as long as its folder exists, such as in an
 * older Cypress version still in the cache.
 */
const _removeCypressTheme = (prefs: ChromePreferences): ChromePreferences => {
  const pack = _.get(prefs, ['default', 'extensions', 'theme', 'pack'])

  if (typeof pack !== 'string' || !pack.replaceAll('\\', '/').endsWith('/packages/extension/theme')) {
    return prefs
  }

  debug('removing the Cypress browser theme from the profile: %s', pack)

  return _mergeChromePreferences(prefs, {
    default: { extensions: { theme: null } },
    defaultSecure: {},
    localState: {},
  })
}

const _writeChromePreferences = (userDir: string, originalPrefs: ChromePreferences, newPrefs: ChromePreferences): Promise<void> => {
  // skip writing the preferences if requested by the user,
  // typically used when the AUT encrypts the user data dir, causing relaunches of the browser not to work
  // see https://github.com/cypress-io/cypress/issues/29330
  if (process.env.IGNORE_CHROME_PREFERENCES) {
    debug('ignoring chrome preferences: not writing to preference files')

    return Promise.resolve()
  }

  return Bluebird.map(_.keys(originalPrefs), (key) => {
    const originalJson = originalPrefs[key]
    const newJson = newPrefs[key]

    if (!newJson || _.isEqual(originalJson, newJson)) {
      debug('skipping writing preferences for %s: no changes detected', key)

      return
    }

    const prefPath = path.join(userDir, CHROME_PREFERENCE_PATHS[key])

    debug('writing Chrome preferences to %s: %o', prefPath, newJson)

    return fs.outputJson(prefPath, newJson)
  })
  .return()
}

/**
 * Merge the different `--load-extension` arguments into one.
 *
 * @param extPath path to Cypress extension
 * @param args all browser args
 * @param browser the current browser being launched
 * @returns the modified list of arguments
 */
const _normalizeArgExtensions = function (extPath, args, pluginExtensions, browser: Browser): string[] {
  if (browser.isHeadless) {
    return args
  }

  let userExtensions = []
  const loadExtension = _.find(args, (arg) => {
    return arg.includes(LOAD_EXTENSION)
  })

  if (loadExtension || pluginExtensions.length > 0) {
    // @see https://github.com/cypress-io/cypress/issues/31702
    if (Number(browser.majorVersion) >= 137 && browser.name === 'chrome') {
      errors.warning('CHROME_137_LOAD_EXTENSION_NOT_SUPPORTED')
    }
  }

  if (loadExtension) {
    args = _.without(args, loadExtension)

    // form into array, enabling users to pass multiple extensions
    userExtensions = userExtensions.concat(loadExtension.replace(LOAD_EXTENSION, '').split(','))
  }

  if (pluginExtensions) {
    userExtensions = userExtensions.concat(pluginExtensions)
  }

  const extensions = ([] as any).concat(userExtensions, extPath)

  args.push(LOAD_EXTENSION + _.compact(extensions).join(','))

  return args
}

const DISABLE_FEATURES = '--disable-features='

/**
 * Merge multiple `--disable-features` arguments into one.
 *
 * Cypress disables features in `_getArgs` that the run depends on, and users
 * may add their own via `before:browser:launch`. Chromium only honors the last
 * occurrence of the switch, so the values must be combined: a user-supplied
 * argument otherwise replaces Cypress's list rather than adding to it.
 */
const _normalizeDisableFeatures = function (args: string[]): string[] {
  const featureArgs = args.filter((arg) => arg.startsWith(DISABLE_FEATURES))

  if (featureArgs.length <= 1) {
    return args
  }

  const features = _.uniq(
    featureArgs
    .flatMap((arg) => arg.slice(DISABLE_FEATURES.length).split(','))
    .filter(Boolean),
  )

  const rest = args.filter((arg) => !arg.startsWith(DISABLE_FEATURES))

  if (!features.length) {
    return rest
  }

  return rest.concat(`${DISABLE_FEATURES}${features.join(',')}`)
}

const HOST_RESOLVER_RULES = '--host-resolver-rules='

/**
 * Merge multiple `--host-resolver-rules` arguments into one.
 *
 * Cypress pushes its own rules in `_getArgs` (translated from `hosts` when the
 * MITM proxy is disabled) and users may add their own via
 * `before:browser:launch`. Chromium only honors the last occurrence of the
 * switch, so the values must be combined. Within the merged value the first
 * matching rule wins, so later (user-supplied) arguments are placed first to
 * let them override the rules derived from `hosts`.
 */
const _normalizeHostResolverRules = function (args: string[]): string[] {
  const ruleArgs = args.filter((arg) => arg.startsWith(HOST_RESOLVER_RULES))

  if (ruleArgs.length <= 1) {
    return args
  }

  // Empty values are dropped rather than merged — Chromium only honors the
  // last occurrence of the switch, so a trailing empty value would otherwise
  // clear the rules derived from `hosts`.
  const values = ruleArgs
  .map((arg) => arg.slice(HOST_RESOLVER_RULES.length))
  .filter(Boolean)

  const rest = args.filter((arg) => !arg.startsWith(HOST_RESOLVER_RULES))

  if (!values.length) {
    return rest
  }

  return rest.concat(`${HOST_RESOLVER_RULES}${values.reverse().join(',')}`)
}

const PERSISTED_SERVICE_WORKERS_SNAPSHOT_TIMEOUT_MS = 5000

/**
 * Resolves with the http(s) origins of the service worker registrations the
 * profile holds. Chromium answers the first `ServiceWorker.enable` on a page
 * session with one `workerRegistrationUpdated` event listing every stored
 * registration, so this must subscribe before that enable is sent.
 */
const _collectPersistedServiceWorkerOrigins = (pageCriClient: CriClient): Promise<string[]> => {
  return new Promise((resolve) => {
    const finish = (origins: string[]) => {
      clearTimeout(timeout)
      pageCriClient.off('ServiceWorker.workerRegistrationUpdated', onSnapshot)
      resolve(origins)
    }

    // deleted registrations count too: their caches outlive them
    const onSnapshot = ({ registrations }: Protocol.ServiceWorker.WorkerRegistrationUpdatedEvent) => {
      const origins = registrations
      .map((registration) => new URL(registration.scopeURL))
      .filter(({ protocol }) => protocol === 'http:' || protocol === 'https:')
      .map(({ origin }) => origin)

      finish(origins)
    }

    // the snapshot arrives once per session, so never let a missing one hold up the launch
    const timeout = setTimeout(() => {
      debug('no service worker registration snapshot after %dms, clearing only the runner origin', PERSISTED_SERVICE_WORKERS_SNAPSHOT_TIMEOUT_MS)
      finish([])
    }, PERSISTED_SERVICE_WORKERS_SNAPSHOT_TIMEOUT_MS)

    pageCriClient.on('ServiceWorker.workerRegistrationUpdated', onSnapshot)
  })
}

// we now store the extension in each browser profile
const _removeRootExtension = () => {
  return fs
  .removeAsync(appData.path('extensions'))
  .catchReturn(null)
} // noop if doesn't exist fails for any reason

// Site data a page can read back, under the profile's Default directory
const PERSISTED_WEB_STORAGE_PATHS = [
  'Cookies',
  'Cookies-journal',
  // where Chrome moves the cookie database once its network service is sandboxed
  path.join('Network', 'Cookies'),
  path.join('Network', 'Cookies-journal'),
  'IndexedDB',
  'InterestGroups',
  'InterestGroups-journal',
  'InterestGroups-wal',
  'Local Storage',
  'Session Storage',
  'SharedStorage',
  'SharedStorage-journal',
  'SharedStorage-wal',
  'WebStorage',
]

// CDP can only clear storage one named origin at a time, so the open-mode
// profile's leftovers from earlier sessions are deleted before Chrome starts.
const _removePersistedWebStorage = async (userDir: string): Promise<void> => {
  await Promise.all(PERSISTED_WEB_STORAGE_PATHS.map(async (storagePath) => {
    try {
      // retries give a Chrome that is still exiting time to release its files on Windows
      await fs.promises.rm(path.join(userDir, 'Default', storagePath), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    } catch (err) {
      // a file another process still holds open must not block the launch
      debug('could not remove %s from the profile: %o', storagePath, err)
    }
  }))
}

// https://github.com/cypress-io/cypress/issues/2048
const _disableRestorePagesPrompt = function (userDir) {
  if (process.env.IGNORE_CHROME_PREFERENCES) {
    return Promise.resolve()
  }

  const prefsPath = path.join(userDir, 'Default', 'Preferences')

  return fs.readJson(prefsPath)
  .then((preferences) => {
    const profile = preferences.profile

    if (profile) {
      if ((profile['exit_type'] !== 'Normal') || (profile['exited_cleanly'] !== true)) {
        debug('cleaning up unclean exit status')

        profile['exit_type'] = 'Normal'
        profile['exited_cleanly'] = true

        return fs.outputJson(prefsPath, preferences)
      }
    }

    return
  })
  .catch((err) => {
    debug('error reading or writing the preferences file %s: %o', prefsPath, err)
  })
}

async function _recordVideo (cdpAutomation: CdpAutomation, videoOptions: RunModeVideoApi) {
  const { writeVideoFrame } = await videoOptions.useFfmpegVideoController({
    flushFrames: (write) => cdpAutomation.writeCurrentVideoFrame(write),
  })

  await cdpAutomation.startVideoRecording(writeVideoFrame, screencastOpts())
}

// a utility function that navigates to the given URL
// once Chrome remote interface client is passed to it.
const _navigateUsingCRI = async function (client, url) {
  assert(_.isString(url) && url.match(/^https?:\/\/.*$/), `missing url to navigate to: ${url}`)
  assert(client, 'could not get CRI client')
  debug('received CRI client')
  debug('navigating to page %s', url)

  // when opening the blank page and trying to navigate
  // the focus gets lost. Restore it and then navigate.
  await client.send('Page.bringToFront')
  await client.send('Page.navigate', { url })
}

const _handleDownloads = async function (client, downloadsFolder: string, automation) {
  client.on('Page.downloadWillBegin', (data) => {
    const downloadItem: { id: string, url: string, filePath?: string, mime?: string | null } = {
      id: data.guid,
      url: data.url,
    }

    const filename = data.suggestedFilename

    if (filename) {
      downloadItem.filePath = path.join(downloadsFolder, data.suggestedFilename)
      downloadItem.mime = mime.getType(data.suggestedFilename)
    }

    automation.push('create:download', downloadItem)
  })

  client.on('Page.downloadProgress', (data) => {
    if (data.state === 'completed') {
      automation.push('complete:download', {
        id: data.guid,
      })
    }

    if (data.state === 'canceled') {
      automation.push('canceled:download', {
        id: data.guid,
      })
    }
  })

  await client.send('Page.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: downloadsFolder,
  })
}

let onReconnect: (client: CriClient) => Promise<void> = async () => undefined

const _setAutomation = async (client: CriClient, automation: Automation, resetBrowserTargets: (shouldKeepTabOpen: boolean) => Promise<void>, options: BrowserLaunchOpts, browser: Browser) => {
  // A headless browser runs without the extension, so asking it to activate the tab only waits out a
  // timeout before every screenshot. `cypress open --headless` is headless without being run mode.
  const bringsPageToFront = options.isTextTerminal || browser.isHeadless
  const cdpAutomation = await CdpAutomation.create(client.send, client.on, client.off, resetBrowserTargets, automation, options.protocolManager, true, bringsPageToFront, storageOrigins)

  cdpAutomation.useRemoteTabs(() => {
    return Array.from(browserCriClient?.extraTargetClients ?? [], ([targetId, { client: tabClient }]) => {
      return {
        targetId,
        send: (command, params) => tabClient.send(command, params),
        on: (event, cb) => tabClient.on(event, cb),
      }
    })
  })

  if (options.remoteAutScript) {
    await cdpAutomation.addRemoteAutScript(options.remoteAutScript)
  }

  automation.use(cdpAutomation)

  return cdpAutomation
}

export = {
  //
  // tip:
  //   by adding utility functions that start with "_"
  //   as methods here we can easily stub them from our unit tests
  //

  _normalizeArgExtensions,

  _normalizeHostResolverRules,

  _normalizeDisableFeatures,

  _removeRootExtension,

  _recordVideo,

  _navigateUsingCRI,

  _handleDownloads,

  _setAutomation,

  _getChromePreferences,

  _getChromePreferencesWithDefaults,

  _getDefaultChromePreferences,

  _mergeChromePreferences,

  _writeChromePreferences,

  _getBrowserCriClient () {
    return browserCriClient
  },

  async _writeExtension (browser: Browser, options: BrowserLaunchOpts) {
    if (browser.isHeadless) {
      debug('chrome is running headlessly, not installing extension')

      return
    }

    const extensionDest = utils.getExtensionDir(browser, options.isTextTerminal)

    // copy the extension src to the extension dist
    await utils.copyExtension(pathToExtension, extensionDest)

    return extensionDest
  },

  _getArgs (browser: Browser, options: BrowserLaunchOpts, port: string) {
    const args = ([] as string[]).concat(DEFAULT_CHROME_FLAGS)

    if (os.platform() === 'linux') {
      args.push('--disable-gpu')
      args.push('--no-sandbox')
    }

    const ua = options.userAgent

    if (ua) {
      args.push(`--user-agent=${ua}`)
    }

    const ps = options.proxyServer

    if (ps) {
      args.push(`--proxy-server=${ps}`)
    }

    // With the MITM proxy disabled the browser performs origin fetches itself,
    // so the Node-side DNS remap (evil-dns) can't honor `hosts` — translate it
    // into Chromium resolver rules at launch instead.
    if (!_.isEmpty(options.hosts)) {
      const rules = _.map(options.hosts, (ip, host) => {
        // Chromium parses the replacement's last `:` as an optional port, so
        // IPv6 literals must be bracketed.
        const replacement = ip.includes(':') && !ip.startsWith('[') ? `[${ip}]` : ip

        return `MAP ${host} ${replacement}`
      }).join(',')

      args.push(`${HOST_RESOLVER_RULES}${rules}`)
    }

    // Pushed after the `hosts` rules so that the merge in `_normalizeHostResolverRules`
    // orders these first and they win for an origin that appears in both. The bridge
    // resolves the real address itself, so a `hosts` entry for that origin still applies.
    if (options.mtlsHostResolverRules) {
      args.push(`${HOST_RESOLVER_RULES}${options.mtlsHostResolverRules}`)
    }

    // Blink's cache-aware font loading hard-fails uncached @font-face loads
    // (net::ERR_FAILED) when a CDP Fetch response-stage pause is attached,
    // which the CDP transport always enables (crbug.com/1196004). Web fonts do
    // not load at all on the browser (CDP) network path unless this flag stays —
    // do not remove it.
    // These features are launch-time-only: connectToExisting attaches to an
    // already-running browser and inherits the flags of whatever launched it.
    if (options.useBrowserNetworkInterception) {
      // On the browser (CDP) network path the browser makes origin fetches itself. The
      // blanket `--ignore-certificate-errors` stays so an untrusted cert still loads, but
      // Chrome treats such a connection as a clicked-through warning and never disk-caches
      // from it. Declaring a cert in `trustedCertificates` adds its SPKI fingerprint here,
      // which Chrome honors over the blanket flag: the connection is genuinely trusted, so
      // the origin's assets cache normally.
      const fingerprints = options.trustedCertificateFingerprints ?? []

      if (fingerprints.length) {
        args.push(`--ignore-certificate-errors-spki-list=${fingerprints.join(',')}`)
      }

      const disableFeaturesIndex = args.findIndex((arg) => arg.startsWith(DISABLE_FEATURES))

      // ServiceWorkerAutoPreload serves navigations that cold-start a service
      // worker from a browser-issued request no CDP session can pause
      // https://github.com/cypress-io/cypress/issues/34709
      const features = 'WebFontsCacheAwareTimeoutAdaption,ServiceWorkerAutoPreload'

      if (disableFeaturesIndex === -1) {
        args.push(`${DISABLE_FEATURES}${features}`)
      } else {
        args[disableFeaturesIndex] += `,${features}`
      }
    }

    // The experimental driver sandboxes the AUT frame, and Chrome 158+ blocks el.focus()
    // without user activation in sandboxed frames and every frame nested in them
    if (options.experimentalDriver) {
      const disableFeaturesIndex = args.findIndex((arg) => arg.startsWith(DISABLE_FEATURES))

      if (disableFeaturesIndex === -1) {
        args.push(`${DISABLE_FEATURES}BlockingFocusWithoutUserActivation`)
      } else {
        args[disableFeaturesIndex] += ',BlockingFocusWithoutUserActivation'
      }
    }

    if (options.chromeWebSecurity === false) {
      args.push('--disable-web-security')
      args.push('--allow-running-insecure-content')
    }

    const { isHeadless } = browser

    if (options.proxyBypassList) {
      args.push(`--proxy-bypass-list=${options.proxyBypassList}`)
    }

    if (isHeadless) {
      args.push('--headless=new')

      // set default headless size to 1280x720
      // https://github.com/cypress-io/cypress/issues/6210
      args.push('--window-size=1280,720')

      // set default headless DPR to 1
      // https://github.com/cypress-io/cypress/issues/17375
      args.push('--force-device-scale-factor=1')
    }

    // force ipv4
    // https://github.com/cypress-io/cypress/issues/5912
    args.push(`--remote-debugging-port=${port}`)
    args.push('--remote-debugging-address=127.0.0.1')

    return args
  },

  /**
  * Clear instance state for the chrome instance, this is normally called in on kill or on exit.
  */
  clearInstanceState (options: GracefulShutdownOptions = {}) {
    debug('closing remote interface client', { options })
    // Do nothing on failure here since we're shutting down anyway
    browserCriClient?.close(options.gracefulShutdown).catch(() => {})
    browserCriClient = undefined
  },

  markBrowserCrashed () {
    browserCriClient?.markCrashed()
  },

  async connectProtocolToBrowser (options: { protocolManager?: ProtocolManagerShape }) {
    const browserCriClient = this._getBrowserCriClient()

    if (!browserCriClient?.currentlyAttachedTarget) throw new Error('Missing pageCriClient in connectProtocolToBrowser')

    // Clone the target here so that we separate the protocol client and the main client.
    // This allows us to close the protocol client independently of the main client
    // which we do when we exit out of studio in open mode.
    if (!browserCriClient.currentlyAttachedProtocolTarget) {
      browserCriClient.currentlyAttachedProtocolTarget = await browserCriClient.currentlyAttachedTarget.clone()
    }

    await options.protocolManager?.connectToBrowser(browserCriClient.currentlyAttachedProtocolTarget)
  },

  async connectCyPromptToBrowser (options: { cyPromptManager?: CyPromptManagerShape }) {
    const browserCriClient = this._getBrowserCriClient()

    if (!browserCriClient?.currentlyAttachedTarget) throw new Error('Missing pageCriClient in connectCyPromptToBrowser')

    if (!browserCriClient.currentlyAttachedCyPromptTarget) {
      browserCriClient.currentlyAttachedCyPromptTarget = await browserCriClient.currentlyAttachedTarget.clone()
    }

    await options.cyPromptManager?.connectToBrowser(browserCriClient.currentlyAttachedCyPromptTarget)
  },

  async connectStudioToBrowser (options: { studioManager?: StudioManagerShape }) {
    const browserCriClient = this._getBrowserCriClient()

    if (!browserCriClient?.currentlyAttachedTarget) throw new Error('Missing pageCriClient in connectStudioToBrowser')

    if (!browserCriClient.currentlyAttachedStudioTarget) {
      browserCriClient.currentlyAttachedStudioTarget = await browserCriClient.currentlyAttachedTarget.clone()
    }

    await options.studioManager?.connectToBrowser(browserCriClient.currentlyAttachedStudioTarget)
  },

  async closeProtocolConnection () {
    const browserCriClient = this._getBrowserCriClient()

    if (browserCriClient?.currentlyAttachedProtocolTarget) {
      await browserCriClient.currentlyAttachedProtocolTarget.close()
      browserCriClient.currentlyAttachedProtocolTarget = undefined
    }
  },

  async connectToNewSpec (browser: Browser, options: BrowserNewTabOpts, automation: Automation, socketServer?: CDPSocketServer) {
    debug('connecting to new chrome tab in existing instance with url and debugging port', { url: options.url })

    const browserCriClient = this._getBrowserCriClient()

    if (!browserCriClient) throw new Error('Missing browserCriClient in connectToNewSpec')

    const pageCriClient = browserCriClient.currentlyAttachedTarget

    if (!pageCriClient) throw new Error('Missing pageCriClient in connectToNewSpec')

    if (!options.url) throw new Error('Missing url in connectToNewSpec')

    await this.connectProtocolToBrowser({ protocolManager: options.protocolManager })
    await socketServer?.attachCDPClient(pageCriClient)

    await this.attachListeners(options.url, pageCriClient, automation, options, browser)
  },

  async connectToExisting (browser: Browser, options: BrowserLaunchOpts, automation: Automation, cdpSocketServer?: CDPSocketServer) {
    const port = await protocol.getRemoteDebuggingPort()

    debug('connecting to existing chrome instance with url and debugging port', { url: options.url, port })
    if (!options.onError) throw new Error('Missing onError in connectToExisting')

    // this runs once per spec, and the client from the previous spec still holds
    // an open websocket to the same browser. Nothing else closes it. Awaited so
    // its close, which clears the session's CDP url, can't land after the new
    // connection sets its own; the reference is left in place until the new
    // client replaces it so the getter doesn't see undefined mid-connect.
    if (browserCriClient) {
      try {
        await browserCriClient.close(true)
      } catch (e) {
        debug('error closing the previous browser cri client: %o', e)
      }
    }

    browserCriClient = await BrowserCriClient.create({
      hosts: ['127.0.0.1'],
      port,
      browserName: browser.displayName,
      onAsynchronousError: options.onError,
      onReconnect,
      fullyManageTabs: false,
      onServiceWorkerClientEvent: automation.onServiceWorkerClientEvent,
    })

    if (!options.url) throw new Error('Missing url in connectToExisting')

    const pageCriClient = await browserCriClient.attachToTargetUrl(options.url)

    await cdpSocketServer?.attachCDPClient(pageCriClient)

    const cdpAutomation = await this._setAutomation(pageCriClient, automation, browserCriClient.resetBrowserTargets, options, browser)

    // Cy-in-cy relaunches via connectToExisting (not attachListeners), so CDP
    // Fetch must be wired here on the browser (CDP) network path. The page is
    // already loaded — enable Page, listen for future frame changes, and seed
    // the frame tree so isAUTFrame works before any new frameAttached events.
    if (options.useBrowserNetworkInterception) {
      await pageCriClient.send('Page.enable')
      cdpAutomation._listenForFrameTreeChanges(pageCriClient)
      await cdpAutomation.seedFrameTree(pageCriClient)
      await options.onPageCriClientReady?.(pageCriClient, cdpAutomation.isAUTFrame, cdpAutomation.onAUTFrameNavigated)
    }
  },

  async attachListeners (url: string, pageCriClient: CriClient, automation: Automation, options: BrowserLaunchOpts | BrowserNewTabOpts, browser: Browser) {
    const browserCriClient = this._getBrowserCriClient()

    // Handle chrome tab crashes.
    debug('attaching crash handler to target ', pageCriClient.targetId)
    pageCriClient.on('Target.targetCrashed', async (event) => {
      debug('target crashed!', event)
      if (event.targetId !== browserCriClient?.currentlyAttachedTarget?.targetId) {
        debug('Target.targetCrashed received for target %s while the currently attached target is %s; event ignored, no sibling CRI clients marked as crashed', event.targetId, browserCriClient?.currentlyAttachedTarget?.targetId)

        return
      }

      // Synchronously mark sibling CRI clients (which share the same targetId)
      // as crashed. Each sibling has its own websocket and its own listener for
      // Target.targetCrashed, but those listeners fire when Chrome happens to
      // deliver the event on that connection — which can be after spec
      // cleanup runs. Without this propagation, the protocol's `afterSpec`
      // hook can call `cdpClient.send` on a crashed page and hang forever.
      browserCriClient.currentlyAttachedProtocolTarget?.markCrashed()
      browserCriClient.currentlyAttachedCyPromptTarget?.markCrashed()
      browserCriClient.currentlyAttachedStudioTarget?.markCrashed()

      const err = errors.get('RENDERER_CRASHED', browser.displayName)

      await memory.endProfiling()

      if (!options.onError) {
        errors.log(err)
        throw new Error('Missing onError in attachListeners')
      }

      options.onError(err)
    })

    if (!browserCriClient) throw new Error('Missing browserCriClient in attachListeners')

    debug('attaching listeners to chrome %o', { url, options })

    const cdpAutomation = await this._setAutomation(pageCriClient, automation, browserCriClient.resetBrowserTargets, options, browser)

    onReconnect = (client: CriClient) => {
      // if the client disconnects (e.g. due to a computer sleeping), update
      // the frame tree on reconnect in cases there were changes while
      // the client was disconnected
      // @ts-expect-error - _updateFrameTree is private to CdpAutomation
      return cdpAutomation._updateFrameTree(client, 'onReconnect')()
    }

    await pageCriClient.send('Page.enable')

    await options['onInitializeNewBrowserTab']?.()

    const persistedServiceWorkerOrigins = options.useBrowserNetworkInterception && options.shouldClearPersistedServiceWorkers
      ? _collectPersistedServiceWorkerOrigins(pageCriClient)
      : undefined

    await Promise.all([
      pageCriClient.send('ServiceWorker.enable'),
      options.videoApi && this._recordVideo(cdpAutomation, options.videoApi),
      this._handleDownloads(pageCriClient, options.downloadsFolder, automation),
      utils.initializeCDP(pageCriClient, automation, options.useBrowserNetworkInterception),
    ])

    if (options.useBrowserNetworkInterception) {
      cdpAutomation._listenForFrameTreeChanges(pageCriClient)
      await options.onPageCriClientReady?.(pageCriClient, cdpAutomation.isAUTFrame, cdpAutomation.onAUTFrameNavigated)

      // A service worker auto-attaches on both the browser-level connection
      // and this page connection; the browser connection defers releasing a
      // paused one until this promise resolves, so it never starts serving
      // navigations before Fetch interception is enabled on its session
      // here (#34674). For a crash-reloaded target, the browser connection
      // instead asks this page connection to re-enable interception outright
      // and holds on that call - a stale confirmation can't be told apart
      // from a fresh one, so this never trusts one that was already on file.
      // Both reassigned on every attachListeners call so they always point
      // at the current page client - connectToNewSpec reuses the same
      // pageCriClient across specs, but resetBrowserTargets can swap in a
      // new one before this runs again.
      browserCriClient.waitForChildTargetInterception = (targetId) => pageCriClient.whenChildTargetHandled(targetId)
      browserCriClient.reenableChildTargetInterception = (targetId) => pageCriClient.reenableChildTargetInterception(targetId)
      pageCriClient.serviceWorkerInstrumentation = options.serviceWorkerInstrumentation

      // The runner document is served on the AUT's origin, so a root-scoped
      // worker the origin registered in an earlier session is entitled to
      // answer for it — and in a persistent open-mode profile it survives to
      // do so before interception can attach. Redundant with
      // reset:browser:state on the connectToNewSpec path, and harmless there.
      // cache_storage goes along because clearing service_workers drops the
      // registration but leaves its caches, which a re-registered worker would
      // serve last session's responses from.
      //
      // Every origin holding a registration is cleared, not just the runner's
      // current one: without a baseUrl, the first cross-origin cy.visit moves
      // the runner onto the AUT's origin. Each origin is cleared by name
      // because clearing every origin at once also reaches the Cypress
      // extension's storage: on the fresh profile `cypress run` launches with,
      // it deletes the extension's service worker registration whenever
      // Chromium has already written it, and the extension stops responding
      // for the rest of the session.
      if (persistedServiceWorkerOrigins) {
        const origins = _.uniq([new URL(url).origin, ...await persistedServiceWorkerOrigins])

        debug('clearing persisted service workers for %o', origins)

        await Promise.all(origins.map((origin) => {
          return pageCriClient.send('Storage.clearDataForOrigin', {
            origin,
            storageTypes: 'service_workers,cache_storage',
          })
        }))
      }

      await this._navigateUsingCRI(pageCriClient, url)
    } else {
      await this._navigateUsingCRI(pageCriClient, url)
      await cdpAutomation._handlePausedRequests(pageCriClient)
      cdpAutomation._listenForFrameTreeChanges(pageCriClient)
    }

    return cdpAutomation
  },

  async open (browser: Browser, url, options: BrowserLaunchOpts, automation: Automation, cdpSocketServer?: CDPSocketServer): Promise<BrowserInstance> {
    const { isTextTerminal } = options

    const userDir = utils.getProfileDir(browser, isTextTerminal)

    // ahead of the before:browser:launch hook, so files the hook adds to the profile survive
    await _removePersistedWebStorage(userDir)

    const [port, rawPreferences] = await Bluebird.all([
      protocol.getRemoteDebuggingPort(),
      _getChromePreferences(userDir),
    ])

    const defaultArgs = this._getArgs(browser, options, String(port))

    const defaultLaunchOptions = utils.getDefaultLaunchOptions({
      preferences: rawPreferences,
      args: defaultArgs,
    })

    const [cacheDir, launchOptions] = await Bluebird.all([
      // ensure that we have a clean cache dir
      // before launching the browser every time
      utils.ensureCleanCache(browser, isTextTerminal),
      utils.executeBeforeBrowserLaunch(browser, defaultLaunchOptions, options),
    ])

    // Merge preferences BEFORE writing them to disk
    // Start with defaults merged with raw preferences
    let finalPreferences = _mergeChromePreferences(module.exports._getDefaultChromePreferences(), rawPreferences)

    if (launchOptions.preferences) {
      finalPreferences = _mergeChromePreferences(finalPreferences, launchOptions.preferences as ChromePreferences)
    }

    // launchOptions.preferences starts as the profile's own preferences, so this runs after merging them
    finalPreferences = _removeCypressTheme(finalPreferences)

    debug('final Chrome preferences to be written: %o', finalPreferences)

    const [extDest] = await Bluebird.all([
      this._writeExtension(
        browser,
        options,
      ),
      _removeRootExtension(),
      _disableRestorePagesPrompt(userDir),
      // Chrome adds a lock file to the user data dir. If we are restarting the run and browser, we need to remove it.
      fs.unlink(path.join(userDir, 'SingletonLock')).catch(() => {}),
      // Write the final merged preferences BEFORE launching the browser
      _writeChromePreferences(userDir, rawPreferences, finalPreferences),
    ])
    // Each merges a switch Chromium honors only once, so what a user adds in
    // before:browser:launch extends Cypress's value instead of replacing it.
    let args = _normalizeArgExtensions(extDest, launchOptions.args, launchOptions.extensions, browser)

    args = _normalizeHostResolverRules(args)
    args = _normalizeDisableFeatures(args)

    // this overrides any previous user-data-dir args
    // by being the last one
    args.push(`--user-data-dir=${userDir}`)
    args.push(`--disk-cache-dir=${cacheDir}`)

    debug('launching in chrome with debugging port %o', { url, args, port })

    // FIRST load the blank page
    // first allows us to connect the remote interface,
    // start video recording and then
    // we will load the actual page
    const launchedBrowser = await launch(browser, 'about:blank', port, args, launchOptions.env) as unknown as BrowserInstance & { browserCriClient: BrowserCriClient }

    assert(launchedBrowser, 'did not get launched browser instance')

    // SECOND connect to the Chrome remote interface
    // and when the connection is ready
    // navigate to the actual url
    if (!options.onError) throw new Error('Missing onError in chrome#open')

    let browserExit: BrowserExit | undefined

    launchedBrowser.once('exit', (code: number | null, signal: NodeJS.Signals | null) => {
      // a launcher that exits 0 may have left the browser running, so keep trying to connect
      if (code !== 0) browserExit = { code, signal }
    })

    browserCriClient = await BrowserCriClient.create({
      hosts: ['127.0.0.1'],
      port,
      browserName: browser.displayName,
      getBrowserExit: () => browserExit,
      onAsynchronousError: options.onError,
      onReconnect,
      protocolManager: options.protocolManager,
      fullyManageTabs: true,
      onServiceWorkerClientEvent: automation.onServiceWorkerClientEvent,
      onExtraTargetCriClientReady: options.onExtraTargetCriClientReady,
    })

    assert(browserCriClient, 'expected Chrome remote interface reference')

    // monkey-patch the .kill method to that the CDP connection is closed
    const originalBrowserKill = launchedBrowser.kill

    launchedBrowser.browserCriClient = browserCriClient

    launchedBrowser.kill = (...args) => {
      this.clearInstanceState({ gracefulShutdown: true })

      debug('closing chrome')

      originalBrowserKill.apply(launchedBrowser, args)
    }

    const pageCriClient = await browserCriClient.attachToTargetUrl('about:blank')

    await cdpSocketServer?.attachCDPClient(pageCriClient)

    await this.attachListeners(url, pageCriClient, automation, options, browser)

    await utils.executeAfterBrowserLaunch(browser, {
      webSocketDebuggerUrl: browserCriClient.getWebSocketDebuggerUrl(),
    })

    // return the launched browser process
    // with additional method to close the remote connection
    return launchedBrowser
  },

  async closeExtraTargets () {
    return browserCriClient?.closeExtraTargets()
  },
}
