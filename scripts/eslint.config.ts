import { baseConfig, jsonConfig, nodeConfig, regexpConfig, vitestConfig } from '@packages/eslint-config'
import globals from 'globals'

export default [
  ...baseConfig,
  ...regexpConfig,
  ...jsonConfig,
  ...nodeConfig,
  ...vitestConfig.map((block) => ({ ...block, files: ['unit/**/*.spec.{js,ts}'] })),
  {
    settings: {
      // The types of these CommonJS packages have no default export, but ts-node
      // and Node's ESM loader both supply one. Setting `esModuleInterop` in a
      // tsconfig instead would also hide missing defaults in our own modules.
      'import-x/ignore': ['node_modules[\\\\/](?:@types[\\\\/])?(?:chokidar|fs-extra|semver)[\\\\/]'],
    },
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: __dirname,
      },
      globals: globals.node,
    },
    rules: {
      // build, release and CI scripts report progress straight to the terminal
      'no-console': 'off',
      // they run once from the command line, where sync fs is simpler and blocks nothing else
      'no-restricted-syntax': 'off',
    },
  },
]
