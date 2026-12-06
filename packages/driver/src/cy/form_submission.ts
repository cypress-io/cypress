import _ from 'lodash'
import Promise from 'bluebird'
import type { $Cy } from '../cypress/cy'

// Browsers start a submitted form's navigation in a later task, after the action
// has dispatched its events. Pausing gives its beforeunload time to mark the page
// unstable, so the next command waits for the new page instead of running against
// the old one.
const SUBMIT_NAVIGATION_DELAY = 50

/**
 * Watches for a form submission caused by an action command on `el`. `settle()`
 * pauses after an uncancelled submission and resolves immediately otherwise.
 */
export const watchFormSubmission = (cy: $Cy, el: Element | undefined) => {
  const win: Window | undefined = cy.state('window')
  let submitEvent: Event | undefined

  // A submit event is not composed, so one from a form in a shadow root never
  // reaches the window, and one from an iframe reaches only that iframe's window.
  // Listening on the element's root node as well covers both.
  const root = el?.getRootNode()
  const targets: EventTarget[] = _.compact([win, root !== win?.document && root])

  const onSubmit = (e: Event) => {
    submitEvent = e
  }

  const stop = () => {
    for (const target of targets) {
      target.removeEventListener('submit', onSubmit, true)
    }
  }

  // Capture runs before the app's own listeners, so a handler that stops the
  // submit event's propagation without cancelling it can't hide the submission.
  for (const target of targets) {
    target.addEventListener('submit', onSubmit, true)
  }

  const settle = (): Promise<void> => {
    stop()

    // checked now rather than when the event fires, since app listeners run after ours
    if (!submitEvent || submitEvent.defaultPrevented) {
      return Promise.resolve()
    }

    cy.timeout(SUBMIT_NAVIGATION_DELAY, true)

    return Promise.delay(SUBMIT_NAVIGATION_DELAY)
  }

  return { settle, stop }
}
