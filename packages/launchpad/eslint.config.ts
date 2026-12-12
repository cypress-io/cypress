import { baseConfig, frontendOverrides, frontendReactConfig, graphqlConfig, jsonConfig, regexpConfig } from '@packages/eslint-config'

export default [
  ...baseConfig,
  ...regexpConfig,
  ...jsonConfig,
  ...frontendOverrides,
  frontendReactConfig(),
  ...graphqlConfig(),
  {
    files: ['**/*.cy.{js,jsx,ts,tsx}', 'cypress/**'],
    rules: {
      'cypress/unsafe-to-chain-command': 'error',
    },
  },
  {
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: __dirname,
      },
    },
  },
  {
    // frontend-shared's vite config defines `process.env` for the browser bundle
    files: ['src/**/*.vue'],
    languageOptions: {
      globals: {
        process: 'readonly',
      },
    },
  },
]
