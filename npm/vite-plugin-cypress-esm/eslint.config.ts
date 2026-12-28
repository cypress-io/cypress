import { baseConfig, jsonConfig, nodeConfig, reactConfig, regexpConfig, vitestConfig } from '@packages/eslint-config'

export default [
  ...baseConfig,
  ...regexpConfig,
  ...jsonConfig,
  // Browser code, which has no Node globals and a browser floor
  ...nodeConfig.map((config) => ({ ...config, ignores: [...(config.ignores ?? []), 'client/**'] })),
  ...vitestConfig,
  // the component tests mount React
  reactConfig(['cypress/**/*.tsx']),
  {
    files: ['**/*.js', '**/*.ts', '**/*.tsx'],
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: __dirname,
      },
    },
  },
  {
    // The browser client logs when debugging is on and warns when a module can't
    // be proxied, and the component tests log from specs and fixtures. The Node
    // plugin in src/ logs through `debug`, so the rule stays on there.
    files: ['client/**/*.js', 'cypress/**/*.{ts,tsx}'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    // Each import statement is a syntax under test, so merging them would drop coverage
    files: ['cypress/component/importSyntax.cy.ts'],
    rules: {
      'import-x/no-duplicates': 'off',
    },
  },
]
