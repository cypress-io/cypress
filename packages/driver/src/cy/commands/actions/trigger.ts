import _ from 'lodash'
import Promise from 'bluebird'

import $dom from '../../../dom'
import $errUtils from '../../../cypress/error_utils'
import $actionability from '../../actionability'
import { addEventCoords, dispatch } from './dispatch_event'
import type { SetUpOptions } from './set_up_options'

export const setUpTrigger = (Cypress, config, subject, eventName, positionOrX, y, userOptions, { snapshotBefore = true }: SetUpOptions = {}) => {
  let position
  let x

  ({ options: userOptions, position, x, y } = $actionability.getPositionFromArguments(positionOrX, y, userOptions))

  const options: Record<string, any> = _.defaults({}, userOptions, {
    log: true,
    $el: subject,
    bubbles: true,
    cancelable: true,
    position,
    x,
    y,
    waitForAnimations: config('waitForAnimations'),
    animationDistanceThreshold: config('animationDistanceThreshold'),
  })

  if ($dom.isWindow(options.$el)) {
    // get this into a jquery object
    options.$el = $dom.wrap(options.$el)
  }

  // omit entries we know aren't part of an event, but pass anything
  // else through so user can specify what the event object needs
  // an object, so the console shows the coordinates the event is given once they're known
  const event = { options: _.omit(options, 'log', '$el', 'position', 'x', 'y', 'waitForAnimations', 'animationDistanceThreshold') }

  options._log = Cypress.log({
    $el: subject,
    hidden: options.log === false,
    timeout: options.timeout,
    consoleProps () {
      return {
        'Yielded': subject,
        'Event options': event.options,
      }
    },
  })

  if (snapshotBefore) {
    options._log?.snapshot('before', { next: 'after' })
  }

  if (!eventName || !_.isString(eventName)) {
    $errUtils.throwErrByPath('trigger.invalid_argument', {
      onFail: options._log,
      args: { eventName },
    })
  }

  return { options, event }
}

export default (Commands, Cypress, cy, state, config) => {
  return Commands.addAll({ prevSubject: ['element', 'window', 'document'] }, {
    trigger (subject, eventName, positionOrX, y, userOptions = {}) {
      const { options, event } = setUpTrigger(Cypress, config, subject, eventName, positionOrX, y, userOptions)

      if (options.$el.length > 1) {
        $errUtils.throwErrByPath('trigger.multiple_elements', {
          onFail: options._log,
          args: { num: options.$el.length },
        })
      }

      let dispatchEarly = false

      // if we're window or document then dispatch early
      // and avoid waiting for actionability
      if ($dom.isWindow(subject) || $dom.isDocument(subject)) {
        dispatchEarly = true
      } else {
        subject = options.$el.first()
      }

      const subjectChain = cy.subjectChain()

      const trigger = () => {
        if (dispatchEarly) {
          return dispatch(subject, state('window'), eventName, event.options)
        }

        return $actionability.verify(cy, subject, config, options, {
          subjectFn: () => cy.getSubjectFromChain(subjectChain),

          onScroll ($el, type) {
            Cypress.action('cy:scrolled', $el, type)
          },

          onReady ($elToClick, coords) {
            if (options._log) {
              // display the red dot at these coords
              options._log.set({
                coords: coords.fromAutWindow,
              })
            }

            event.options = addEventCoords(event.options, coords)

            return dispatch($elToClick.get(0), state('window'), eventName, event.options)
          },
        })
      }

      return Promise
      .try(trigger)
      .then(() => {
        const verifyAssertions = () => {
          return cy.verifyUpcomingAssertions(options.$el, options, {
            onRetry: verifyAssertions,
          })
        }

        return verifyAssertions()
      })
    },
  })
}
