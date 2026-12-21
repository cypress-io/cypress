import type { Linter } from 'eslint'

/**
 * Reports every type assertion (`x as T`, `<T>x`) except `as const` in
 * `files`. Specs and tests are left out, so a workspace can pass a whole
 * source directory.
 */
export const noTypeAssertionsConfig = (files: string[]): Linter.Config => {
  return {
    files,
    ignores: ['**/*.spec.*', '**/*.test.*', '**/*.cy.*'],
    rules: {
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
    },
  }
}
