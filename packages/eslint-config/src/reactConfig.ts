import type { Linter } from 'eslint'
import vue from 'eslint-plugin-vue'

const isObject = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null
}

/**
 * React rules, from `@eslint-react/eslint-plugin`'s `recommended-typescript`.
 * Add the block it returns after `baseConfig`, scoped to the workspace's React
 * files. Vue JSX is still written in `.tsx` files, and React rules misread it,
 * so the rules are opt-in rather than part of `baseConfig`.
 */
export const reactConfig = (files: string[]): Linter.Config => {
  // Required on call rather than imported, so the workspaces without React
  // files don't load the plugin every time ESLint starts
  const { default: eslintReact }: typeof import('@eslint-react/eslint-plugin') = require('@eslint-react/eslint-plugin')
  const recommended = eslintReact.configs['recommended-typescript']
  const recommendedReactSettings = recommended.settings?.['react-x']

  return {
    ...recommended,
    name: '@packages/eslint-config/react',
    files,
    settings: {
      ...recommended.settings,
      'react-x': {
        ...(isObject(recommendedReactSettings) ? recommendedReactSettings : {}),
        // @cypress/react supports React 18, so the rules that steer toward
        // React 19 APIs (`no-forward-ref`, `no-context-provider`,
        // `no-use-context`) must not flag code that has to run on 18
        version: '18',
      },
    },
    rules: {
      // `recommended` makes many rules warnings, which never fail `yarn lint`,
      // so their findings would go unfixed
      ...Object.fromEntries(Object.keys(recommended.rules ?? {}).map((ruleId) => [ruleId, 'error'])),
      // An anonymous component shows up unnamed in React DevTools and in the
      // component stack of React's error messages
      '@eslint-react/no-missing-component-display-name': 'error',
      '@eslint-react/dom-no-unknown-property': 'error',
      '@eslint-react/dom-no-unsafe-target-blank': 'error',
      // Index keys only break lists whose items move, and React files here
      // index lists that are static or only appended to
      '@eslint-react/no-array-index-key': 'off',
      // These give performance advice rather than catch bugs: they flag a state
      // update in an effect, such as a mount flag, and an eager initial value
      // passed to `useState`
      '@eslint-react/set-state-in-effect': 'off',
      '@eslint-react/use-state': 'off',
      // `Children.only` and `cloneElement` still work; these discourage the
      // APIs rather than a misuse of them
      '@eslint-react/no-children-only': 'off',
      '@eslint-react/no-clone-element': 'off',
    },
  }
}

/**
 * `vueJsxIds` in `packages/frontend-shared/vite.config.mjs` compiles these
 * names as Vue JSX rather than React, and each Vue package's `tsconfig.json`
 * and `tsconfig.react.json` type-check them as Vue, so change them together.
 */
export const vueJsxFiles = ['**/*.vue.tsx', '**/*.vue.cy.tsx', '**/*.vue.spec.tsx']

/**
 * `reactConfig` for the Vue packages, app, launchpad and frontend-shared, which
 * hold React and Vue JSX side by side: React rules for every `.tsx` file except
 * the Vue JSX ones.
 */
export const frontendReactConfig = (): Linter.Config => {
  const react = reactConfig(['**/*.tsx'])

  return {
    ...react,
    name: '@packages/eslint-config/frontend-react',
    ignores: vueJsxFiles,
    rules: {
      // eslint-plugin-vue's preset applies its script rules to every file, not
      // only `.vue`, so without this React components would be checked for
      // Vue's component options, render functions and refs
      ...Object.fromEntries(Object.keys(vue.rules).map((ruleId) => [`vue/${ruleId}`, 'off'] as const)),
      ...react.rules,
    },
  }
}
