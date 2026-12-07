import { baseConfig, jsonConfig, nodeConfig, noFloatingPromisesConfig, noMisusedPromisesConfig, regexpConfig, vitestConfig } from '@packages/eslint-config'

const typeAwareFiles = ['lib/**/*.ts']

export default [
  ...baseConfig,
  ...regexpConfig,
  ...jsonConfig,
  ...nodeConfig,
  ...vitestConfig,
  {
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: __dirname,
      },
    },
  },
  noFloatingPromisesConfig(typeAwareFiles),
  {
    ...noMisusedPromisesConfig(typeAwareFiles),
    // Fixing these hits changes how a failure is handled, so each gets a change of its own
    ignores: [
      'lib/server.ts',
    ],
  },
  {
    // Keeps esm/ loadable by anyone importing it through Node's ESM loader, which won't guess a missing extension
    files: ['lib/**/*.ts'],
    rules: {
      'n/file-extension-in-import': ['error', 'always'],
    },
  },
]
