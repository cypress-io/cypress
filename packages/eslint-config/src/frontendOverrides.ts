/* Rule overrides shared by the Vue frontend packages: app, launchpad and frontend-shared */
import type { InfiniteDepthConfigWithExtends } from 'typescript-eslint'

export const frontendOverrides = [
  {
    // Components only: `.vue` files and React `.tsx` components. Not `.ts`,
    // because modules like the urql client import browser-safe values from
    // data-context, and not specs, which mount components with its test stubs
    files: ['**/*.vue', '**/*.tsx'],
    ignores: ['**/*.cy.tsx', '**/*.spec.tsx'],
    rules: {
      // A later block that sets this rule replaces these options instead of
      // merging with them, so add new patterns here rather than in a consumer
      '@typescript-eslint/no-restricted-imports': ['error', {
        patterns: [
          {
            group: ['@packages/data-context', '@packages/data-context/*'],
            allowTypeImports: true,
            message: 'data-context is server-side; a component may only borrow its types.',
          },
        ],
      }],
    },
  },
] satisfies InfiniteDepthConfigWithExtends[]
