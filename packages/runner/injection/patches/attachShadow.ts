import { REMOTE_SHADOW_ATTACHED_EVENT } from '@packages/types'

// Dispatches REMOTE_SHADOW_ATTACHED_EVENT on an element in the page when it gets an open shadow
// root. The event is composed, so the agent's listener on the window sees the element in
// `composedPath()`, and doesn't bubble, so only capturing listeners see it.
export const patchAttachShadow = (win: Window & typeof globalThis) => {
  const { attachShadow } = win.Element.prototype
  const { dispatchEvent } = win.EventTarget.prototype
  const PageEvent = win.Event

  win.Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) {
    const root = attachShadow.call(this, init)

    // an element outside the page is scanned for shadow roots when it's added
    if (root.mode === 'open' && this.isConnected) {
      dispatchEvent.call(this, new PageEvent(REMOTE_SHADOW_ATTACHED_EVENT, { composed: true }))
    }

    return root
  }
}
