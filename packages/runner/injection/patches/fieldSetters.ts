import { REMOTE_FIELD_SET_EVENT } from '@packages/types'

// Dispatches REMOTE_FIELD_SET_EVENT, composed and not bubbling, on a form field in the page when a
// script sets one of these.
export const patchFieldSetters = (win: Window & typeof globalThis) => {
  const { dispatchEvent } = win.EventTarget.prototype
  const PageEvent = win.Event
  const patched: [object, string[]][] = [
    [win.HTMLInputElement.prototype, ['value', 'checked']],
    [win.HTMLTextAreaElement.prototype, ['value']],
    [win.HTMLSelectElement.prototype, ['value', 'selectedIndex']],
    [win.HTMLOptionElement.prototype, ['selected']],
  ]

  patched.forEach(([proto, properties]) => {
    properties.forEach((property) => {
      const descriptor = Object.getOwnPropertyDescriptor(proto, property)
      const set = descriptor?.set

      if (!descriptor || !set) {
        return
      }

      Object.defineProperty(proto, property, {
        ...descriptor,
        set (this: Element, value: unknown) {
          set.call(this, value)

          // a field outside the page is read when it's added
          if (this.isConnected) {
            dispatchEvent.call(this, new PageEvent(REMOTE_FIELD_SET_EVENT, { composed: true }))
          }
        },
      })
    })
  })
}
