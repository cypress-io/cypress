import { baseConfig, jsonConfig, nodeConfig, noFloatingPromisesConfig, noMisusedPromisesConfig, regexpConfig, undeclaredWorkspaceImports, vitestConfig } from '@packages/eslint-config'

const typeAwareFiles = ['lib/*.ts']

export default [
  ...baseConfig,
  ...regexpConfig,
  ...jsonConfig,
  ...nodeConfig,
  undeclaredWorkspaceImports(['test/**'], ['@packages/https-proxy']),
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
      'lib/agent.ts',
    ],
  },
  {
    // Specs may use sync fs and the other APIs restricted in shipped code
    files: ['test/**'],
    rules: {
      'no-restricted-properties': 'off',
      'no-restricted-syntax': 'off',
    },
  },
]
