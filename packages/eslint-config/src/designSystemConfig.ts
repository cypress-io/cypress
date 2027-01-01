import type { ESLint, Linter } from 'eslint'
import { vueJsxFiles } from './reactConfig'

/**
 * `@cypress-design/eslint-plugin` rules for the React files given:
 * `no-windicss`, and `static-icon-color`, which reports an icon color that
 * Tailwind can't find and so never generates a class for. The plugin's
 * `deprecate-imports` rules are deprecated and stay off.
 */
export const designSystemConfig = (files: string[], ignores: string[] = []): Linter.Config => {
  // Required on call rather than imported, so the workspaces that don't use the
  // design system don't load the plugin every time ESLint starts
  const cypressDesign: ESLint.Plugin = require('@cypress-design/eslint-plugin')

  return {
    name: '@packages/eslint-config/design-system',
    files,
    ignores,
    plugins: { '@cypress-design': cypressDesign },
    rules: {
      '@cypress-design/no-windicss': 'error',
      '@cypress-design/static-icon-color': 'error',
    },
  }
}

/**
 * `designSystemConfig` for the Vue packages, app, launchpad and
 * frontend-shared: every `.tsx` file except the Vue JSX ones, the same files
 * `frontendReactConfig` covers.
 */
export const frontendDesignSystemConfig = (): Linter.Config => {
  return {
    ...designSystemConfig(['**/*.tsx'], vueJsxFiles),
    name: '@packages/eslint-config/frontend-design-system',
  }
}
