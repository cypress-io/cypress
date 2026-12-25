import { builtinRules } from 'eslint/use-at-your-own-risk'
import { baseConfig, chaiFriendlyConfig, jsonConfig, mochaConfig, nodeConfig, reactConfig, regexpConfig } from '@packages/eslint-config'
import globals from 'globals'

const fixtureDirs = ['projects/**', 'project-fixtures/**']
// Every JSX file under the fixtures belongs to a React or Next.js project. The
// Next.js projects also write pages as JSX in `.js` files
const fixtureReactFiles = [
  ...fixtureDirs.map((dir) => `${dir}/*.{jsx,tsx}`),
  'project-fixtures/next/**/*.js',
  'projects/nextjs-*/**/*.js',
]

const fixtureReactConfig = reactConfig(fixtureReactFiles)

const plugins = Object.assign({}, ...[...baseConfig, fixtureReactConfig].map((config) => config.plugins ?? {}))

const ruleMeta = (ruleId: string) => {
  const slash = ruleId.lastIndexOf('/')
  const rule = slash === -1
    ? builtinRules.get(ruleId)
    : plugins[ruleId.slice(0, slash)]?.rules?.[ruleId.slice(slash + 1)]

  return rule?.meta
}

// Plugins don't always type a whitespace-only rule `layout`, so a whitespace
// autofix counts too
const isLayoutRule = (ruleId: string) => {
  const meta = ruleMeta(ruleId)

  return meta?.type === 'layout' || meta?.fixable === 'whitespace'
}

const layoutRulesOff = (configs: typeof baseConfig) => {
  return Object.fromEntries(
    configs
    .flatMap((config) => Object.keys(config.rules ?? {}))
    .filter(isLayoutRule)
    .map((ruleId) => [ruleId, 'off']),
  )
}

