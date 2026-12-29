import { baseConfig, jsonConfig, nodeConfig, noFloatingPromisesConfig, noTypeAssertionsConfig, regexpConfig, userNodeConfig, vitestConfig } from '@packages/eslint-config'
import globals from 'globals'

export default [
  ...baseConfig,
  ...regexpConfig,
  ...jsonConfig,
  ...nodeConfig,
  {
    // The config child process runs on the user's Node
    ...userNodeConfig,
    files: ['lib/plugins/child/**'],
  },
  ...vitestConfig,
  {
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: __dirname,
      },
      globals: {
        ...globals.node,
        globalThis: 'readonly',
        window: 'readonly',
      },
    },
  },
  noFloatingPromisesConfig(['lib/**/*.ts']),
  noTypeAssertionsConfig(['lib/browsers/**', 'lib/cloud/**', 'lib/util/**']),
  {
    ignores: [
      'test/support/fixtures/server/**/*',
      'lib/validations/**/*',
      // The memory profiler writes here, relative to the cwd, when specs run from this package
      'cypress/logs/**/*',
    ],
  },
]
