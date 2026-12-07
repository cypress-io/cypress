import { camelize, defineComponent, h } from 'vue'
import type { ComponentType } from 'react'
import { ReactIsland } from './ReactIsland'

// `on-select` becomes `onSelect`, as Vue does for declared props. `data-*` and
// `aria-*` keep their names, which is how React expects them.
function toReactProps (attrs: Record<string, unknown>) {
  const reactProps: Record<string, unknown> = {}

  for (const [key, value] of Object.entries(attrs)) {
    const keepsName = key.startsWith('data-') || key.startsWith('aria-')

    reactProps[keepsName ? key : camelize(key)] = value
  }

  return reactProps
}

/**
 * Wraps a React component as a typed Vue component, so a Vue template can render
 * it like any other: `<SettingsPageIsland :gql="data" @select="onSelect" />`.
 *
 * Every attribute, `data-cy` included, becomes a React prop, except `class` and
 * `style`, which go to the island's container element. A Vue listener such as
 * `@select` arrives as the `onSelect` function prop. `v-model` isn't supported:
 * it arrives as an `onUpdate:modelValue` prop, so pass the value and an
 * `onChange`-style callback instead.
 *
 * Bind boolean props explicitly, as `:compact="true"`. A bare `compact`
 * compiles to an empty string, and only a declared Boolean prop turns that into
 * `true`, so React would receive `''`, which is falsy.
 */
export function defineReactIsland<P extends object> (component: ComponentType<P>) {
  return defineComponent((_props: P, { attrs }) => {
    return () => {
      const { class: className, style, ...rest } = attrs

      return h(ReactIsland, {
        class: className,
        style,
        component,
        props: toReactProps(rest),
      })
    }
  }, {
    name: `${component.displayName || component.name || 'Anonymous'}Island`,
    inheritAttrs: false,
  })
}