export default [
  ...baseConfig,
  ...regexpConfig,
  // Fixture package.json files keep the layout and key order of the user
  // projects they stand in for
  ...jsonConfig.map((config) => ({ ...config, ignores: [...(config.ignores ?? []), ...fixtureDirs] })),
  // Fixtures are user projects with their own dependencies and Node, and
  // n/no-extraneous-import crashes resolving their tsconfig files
  ...nodeConfig.map((config) => ({ ...config, ignores: [...(config.ignores ?? []), ...fixtureDirs] })),
  // The harness specs run on mocha, and fixture projects keep Cypress specs
  // wherever their custom spec patterns point
  ...mochaConfig.map((block) => ({ ...block, files: ['test/**', 'test-binary/**', 'lib/**', ...fixtureDirs] })),
  {
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: __dirname,
      },
      globals: {
        ...globals.node,
        // made global in `lib/spec_helper`
        expect: 'readonly',
        mockery: 'readonly',
        nock: 'readonly',
        proxyquire: 'readonly',
        root: 'readonly',
        sinon: 'readonly',
        supertest: 'readonly',
      },
    },
    rules: {
      // the harness reports progress and run results straight to the terminal
      'no-console': 'off',
      // the harness, its specs and scripts are test tooling, where sync fs costs users nothing
      'no-restricted-syntax': 'off',
    },
  },
  {
    files: ['scripts/**/*.js'],
    languageOptions: {
      sourceType: 'commonjs',
    },
  },
  {
    // Sample user apps, written the way users write them. System-test snapshots
    // assert on line and column numbers inside them, so a formatting fix or a
    // removed eslint-disable comment can shift a snapshot: only correctness
    // rules apply here.
    files: fixtureDirs,
    linterOptions: {
      reportUnusedDisableDirectives: 'off',
    },
    rules: {
      ...layoutRulesOff(baseConfig),
      // Angular resolves a constructor parameter's type to a DI token at
      // runtime, so a type-only import erases the token and the app fails to
      // compile (NG2003)
      '@typescript-eslint/consistent-type-imports': 'off',
      // these flag the way users write their apps rather than bugs
      '@eslint-community/eslint-comments/require-description': 'off',
      '@typescript-eslint/ban-ts-comment': 'off',
      'import-x/no-duplicates': 'off',
      'no-restricted-properties': 'off',
      'no-restricted-syntax': 'off',
      'prefer-const': 'off',
      'prefer-rest-params': 'off',
      'unicorn/no-useless-spread': 'off',
      'unicorn/throw-new-error': 'off',
      'vue/require-default-prop': 'off',
      'cypress/no-and': 'off',
      // fixture specs produce the timings, videos, command logs and mid-wait
      // errors that system tests assert on, so their fixed waits are the
      // scenario under test
      'cypress/no-unnecessary-waiting': 'off',
      // fixture specs exercise how the runner orders sibling hooks and how it
      // reports a test that both returns a promise and takes `done`, so those
      // patterns are the scenario under test
      'mocha/consistent-structure': 'off',
      'mocha/no-return-and-done': 'off',
      // Cypress runs each spec in its own mocha run, so a user's root hooks
      // reach only that spec, and fixture specs exercise how the runner
      // handles them
      'mocha/no-root-hooks': 'off',
      // fixture specs chain off actions the way user specs do, and some of
      // those chains build the command logs and errors that system tests
      // assert on
      'cypress/unsafe-to-chain-command': 'off',
      // import-x cannot parse the `.d.mts` types of @vitejs/plugin-vue
      'import-x/default': 'off',
      'import-x/namespace': 'off',
    },
  },
  {
    // Specs that check the preprocessor compiles their syntax, so their
    // bindings exist only to be compiled
    files: ['projects/ids/cypress/**'],
    rules: {
      '@typescript-eslint/no-unused-vars': 'off',
    },
  },
  fixtureReactConfig,
  {
    files: fixtureReactFiles,
    rules: {
      // the fixture block above turns off baseConfig's layout rules, but the
      // React plugin is only loaded for these files
      ...layoutRulesOff([fixtureReactConfig]),
      // some fixtures mount with the legacy `ReactDOM.render`, which React 18
      // still runs, the way apps written before `createRoot` do
      '@eslint-react/dom-no-render': 'off',
    },
  },
  // The harness asserts with chai, and fixture projects keep specs wherever
  // their custom spec patterns point, outside the shared test globs
  chaiFriendlyConfig(['lib/**', ...fixtureDirs]),
  {
    // These configs reference `require` or `import.meta.resolve` as a bare
    // statement, which throws unless they load in the module system under test
    files: ['projects/config-cjs-and-esm/**/cypress.config.*'],
    rules: {
      'chai-friendly/no-unused-expressions': 'off',
    },
  },
  {
    ignores: [
      // generated by `yarn build` from the project directories
      'lib/fixtureDirs.ts',
      // generated from the Cypress Cloud API
      'lib/validations/**',
      // scaffold output that must match what the scaffold tool generates
      'projects/pristine*/expected-cypress-*/**',
      // vendored third-party code
      'projects/e2e/static/jquery.js',
      // These Vite scaffold files disable `@typescript-eslint/ban-types`, which
      // typescript-eslint has removed, and ESLint reports a disable directive
      // for an unknown rule as an error
      'projects/vue3-vite-ts-*/src/env.d.ts',
      // the `*.vue` shim Vue CLI scaffolds, whose `DefineComponent<{}, {}, any>`
      // trips @typescript-eslint/no-empty-object-type
      'projects/vue3-webpack-ts-*/shims-vue.d.ts',
      // invalid on purpose: system tests assert on the errors they produce
      'project-fixtures/react/src/AppCompilationError.cy.jsx',
      'projects/config-with-ts-module-error/cypress.config.ts',
      'projects/config-with-ts-syntax-error/cypress.config.ts',
      'projects/e2e/cypress/e2e/stdout_exit_early_failing.cy.js',
      'projects/e2e/cypress/e2e/typescript_syntax_error.cy.ts',
      'projects/e2e/lib/fail.js',
      'projects/e2e/static/fail.js',
      'projects/failures/cypress/e2e/syntax_error.js',
      'projects/no-specs-babel-conflict/src/Invalid.jsx',
      'projects/no-specs/src/Invalid.jsx',
      'projects/plugins-root-syntax-error/cypress.config.js',
      'projects/qwik-app/cypress-ct-bad-missing-value/**',
      'projects/qwik-app/cypress-ct-bad-syntax/**',
      // `cy.fixture` data written as bare object literals, not modules
      'projects/todos/tests/_fixtures/**/*.js',
    ],
  },
]
