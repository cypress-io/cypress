import type { Plugin } from 'vue'
import Toast, { EventBus, POSITION, useToast } from 'vue-toastification'
import 'vue-toastification/dist/index.css'
import { onToast } from './toastService'

/**
 * Installs vue-toastification and renders every toast raised through
 * `showToast` with it. Components can still call vue-toastification's own
 * `useToast()`, which resolves to the same container.
 */
export const vueToasts: Plugin = {
  install (app) {
    // A bus per app, rather than vue-toastification's global one, so that a
    // second app mounted on the page (as in component tests) doesn't render
    // every toast twice.
    const eventBus = new EventBus()

    app.use(Toast, {
      eventBus,
      position: POSITION.BOTTOM_RIGHT,
      draggable: false,
      closeOnClick: false,
    })

    const toast = useToast(eventBus)

    const unsubscribe = onToast(({ type, message, ...options }) => {
      toast[type](message, options)
    })

    app.onUnmount(unsubscribe)
  },
}
