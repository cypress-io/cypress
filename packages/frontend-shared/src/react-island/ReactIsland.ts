import { defineComponent, h, inject, onBeforeUnmount, shallowRef, toRaw, watchEffect } from 'vue'
import type { PropType, Ref } from 'vue'
import { createElement } from 'react'
import type { ComponentType } from 'react'
import { Provider as UrqlProvider } from 'urql'
import type { Client } from '@urql/core'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { toRawDeep } from './toRawDeep'

// `app.use(urql, client)` from @urql/vue provides the client as a ref under this
// key. @urql/vue 0.6 has no public getter that allows a tree without a client:
// `useClientHandle` throws there.
const URQL_CLIENT_KEY = '$urql'

/**
 * Renders a React component inside a Vue tree. The island is a leaf: Vue slots
 * can't render inside it, so pass callbacks as function props instead.
 *
 * React re-renders whenever `props` changes, including a change inside a
 * reactive object reached through its plain objects and arrays. A reactive
 * object changed in place reaches React as the same object, so a `React.memo`
 * child or a hook that depends on it won't see the change: replace the object,
 * or pass the values React needs as props.
 *
 * Attributes other than `component` and `props`, such as `class` or `data-cy`,
 * go to the island's container element, not to React.
 *
 * When the Vue app has an urql client, the island renders inside urql's React
 * `Provider` with that same client, so React's `useQuery` reads and writes the
 * graphcache that Vue's `useQuery` uses.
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
    const urqlClient = inject<Ref<Client> | undefined>(URQL_CLIENT_KEY, undefined)
    const hostElement = shallowRef<HTMLElement | null>(null)
    // Kept out of Vue's reactivity: a ref would wrap the root in a proxy, and
    // React breaks in production builds when it's handed Vue proxies.
    let root: Root | null = null

    // `post` runs the first render once the host element is in the DOM
    const stop = watchEffect(() => {
      const component = createElement(toRaw(props.component), toRawDeep(props.props))
      // The ref holds a reactive proxy of the client, which React must not receive
      const client = urqlClient && toRaw(urqlClient.value)
      const element = client ? createElement(UrqlProvider, { value: client }, component) : component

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
