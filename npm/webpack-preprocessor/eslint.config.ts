import { baseConfig, jsonConfig, nodeConfig, regexpConfig, vitestConfig } from '@packages/eslint-config'
import globals from 'globals'

export default [
  ...baseConfig,
  ...regexpConfig,
  ...jsonConfig,
  ...nodeConfig,
  ...vitestConfig,
  {
    ignores: [
      // deliberately invalid input for the compile-error e2e run and the unit tests
      'cypress/tests/e2e/compile-error.js',
      'test/fixtures/**',
      'test/_test-output/**',
    ],
  },
  {
    files: ['**/*.js', '**/*.ts'],
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: __dirname,
      },
      globals: {
        ...globals.node,
      },
    },
  },
  {
    // Build scripts run once from the command line, where sync fs is simpler and blocks nothing else
    files: ['scripts/**'],
    rules: {
      'no-restricted-syntax': 'off',
    },
  },
]
