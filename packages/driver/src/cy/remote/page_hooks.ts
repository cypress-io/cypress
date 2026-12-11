import _ from 'lodash'
import Promise from 'bluebird'
import type { EventEmitter2 } from 'eventemitter2'
import type { RemotePageHook, RemotePageHookError, RemotePageLoadResult } from '@packages/types'
import $errUtils from '../../cypress/error_utils'
import type { ICypress } from '../../cypress'
import type { $Cy } from '../../cypress/cy'
import type { StateFunc } from '../../cypress/state'
import { getPageListener, isPageEvent, type PageEvent, type PageListener } from '../../cypress/page_listeners'
import type { PageLoadStatus } from '../driver/types'
import { fromSerializedCallbackError, serializeCallback } from '.'

type Emitter = Pick<EventEmitter2, 'on' | 'listeners'>

const NAVIGATION_REPORT_GRACE_MS = 1000

const isLoadResult = (value: unknown): value is RemotePageLoadResult => Array.isArray(_.get(value, 'errors'))

// args reach the AUT as JSON, so ones JSON would throw on or change (a function, a Date, a cycle) are refused
const isJson = (value: unknown) => {
  try {
    return value === undefined || _.isEqual(JSON.parse(JSON.stringify(value)), value)
  } catch {
    return false
  }
}

// The handlers `cy.onPage` and `Cypress.onPage` add run inside the AUT with its real window. The driver doesn't
// emit these events in the spec, and reads the listeners to send them to the AUT before each command and when a
// page loads.
export const createPageHooks = (Cypress: ICypress, cy: $Cy, state: StateFunc) => {
  const emitters: Emitter[] = [Cypress, cy]
  const sources = new WeakMap<PageListener['fn'], string>()
  let sent: RemotePageHook[] | undefined
  let navigationsStarted = 0
  const onNextNavigation: Array<() => void> = []
  let syncing: Promise<unknown> = Promise.resolve()

  const refusePageListeners = (emitter: Emitter) => {
    emitter.on('newListener', (event: unknown, listener: unknown) => {
      if (isPageEvent(event) && !getPageListener(listener)) {
        $errUtils.throwErrByPath('experimental_driver.page_event_listener', { args: { event } })
      }
    })
  }

  emitters.forEach(refusePageListeners)

  const hooksFor = (event: PageEvent): RemotePageHook[] => {
    return emitters.flatMap((emitter) => emitter.listeners(event)).flatMap((listener) => {
      const pageListener = getPageListener(listener)

      if (!pageListener) {
        return []
      }

      if (!isJson(pageListener.args)) {
        $errUtils.throwErrByPath('experimental_driver.page_handler_args', { args: { event } })
      }

      const source = sources.get(pageListener.fn) ?? serializeCallback(pageListener.fn)

      sources.set(pageListener.fn, source)

      return [{ source, args: pageListener.args }]
    })
  }

  const fail = (err: Error) => {
    const reject = state('reject')

    // a finished run's reject is left in state and does nothing
    if (reject && state('promise')?.isPending()) {
      return reject(err)
    }

    return cy.fail(err, { async: true })
  }

  // Whether the AUT started a navigation since `count` were seen. A navigation is reported when its request starts,
  // before it destroys the document, but the report can arrive just after the failure it causes.
  const navigatedSince = (count: number) => {
    if (navigationsStarted > count) {
      return Promise.resolve(true)
    }

    return new Promise<boolean>((resolve) => {
      onNextNavigation.push(() => resolve(true))
    }).timeout(NAVIGATION_REPORT_GRACE_MS).catch(Promise.TimeoutError, () => false)
  }

  const toError = (error: RemotePageHookError) => {
    return fromSerializedCallbackError(_.omit(error, 'hook'), `A \`${error.hook}\` handler`)
  }

  return {
    onListenersRemoved () {
      refusePageListeners(cy)
    },

    onNavigationStarted () {
      navigationsStarted++
      onNextNavigation.splice(0).forEach((resolve) => resolve())
    },

    // sends the window:before:load handlers when they've changed, which the first call of a spec always counts
    // as, so it also clears what the last spec left in the AUT
    sync () {
      const hooks = hooksFor('window:before:load')

      if (!sent || !_.isEqual(hooks, sent)) {
        // a copy, since a test can change an args object after it's sent
        const snapshot = _.cloneDeep(hooks)

        sent = snapshot
        syncing = Promise.resolve(Cypress.automation('remote:page:hooks:before:load', { hooks })).catch((err) => {
          // so the next command sends them again
          if (sent === snapshot) {
            sent = undefined
          }

          $errUtils.throwErrByPath('experimental_driver.page_handlers_not_sent', { args: { error: err.message } })
        })
      }

      return syncing
    },

    onBeforeLoadErrors (errors: RemotePageHookError[]) {
      if (errors.length) {
        fail(toError(errors[0]))
      }
    },

    // runs window:load handlers in the page that just loaded, failing the test with what the first one threw
    onLoad (): Promise<PageLoadStatus> {
      const timeout = Cypress.config('pageLoadTimeout')
      const navigationsAtLoad = navigationsStarted

      return Promise.try((): PageLoadStatus | Promise<PageLoadStatus> => {
        const hooks = hooksFor('window:load')

        if (!hooks.length) {
          return 'loaded'
        }

        return Promise.resolve(Cypress.automation('remote:page:hooks:on:load', { hooks }))
        .timeout(timeout)
        .then((result): PageLoadStatus => {
          if (isLoadResult(result) && result.errors.length) {
            fail(toError(result.errors[0]))

            return 'failed'
          }

          return 'loaded'
        })
      })
      .catch(Promise.TimeoutError, (): PageLoadStatus => {
        fail($errUtils.errByPath('experimental_driver.page_load_handler_timeout', { timeout }))

        return 'failed'
      })
      .catch((err) => {
        // a navigation destroys the document the handlers run in, which ends them
        return navigatedSince(navigationsAtLoad).then((navigated): PageLoadStatus => {
          if (navigated) {
            return 'navigatedAway'
          }

          fail(err)

          return 'failed'
        })
      })
    },
  }
}
