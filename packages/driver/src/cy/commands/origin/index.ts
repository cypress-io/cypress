import Bluebird from 'bluebird'
import $errUtils from '../../../cypress/error_utils'
import $stackUtils from '../../../cypress/stack_utils'
import { Validator } from './validator'
import { isFunction } from 'lodash'
import { createUnserializableSubjectProxy } from './unserializable_subject_proxy'
import { serializeRunnable } from './util'
import { preprocessConfig, preprocessConfigForSpecBridge, preprocessExpose, syncConfigToCurrentOrigin, syncExposeToCurrentOrigin } from '../../../util/config'
import { $Location } from '../../../cypress/location'
import { LogUtils } from '../../../cypress/log'
import logGroup from '../../logGroup'
import type { StateFunc } from '../../../cypress/state'
import { runPrivilegedCommand } from '../../../util/privileged_channel'
import $sourceMapUtils from '../../../cypress/source_map_utils'

const reHttp = /^https?:\/\//

const normalizeOrigin = (urlOrDomain) => {
  let origin = urlOrDomain

  // If just a domain, convert it to an origin by adding the protocol
  if (!reHttp.test(urlOrDomain)) {
    origin = `https://${urlOrDomain}`
  }

  return $Location.normalize(origin)
}

type OptionsOrFn<T> = { args: T } | (() => unknown)
type Fn<T> = (args?: T) => unknown

