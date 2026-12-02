import Promise from 'bluebird'
import type { ICypress } from '../cypress'
import type { $Cy } from '../cypress/cy'
import type { GuardedEvent } from './top_attr_guards'

type SubmitEvent = GuardedEvent & { submitter?: HTMLElement | null }

// Bounds the wait for a submission whose page never unloads, such as one where
// the app cancels beforeunload to show a "leave site?" prompt.
const UNLOAD_TIMEOUT = 1000

// `_top` and `_parent` count as the AUT frame because the target guard in
// top_attr_guards.ts retargets them to it.
const SAME_FRAME_TARGETS = new Set(['', '_self', '_top', '_parent'])

const unloadsThisPage = (e: SubmitEvent) => {
  if (e.defaultPrevented) {
    return false
  }

  const { target: form, submitter } = e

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
 *
 * Browsers start a submission's navigation in a later task, after the action has
 * dispatched its events, so the page is still stable when the action finishes.
 */
export const watchFormSubmission = (Cypress: ICypress, cy: $Cy) => {
  let submitEvent: SubmitEvent | undefined

  const onSubmitted = (e: SubmitEvent) => {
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
