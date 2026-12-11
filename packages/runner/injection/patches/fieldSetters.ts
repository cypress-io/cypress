import { REMOTE_FIELD_SET_EVENT } from '@packages/types'

// Dispatches REMOTE_FIELD_SET_EVENT, composed and not bubbling, on a form field in the page when a
// script changes its value, checked state or selection through these, none of which fires `input`.
export const patchFieldSetters = (win: Window & typeof globalThis) => {
  const { dispatchEvent } = win.EventTarget.prototype
  const PageEvent = win.Event

  const report = (field: Element | null) => {
    // a field outside the page is read when it's added
    if (field?.isConnected) {
      dispatchEvent.call(field, new PageEvent(REMOTE_FIELD_SET_EVENT, { composed: true }))
    }
  }

  const isField = (target: object): target is Element => target instanceof win.Element
  // an options collection isn't a node, so its selected option, which leads to its <select>
  const optionIn = (target: object) => (target instanceof win.HTMLOptionsCollection ? target.item(Math.max(target.selectedIndex, 0)) : null)
  const fieldOf = (target: object) => (isField(target) ? target : null)

  const setters: [object, string[], (target: object) => Element | null][] = [
    [win.HTMLInputElement.prototype, ['value', 'checked', 'valueAsNumber', 'valueAsDate'], fieldOf],
    [win.HTMLTextAreaElement.prototype, ['value'], fieldOf],
    [win.HTMLSelectElement.prototype, ['value', 'selectedIndex'], fieldOf],
    [win.HTMLOptionElement.prototype, ['selected'], fieldOf],
    [win.HTMLOptionsCollection.prototype, ['selectedIndex'], optionIn],
  ]

  const methods: [object, string[]][] = [
    [win.HTMLInputElement.prototype, ['stepUp', 'stepDown', 'setRangeText']],
    [win.HTMLTextAreaElement.prototype, ['setRangeText']],
  ]

  setters.forEach(([proto, properties, fieldFor]) => {
    properties.forEach((property) => {
      const descriptor = Object.getOwnPropertyDescriptor(proto, property)
      const set = descriptor?.set

      if (!descriptor || !set) {
        return
      }

      Object.defineProperty(proto, property, {
        ...descriptor,
        set (this: object, value: unknown) {
          set.call(this, value)
          report(fieldFor(this))
        },
      })
    })
  })

  methods.forEach(([proto, names]) => {
    names.forEach((name) => {
      const descriptor = Object.getOwnPropertyDescriptor(proto, name)
      const method = descriptor?.value

      if (!descriptor || typeof method !== 'function') {
        return
      }

      Object.defineProperty(proto, name, {
        ...descriptor,
        value (this: Element, ...args: unknown[]) {
          const result = method.apply(this, args)

          report(this)

          return result
        },
      })
    })
  })
}