export default (Commands, Cypress: InternalCypress.Cypress, cy: Cypress.cy, state: StateFunc, config: Cypress.InternalConfig) => {
  const communicator = Cypress.primaryOriginCommunicator

  Commands.addAll({
    origin<T> (urlOrDomain: string, optionsOrFn: OptionsOrFn<T>, fn?: Fn<T>, ...extras: never[]) {
      if (Cypress.isBrowser('webkit')) {
        return $errUtils.throwErrByPath('webkit.origin')
      }

      const originCommand = state('current')
      const userInvocationStack = originCommand.get('userInvocationStack')

      // store the invocation stack in the case that `cy.origin` errors
      communicator.userInvocationStack = userInvocationStack

      // this command runs for as long as the commands in the secondary
      // origin run, so it can't have its own timeout except in the case where we're creating the spec bridge.
      cy.clearTimeout()

      let options
      let callbackFn
      const timeout = Cypress.config('defaultCommandTimeout')

      if (fn) {
        callbackFn = fn
        options = optionsOrFn
      } else {
        callbackFn = optionsOrFn
        options = {
          args: undefined,
        }
      }

      let log

      // Captured once the cross-origin callback resolves so the command's
      // `consoleProps` can describe what was yielded. The yielded subject may be
      // an unserializable subject proxy (e.g. the secondary origin's `window`),
      // which throws when accessed or cloned - we must never expose it directly
      // to the Command Log (see #27385), so we only record its type instead.
      let yielded: any
      let unserializableYieldedType: string | undefined

      logGroup(Cypress, {
        name: 'origin',
        type: 'parent',
        message: urlOrDomain,
        timeout,
        consoleProps: () => {
          // Everything here is guaranteed serializable: `urlOrDomain` is a
          // string, `args` are structured-clone-validated before the command
          // runs, and a yielded subject is only included when it was serialized
          // back from the secondary origin. Unserializable subjects are
          // represented by their type, never the throwing proxy.
          const consoleProps: Record<string, any> = {
            'Origin / Domain': urlOrDomain,
          }

          if (options?.args !== undefined) {
            consoleProps['Args'] = options.args
          }

          if (unserializableYieldedType) {
            consoleProps['Yielded'] = `[unserializable: ${unserializableYieldedType}]`
          } else if (yielded !== undefined) {
            consoleProps['Yielded'] = yielded
          }

          return consoleProps
        },
        // @ts-expect-error - the log callback does not match ApiCallback. TODO: revisit once log-grouping has more implementations
      }, (_log) => {
        log = _log
      })

      const validator = new Validator({
        log,
      })

      validator.validate({
        callbackFn,
        options,
        urlOrDomain,
      })

      // use URL to ensure unicode characters are correctly handled
      const url = new URL(normalizeOrigin(urlOrDomain)).toString()
      const location = $Location.create(url)

      validator.validateLocation(location, urlOrDomain, window.location.href)

      const origin = location.origin

      // This is set while IN the cy.origin command.
      cy.state('currentActiveOrigin', origin)

      return new Bluebird((resolve, reject, onCancel) => {
        let settled = false
        let timeoutId: ReturnType<typeof setTimeout> | undefined

        // When something outside the callback fails the queue, such as
        // testTimeout, the queue fails the command's last log, which is one
        // the spec bridge sent, so the origin log has to be failed here. It
        // wraps the handler already set, such as cy.session()'s while
        // cy.origin() runs inside a session's setup.
        const parentOnQueueFailed = state('onQueueFailed')

        state('onQueueFailed', (err, queue) => {
          // An early done() cancels this command without failing the queue, so this
          // handler stays set until the next test resets state. Only fail the origin
          // log when this command is the one that failed, not a later afterEach command.
          if (state('current') === originCommand) {
            log?.error(err)
          }

          return parentOnQueueFailed ? parentOnQueueFailed(err, queue) : err
        })

        const restoreOnQueueFailed = () => {
          state('onQueueFailed', parentOnQueueFailed)
        }

        const cleanup = (): void => {
          settled = true
          clearTimeout(timeoutId)
          cy.state('currentActiveOrigin', undefined)

          communicator.off('queue:finished', onQueueFinished)
          communicator.off('sync:globals', onSyncGlobals)
          communicator.off('bridge:ready', onBridgeReady)
        }

        // A cancel doesn't reach the spec bridge on its own, so tell it to
        // stop running the callback. Leaves the onQueueFailed handler set,
        // since the queue calls it after cancelling the command.
        onCancel && onCancel(() => {
          if (!settled) {
            communicator.toSpecBridge(origin, 'stop:origin:fn')
          }

          cleanup()
        })

        const _resolve = ({ subject, unserializableSubjectType }) => {
          cleanup()
          restoreOnQueueFailed()

          // record what was yielded so `consoleProps` can display it without
          // ever exposing the unserializable subject proxy, which throws on access
          if (unserializableSubjectType) {
            unserializableYieldedType = unserializableSubjectType
          } else {
            yielded = subject
          }

          resolve(unserializableSubjectType ? createUnserializableSubjectProxy(unserializableSubjectType) : subject)
        }

        const _reject = (err) => {
          // Prevent cypress from trying to add the function to the error log
          err.onFail = () => {}
          cleanup()
          restoreOnQueueFailed()
          log?.error(err)
          reject(err)
        }

        const onQueueFinished = ({ err, crossOriginUserInvocationStack, subject, unserializableSubjectType }) => {
          if (err) {
            err.crossOriginUserInvocationStack = crossOriginUserInvocationStack

            return _reject(err)
          }

          _resolve({ subject, unserializableSubjectType })
        }

        const onSyncGlobals = ({ config, expose }) => {
          syncConfigToCurrentOrigin(config)
          syncExposeToCurrentOrigin(expose)
        }

        communicator.once('sync:globals', onSyncGlobals)

        communicator.once('ran:origin:fn', (details) => {
          const { subject, unserializableSubjectType, err, finished } = details

          if (err) {
            if (err?.name === 'ReferenceError') {
              const wrappedErr = $errUtils.errByPath('origin.ran_origin_fn_reference_error', {
                error: err.message,
              })

              wrappedErr.name = err.name
              wrappedErr.stack = $stackUtils.replacedStack(wrappedErr, err.stack)

              return _reject(wrappedErr)
            }

            return _reject(err)
          }

          // if there are not commands and a synchronous return from the callback,
          // this resolves immediately
          if (finished || subject || unserializableSubjectType) {
            _resolve({ subject, unserializableSubjectType })
          }
        })

        communicator.once('queue:finished', onQueueFinished)

        // We don't unbind this even after queue:finished, because an async
        // error could be thrown after the queue is done, but make sure not
        // to stack up listeners on it after it's originally bound
        if (!communicator.listeners('uncaught:error').length) {
          communicator.once('uncaught:error', ({ err }) => {
            cy.fail(err, { async: true })
          })
        }

        // If the spec bridge isn't created in time, it likely failed and we shouldn't hang the test.
        timeoutId = setTimeout(() => {
          _reject($errUtils.errByPath('origin.failed_to_create_spec_bridge'))
        }, timeout)

        const rejectWithRunError = (err: any) => {
          if (err.isNonSpec) {
            return _reject($errUtils.errByPath('miscellaneous.non_spec_invocation', {
              cmd: 'origin',
            }))
          }

          const wrappedErr = $errUtils.errByPath('origin.run_origin_fn_errored', {
            error: err.message,
          })

          wrappedErr.name = err.name

          const stack = $stackUtils.replacedStack(wrappedErr, userInvocationStack)

          // add the actual stack, since it might be useful for debugging
          // the failure
          wrappedErr.stack = $stackUtils.stackWithContentAppended({
            appendToStack: {
              title: 'From Cypress Internals',
              content: $stackUtils.stackWithoutMessage(err.stack),
            },
          }, stack)

          // This keeps Bluebird from messing with the stack.
          // It tries to add a bunch of stuff that's not useful and ends up
          // messing up the stack that we want on the error
          // @ts-expect-error - __stackCleaned__ is a Bluebird flag, not declared on CypressError
          wrappedErr.__stackCleaned__ = true
          _reject(wrappedErr)
        }

        // Use `on` (not `once`): a `bridge:ready` for a different origin must not
        // remove the listener, or we never hear the matching event.
        function onBridgeReady (_data, { origin: specBridgeOrigin }) {
          if (specBridgeOrigin !== origin) {
            return
          }

          communicator.off('bridge:ready', onBridgeReady)
          clearTimeout(timeoutId)
          // now that the spec bridge is ready, instantiate Cypress with the current app config and environment variables for initial sync when creating the instance
          communicator.toSpecBridge(origin, 'initialize:cypress', {
            config: preprocessConfigForSpecBridge(Cypress.config(), {
              isInteractive: Cypress.originalConfig.isInteractive,
              isTextTerminal: Cypress.originalConfig.isTextTerminal,
            }),
            expose: preprocessExpose(Cypress.expose()),
            isProtocolEnabled: Cypress.state('isProtocolEnabled'),
          })

          // Attach the spec bridge to the window to be tested.
          communicator.toSpecBridge(origin, 'attach:to:window')
          const fn = isFunction(callbackFn) ? callbackFn.toString() : callbackFn
          const file = $stackUtils.getSourceDetailsForFirstLine(userInvocationStack, $sourceMapUtils.getSourceMapProjectRoot())?.absoluteFile

          try {
            // once the secondary origin page loads, send along the
            // user-specified callback to run in that origin
            communicator.toSpecBridge(origin, 'run:origin:fn', {
              args: options?.args || undefined,
              fn,
              file,
              // let the spec bridge version of Cypress know if config read-only values can be overwritten since window.top cannot be accessed in cross-origin iframes
              // this should only be used for internal testing. Cast to boolean to guarantee serialization
              skipConfigValidation: !!window.top?.__cySkipValidateConfig,
              state: {
                viewportWidth: Cypress.state('viewportWidth'),
                viewportHeight: Cypress.state('viewportHeight'),
                runnable: serializeRunnable(Cypress.state('runnable')),
                duringUserTestExecution: Cypress.state('duringUserTestExecution'),
                hookId: Cypress.state('hookId'),
                originCommandBaseUrl: location.href,
                isStable: Cypress.state('isStable'),
                autLocation: Cypress.state('autLocation')?.href,
                crossOriginCookies: Cypress.state('crossOriginCookies'),
                isProtocolEnabled: Cypress.state('isProtocolEnabled'),
                originUserInvocationStack: userInvocationStack,
              },
              config: preprocessConfig(Cypress.config()),
              expose: preprocessExpose(Cypress.expose()),
              logCounter: LogUtils.getCounter(),
            })
          } catch (err: any) {
            rejectWithRunError(err)
          }
        }

        // origin is a privileged command, meaning it has to be invoked from the
        // spec or support file. the server only issues a privileged channel to
        // the spec bridge of an origin verified here
        runPrivilegedCommand({
          commandName: 'origin',
          cy,
          Cypress: (Cypress as unknown) as InternalCypress.Cypress,
          options: {
            specBridgeOrigin: origin,
          },
        })
        .then(() => {
          if (settled) return

          communicator.on('bridge:ready', onBridgeReady)

          // this signals to the runner to create the spec bridge for the specified origin
          communicator.emit('expect:origin', location)
        })
        .catch(rejectWithRunError)
      })
    },
  })
}
