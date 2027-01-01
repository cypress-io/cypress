import type { ESLint, Linter } from 'eslint'
import { vueJsxFiles } from './reactConfig'

/**
 * The rules are listed rather than spread from the plugin's `recommended`
 * config, which leaves out `static-icon-color`. Its `deprecate-imports` rules
 * are deprecated, so they stay off.
 */
export const designSystemConfig = (files: string[], ignores: string[] = []): Linter.Config => {
  // Required on call rather than imported, so the workspaces that don't opt in
  // don't load the plugin every time ESLint starts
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
 * `designSystemConfig` for the same files `frontendReactConfig()` covers.
 */
export const frontendDesignSystemConfig = (): Linter.Config => {
  return {
    ...designSystemConfig(['**/*.tsx'], vueJsxFiles),
    name: '@packages/eslint-config/frontend-design-system',
  }
}
