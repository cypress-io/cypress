import { baseConfig, frontendDesignSystemConfig, frontendOverrides, frontendReactConfig, graphqlConfig, jsonConfig, regexpConfig } from '@packages/eslint-config'

export default [
  ...baseConfig,
  ...regexpConfig,
  ...jsonConfig,
  ...frontendOverrides,
  frontendReactConfig(),
  frontendDesignSystemConfig(),
  ...graphqlConfig(),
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
  {
    // Written by `yarn build`
    files: ['src/generated/**'],
    rules: {
      '@eslint-community/eslint-comments/require-description': 'off',
    },
  },
]
