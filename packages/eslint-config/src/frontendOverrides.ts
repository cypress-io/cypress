/* Rule overrides shared by the Vue frontend packages: app, launchpad and frontend-shared */
import type { InfiniteDepthConfigWithExtends } from 'typescript-eslint'

export const frontendOverrides = [
  {
    // Not `.ts`: modules like the urql client import browser-safe values from
    // data-context. Not specs or Cypress support files: they mount components
    // with its test stubs
    files: ['**/*.vue', '**/*.tsx'],
    ignores: ['**/*.cy.tsx', '**/*.spec.tsx', '**/cypress/**'],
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
