import Promise from 'bluebird'
import type { ICypress } from '../cypress'
import type { $Cy } from '../cypress/cy'
import type { GuardedEvent } from './top_attr_guards'
import { callNativeMethod } from '../dom/elements/nativeProps'

type SubmitEvent = GuardedEvent & { submitter?: HTMLElement | null }

// Bounds the wait for a submission whose page never unloads, such as one where
// the app cancels beforeunload to show a "leave site?" prompt.
const UNLOAD_TIMEOUT = 1000

// `_top` and `_parent` navigate a frame that contains the AUT, so it unloads too.
const SAME_FRAME_TARGETS = new Set(['', '_self', '_top', '_parent'])

// The target guard in top_attr_guards.ts replaces a submitted form's
// getAttribute, so read the attribute the browser actually navigates with.
const nativeAttr = (el: Element | null | undefined, name: string): string | null => {
  return el ? callNativeMethod(el, 'getAttribute', name) : null
}

const unloadsThisPage = (e: SubmitEvent) => {
  if (e.defaultPrevented) {
    return false
  }

  const { target: form, submitter } = e

  const method = nativeAttr(submitter, 'formmethod') ?? nativeAttr(form, 'method') ?? ''

  if (method.toLowerCase() === 'dialog') {
    return false
  }

  const target = nativeAttr(submitter, 'formtarget')
    ?? nativeAttr(form, 'target')
    ?? nativeAttr(form.ownerDocument.querySelector('base[target]'), 'target')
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
  let unloaded = false
  let onUnloaded: (() => void) | undefined

  const onSubmitted = (e: SubmitEvent) => {
    submitEvent = e
    unloaded = false
  }

  const onBeforeUnload = () => {
    unloaded = true
    onUnloaded?.()
  }

  const stop = () => {
    Cypress.removeListener('form:submitted', onSubmitted)
    Cypress.removeListener('window:before:unload', onBeforeUnload)
  }

  Cypress.on('form:submitted', onSubmitted)
  Cypress.on('window:before:unload', onBeforeUnload)

  const settle = (): Promise<void> => {
    if (!submitEvent || unloaded || !unloadsThisPage(submitEvent)) {
      stop()

      return Promise.resolve()
    }

    cy.timeout(UNLOAD_TIMEOUT, true)

    return new Promise<void>((resolve) => {
      onUnloaded = resolve
    })
    .timeout(UNLOAD_TIMEOUT)
    .catch(Promise.TimeoutError, () => {})
    .finally(stop)
  }

  return { settle, stop }
}
