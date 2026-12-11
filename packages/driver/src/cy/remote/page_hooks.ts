import _ from 'lodash'
import Promise from 'bluebird'
import type { EventEmitter2 } from 'eventemitter2'
import type { RemotePageHook, RemotePageHookError } from '@packages/types'
import $errUtils from '../../cypress/error_utils'
import type { ICypress } from '../../cypress'
import type { $Cy } from '../../cypress/cy'
import type { StateFunc } from '../../cypress/state'
import { getPageListener, isPageEvent, type PageEvent, type PageListener } from '../../cypress/page_listeners'
import { fromSerializedCallbackError, serializeCallback } from '.'

type Emitter = Pick<EventEmitter2, 'on' | 'listeners'>

const hasErrors = (value: unknown): value is { errors: RemotePageHookError[] } => Array.isArray(_.get(value, 'errors'))

// The handlers `cy.onPage` and `Cypress.onPage` add run inside the AUT with its real window. The driver doesn't
// emit these events in the spec, and reads the listeners to send them to the AUT before each command and when a
// page loads.
export const createPageHooks = (Cypress: ICypress, cy: $Cy, state: StateFunc) => {
  const emitters: Emitter[] = [Cypress, cy]
  const sources = new WeakMap<PageListener['fn'], string>()
  let sent: RemotePageHook[] | undefined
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

  const toError = (error: RemotePageHookError) => {
    return fromSerializedCallbackError(_.omit(error, 'hook'), `A \`${error.hook}\` handler`)
  }

  return {
    onListenersRemoved () {
      refusePageListeners(cy)
    },

    // sends the window:before:load handlers when they've changed, which the first call of a spec always counts
    // as, so it also clears what the last spec left in the AUT
    sync () {
      const hooks = hooksFor('window:before:load')

      if (!sent || !_.isEqual(hooks, sent)) {
        // a copy, since a test can change an args object after it's sent
        const snapshot = _.cloneDeep(hooks)

        sent = snapshot
        syncing = Promise.resolve(Cypress.automation('remote:page:hooks:before:load', { hooks })).catch(() => {
          // so the next command sends them again
          if (sent === snapshot) {
            sent = undefined
          }
        })
      }

      return syncing
    },

    onBeforeLoadErrors (errors: RemotePageHookError[]) {
      if (errors.length) {
        fail(toError(errors[0]))
      }
    },

    // runs window:load handlers in the page that just loaded, rejecting with what the first one threw
    onLoad () {
      const hooks = hooksFor('window:load')

      if (!hooks.length) {
        return Promise.resolve()
      }

      return Promise.resolve(Cypress.automation('remote:page:hooks:on:load', { hooks }))
      .then((result) => {
        if (hasErrors(result) && result.errors.length) {
          throw toError(result.errors[0])
        }
      })
    },
  }
}
