import Promise from 'bluebird'
import type { ICypress } from '../cypress'
import type { $Cy } from '../cypress/cy'

// Browsers begin the navigation of a submitted form in a later task, so its
// beforeunload normally follows the submit event within a few milliseconds.
// The cap only bounds the wait when the page never unloads, for example when
// the app cancels beforeunload or the response is a download.
const UNLOAD_TIMEOUT = 1000

// `_top` and `_parent` count as the AUT frame because the target guard in
// top_attr_guards.ts retargets them to it.
const SAME_FRAME_TARGETS = new Set(['', '_self', '_top', '_parent'])

const unloadsThisPage = (e: Event & { submitter?: HTMLElement | null }) => {
  if (e.defaultPrevented) {
    return false
  }

  // Safe because submit events are only ever dispatched on forms.
  const form = e.target as HTMLFormElement
  const { submitter } = e

  const method = submitter?.getAttribute('formmethod') ?? form.getAttribute('method') ?? ''

  if (method.toLowerCase() === 'dialog') {
    return false
  }

  const target = submitter?.getAttribute('formtarget')
    ?? form.getAttribute('target')
    ?? form.ownerDocument.querySelector('base[target]')?.getAttribute('target')
    ?? ''

  return SAME_FRAME_TARGETS.has(target.toLowerCase())
}

/**
 * Watches for a form submission caused by an action command. `settle()` resolves
 * once that submission has started unloading the page, which marks the page
 * unstable so the next command waits for the new page instead of running against
 * the old one. Without a submission it resolves immediately.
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

    if (!submitEvent || cy.state('isStable') === false || !unloadsThisPage(submitEvent)) {
      return Promise.resolve()
    }

    cy.timeout(UNLOAD_TIMEOUT, true)

    let onBeforeUnload

    return new Promise<void>((resolve) => {
      onBeforeUnload = () => resolve()
      Cypress.once('window:before:unload', onBeforeUnload)
    })
    .timeout(UNLOAD_TIMEOUT)
    .catch(Promise.TimeoutError, () => {})
    .finally(() => {
      Cypress.removeListener('window:before:unload', onBeforeUnload)
    })
  }

  return { settle, stop }
}
