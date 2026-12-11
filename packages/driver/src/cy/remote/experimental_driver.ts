import _ from 'lodash'
import Promise from 'bluebird'
import type { RemoteAutCall, RemoteDialog, RemoteNavigation, RemoteUncaughtException } from '@packages/types'

import $errUtils from '../../cypress/error_utils'
import $utils from '../../cypress/utils'
import { $Location } from '../../cypress/location'
import type { LocationObject } from '../../cypress/location'
import type { $Cy } from '../../cypress/cy'
import type { ICypress } from '../../cypress'
import type { StateFunc } from '../../cypress/state'
import { isRunnerAbleToCommunicateWithAut } from '../../util/commandAUTCommunication'
import type { Driver } from '../driver/types'
import { callAgent, isRemoteSubject, serializeCallback } from '.'
import { createRemoteClock } from './clock'
import { createRemotePage } from './screenshot_page'
import querying from './commands/querying'
import windowCommands from './commands/window'
import actions from './commands/actions'

const returnedFalse = (result) => result === false

const toHttpOrigin = (url: unknown) => {
  if (typeof url !== 'string') {
    return undefined
  }

  const { protocol, origin } = $Location.create(url)

  return protocol === 'http:' || protocol === 'https:' ? origin : undefined
}

// Reaches the AUT through automation and the agent script the server puts in it, so the AUT can be
// cross-origin to the runner.
export const createExperimentalDriver = (Cypress: ICypress, cy: $Cy, state: StateFunc): Driver => {
  const callAut = (call: RemoteAutCall) => Promise.resolve(Cypress.automation('remote:aut:call', call)).catch(() => {})
  const getAutUrl = () => Promise.resolve(Cypress.automation('get:aut:url', {}))

  cy.resetTimer = () => callAut({ method: 'timers', args: ['reset'] })
  cy.pauseTimers = (shouldPause) => callAut({ method: 'timers', args: ['pause', Boolean(shouldPause)] })

  // cookie commands work through automation whatever the AUT's origin
  cy.retryIfCommandAUTOriginMismatch = (fn) => Promise.try(fn)

  // the AUT is on about:blank between tests, when isolation clears the origin it was last on,
  // so each page the runner sees load or asks about is remembered
  let lastAutOrigin: string | undefined

  const rememberAutOrigin = (href: unknown) => {
    lastAutOrigin = toHttpOrigin(href) ?? lastAutOrigin
  }

  cy.getCrossOriginRemoteLocation = async (win?: Window) => {
    const autWindow = win ?? state('window')

    if (!autWindow) {
      return $Location.create('')
    }

    let location: LocationObject

    try {
      location = $Location.create($utils.locToString(autWindow))
    } catch (e) {
      // nothing in a cross-origin AUT answers the postMessage the legacy driver sends
      location = $Location.create(await getAutUrl())
    }

    rememberAutOrigin(location.href)

    return location
  }

  const { $$ } = cy

  cy.$$ = (selector, context?) => {
    // without a context jQuery searches the runner's document, since the AUT's is cross-origin
    if (context == null && typeof selector === 'string' && !selector.trim().startsWith('<') && !isRunnerAbleToCommunicateWithAut()) {
      $errUtils.throwErrByPath('experimental_driver.unsupported_jquery', { args: { selector } })
    }

    return $$(selector, context)
  }

  const { createSnapshot } = cy

  cy.createSnapshot = (name?, $elToHighlight?, preprocessedSnapshot?, relatedLog?) => {
    // the runner can't clone a cross-origin AUT's document
    if (!preprocessedSnapshot && state('document') && !isRunnerAbleToCommunicateWithAut()) {
      Cypress.action('cy:snapshot', name)

      return null
    }

    return createSnapshot(name, $elToHighlight, preprocessedSnapshot, relatedLog)
  }

  // the agent script in a cross-origin AUT keeps its own document.cookie jar
  Cypress.on('set:cookie', (cookie) => callAut({ method: 'cookies', args: ['set:cookie', cookie] }))
  Cypress.on('clear:cookie', (name, cleared?: { domain?: string, path?: string } | null) => {
    // the page's main world can read these arguments, so they leave out the cookie's value
    // Chromium clears the cookie at every path, other browsers only the one they return
    callAut({ method: 'cookies', args: ['clear:cookie', name, cleared && { domain: cleared.domain, path: Cypress.isBrowser({ family: 'chromium' }) ? undefined : cleared.path }] })
  })

  Cypress.on('clear:cookies', () => callAut({ method: 'cookies', args: ['clear:cookies'] }))

  return {
    commands: [querying, windowCommands, actions],
    readsAutDirectly: false,

    flushRemoteErrors: () => Promise.resolve(Cypress.automation('remote:errors:flush', {})).catch(() => {}),

    // The server has already answered the dialog; it blocks the runner too while it's open.
    // A window:confirm handler can't change that answer, so it's flagged.
    onRemoteDialog ({ type, message, accepted }: RemoteDialog) {
      if (type === 'alert') {
        Cypress.action('app:window:alert', message)
      }

      if (type === 'confirm') {
        if (_.some(Cypress.action('app:window:confirm', message), returnedFalse)) {
          $errUtils.warnByPath('experimental_driver.confirm_answered', { args: { message } })
        }

        Cypress.action('app:window:confirmed', message, accepted)
      }
    },

    // stands in for the beforeunload and history listeners the runner can't add to a cross-origin AUT;
    // page loads still arrive through the AUT iframe's load event
    onRemoteNavigation (navigation: RemoteNavigation) {
      if (isRunnerAbleToCommunicateWithAut()) {
        return
      }

      if (navigation.event === 'started') {
        cy.isStable(false, 'beforeunload')
        cy.resetTimer()

        return
      }

      // ends a navigation with no load event (a download or a 204), or one reported before the runner sees its load,
      // so commands waiting on it must see the new location
      if (navigation.event === 'stopped') {
        return cy.getCrossOriginRemoteLocation()
        .then((remoteLocation) => {
          state('autLocation', remoteLocation)
        })
        .finally(() => {
          cy.isStable(true, 'load')
        })
      }

      return Cypress.action('app:navigation:changed', navigation.source)
    },

    onRemoteUncaughtException ({ handlerType, error }: RemoteUncaughtException) {
      if (isRunnerAbleToCommunicateWithAut()) {
        return
      }

      const err = $errUtils.makeErrFromObj(error)
      const handled = cy.onUncaughtException({ err, handlerType, frameType: 'app', promise: undefined })

      $errUtils.logError(Cypress, handlerType, err, handled)
    },

    getAutHostname: () => state('autLocation')?.hostname,

    // the runner is on an origin of its own, so it's never one of these
    getAutOrigins: () => {
      return getAutUrl().catch(() => undefined).then((href) => {
        rememberAutOrigin(href)

        return _.uniq(_.compact([lastAutOrigin, toHttpOrigin(Cypress.config('baseUrl'))]))
      })
    },

    createClock: (now, methods) => createRemoteClock(Cypress, now, methods),

    createScreenshotPage: (subject) => createRemotePage(Cypress, isRemoteSubject(subject) ? subject : undefined),

    visit: {
      serializeCallbacks: (userOptions) => {
        return {
          token: `${Date.now()}-${_.uniqueId()}`,
          args: userOptions.args,
          onBeforeLoad: userOptions.onBeforeLoad && serializeCallback(userOptions.onBeforeLoad),
          onLoad: userOptions.onLoad && serializeCallback(userOptions.onLoad),
        }
      },

      // the runner can't add a hashchange listener to a cross-origin window, so the agent adds one before the hash changes
      changeHash: (url, navigate) => {
        return callAgent(Cypress, 'listenForHashChange', { steps: [], url })
        .then(() => navigate())
        .then(() => callAgent(Cypress, 'waitForHashChange', { steps: [] }))
      },

      getAutHref: () => getAutUrl().then((href) => typeof href === 'string' ? href : undefined).catch(() => undefined),
    },
  }
}
