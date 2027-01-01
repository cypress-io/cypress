import { defineComponent, getCurrentInstance, h, inject, onBeforeUnmount, shallowRef, toRaw, unref, watchEffect } from 'vue'
import type { PropType, Ref } from 'vue'
import type { Router } from 'vue-router'
import { createElement } from 'react'
import type { ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import type { Client } from '@urql/core'
import { Provider as UrqlProvider } from 'urql'
import { HostContext } from '../react/host/HostContext'
import type { HostServices } from '../react/host/HostContext'
import { getVueRouterHost } from '../react/host/vueRouterHost'
import { toRawDeep } from './toRawDeep'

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
 * When the Vue app has installed urql with `app.use(urql, client)`, the island
 * renders inside urql's React `Provider` holding that Client, so React's
 * `useQuery`, `useMutation` and `useSubscription` share the Vue app's graphcache.
 *
 * It also provides `HostContext`, which backs `useAppRoute` and `useAppNavigate`
 * with the Vue app's router, when it has one.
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
    // `@urql/vue` provides its Client under this key, wrapped in a `ref`, which
    // makes the Client a reactive proxy, so it's unwrapped before React gets it.
    const urqlClient = inject<Ref<Client> | null>('$urql', null)
    // Read from `$router` rather than injecting vue-router's `routerKey`, so an
    // app without a router, such as Launchpad, doesn't bundle vue-router for it.
    const router: Router | undefined = getCurrentInstance()?.appContext.config.globalProperties.$router
    const host: HostServices = { router: router ? getVueRouterHost(toRaw(router)) : null }

    // `post` runs the first render once the host element is in the DOM
    const stop = watchEffect(() => {
      const component = createElement(toRaw(props.component), toRawDeep(props.props))
      const client = toRaw(unref(urqlClient))
      const withClient = client ? createElement(UrqlProvider, { value: client }, component) : component
      const element = createElement(HostContext.Provider, { value: host }, withClient)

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
