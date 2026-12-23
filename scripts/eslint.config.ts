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
      // These CommonJS packages declare no default export in their types, but
      // ts-node's `esModuleInterop` and Node's ESM loader both supply one.
      // `esModuleInterop` in a tsconfig here would silence import-x/default too,
      // but also for our own modules, where a missing default is a real bug.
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
