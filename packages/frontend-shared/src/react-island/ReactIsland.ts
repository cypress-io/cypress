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
 * React re-renders whenever `props` changes, including a nested reactive
 * property that was copied into it, and unmounts with the Vue component.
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
