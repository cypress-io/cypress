import Promise from 'bluebird'
import type { ICypress } from '../cypress'
import type { $Cy } from '../cypress/cy'

// Browsers start a submitted form's navigation in a later task, after the action
// has dispatched its events. Pausing gives its beforeunload time to mark the page
// unstable, so the next command waits for the new page instead of running against
// the old one.
const SUBMIT_NAVIGATION_DELAY = 50

/**
 * Watches for a form submission caused by an action command. `settle()` pauses
 * after an uncancelled submission and resolves immediately otherwise.
 */
export const watchFormSubmission = (Cypress: ICypress, cy: $Cy) => {
  let submitEvent: Event | undefined

  const onSubmitted = (e: Event) => {
    submitEvent = e
  }

  const stop = () => {
    Cypress.removeListener('form:submitted', onSubmitted)
  }

  Cypress.on('form:submitted', onSubmitted)

  const settle = (): Promise<void> => {
    stop()

    // a listener that runs after Cypress's can still cancel the submission
    if (!submitEvent || submitEvent.defaultPrevented) {
      return Promise.resolve()
    }

    cy.timeout(SUBMIT_NAVIGATION_DELAY, true)

    return Promise.delay(SUBMIT_NAVIGATION_DELAY)
  }

  return { settle, stop }
}
