import { defineComponent, h, onBeforeUnmount, shallowRef, toRaw, watchEffect } from 'vue'
import type { PropType } from 'vue'
import { createElement } from 'react'
import type { ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { toRawDeep } from './toRawDeep'

/**
 * Renders a React component inside a Vue tree. The island is a leaf: Vue slots
 * can't render inside it, so pass callbacks as function props instead.
 *
 * React re-renders whenever `props` changes, including a reactive object
 * reached through its plain objects and arrays, and unmounts with the Vue
 * component. A reactive object changed in place reaches React as the same
 * object, so a `React.memo` child or a hook that depends on it won't see the
 * change: replace the object, or pass the values React needs as props.
 *
 * Attributes other than `component` and `props`, such as `class` or `data-cy`,
 * go to the island's container element, not to React.
 */
export const ReactIsland = defineComponent({
  name: 'ReactIsland',
  props: {
    component: {
      type: [Function, Object] as PropType<ComponentType<any>>,
      required: true,
    },
    props: {
      type: Object as PropType<Record<string, unknown>>,
      default: () => ({}),
    },
  },
  setup (props) {
    const hostElement = shallowRef<HTMLElement | null>(null)
    // Kept out of Vue's reactivity: a ref would wrap the root in a proxy, and
    // React breaks in production builds when it's handed Vue proxies.
    let root: Root | null = null

    // `post` runs the first render once the host element is in the DOM
    const stop = watchEffect(() => {
      const element = createElement(toRaw(props.component), toRawDeep(props.props))

      if (!hostElement.value) {
        return
      }

      root ??= createRoot(hostElement.value)
      root.render(element)
    }, { flush: 'post' })

    onBeforeUnmount(() => {
      stop()
      root?.unmount()
      root = null
    })

    return () => h('div', { ref: hostElement })
  },
})
