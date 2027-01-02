# @packages/frontend-shared

Shared Vue 3 component library, TailwindCSS configuration, composables, and GraphQL fragments consumed by both `@packages/app` (browser-side UI) and `@packages/launchpad` (Electron-rendered UI). Any component or utility intended to appear identically in both apps belongs here.

## Key Commands

```bash
# Build the shared library
yarn workspace @packages/frontend-shared build

# Run component tests against a specific file or glob
yarn workspace @packages/frontend-shared cypress:run:ct -- --spec <path-to-spec>
yarn workspace @packages/frontend-shared cypress:run:ct -- --spec "<glob-pattern>"

# Generate the Shiki syntax highlighting theme
yarn workspace @packages/frontend-shared generate-shiki-theme

# Type-check
yarn workspace @packages/frontend-shared check-ts

# Lint
yarn workspace @packages/frontend-shared lint
```

## Architecture

```
src/
  assets/        Static assets (images, fonts) shared between apps
  components/    Base and higher-level Vue 3 components (inputs, cards, modals, header, etc.)
  composables/   Shared Vue composables (e.g., useExternalLink, useGraphQLClient)
  generated/     Auto-generated files: GraphQL operation types and the schema snapshot used in tests
  gql-components/ Components that are tightly coupled to specific GraphQL queries/fragments
  graphql/       urql exchanges, GraphQL client setup, and fragment definitions
  public/        Static public assets served during development
  shiki/         Syntax highlighting theme and language definitions
  store/         Shared Pinia stores
  styles/        Global CSS and Tailwind base styles
  utils/         Shared utility functions
  warning/       Warning/deprecation notification components
```

## Gotchas / Notes

- The file name picks the JSX compiler in `app`, `launchpad` and `frontend-shared`: `*.vue.tsx`, `*.vue.cy.tsx`, `*.vue.spec.tsx` and `<script lang="tsx">` in a `.vue` file are Vue JSX, and every other `.tsx` is React. `.jsx` files aren't compiled at all, so write JSX in TypeScript. A Vue JSX file without the `.vue` infix compiles as React and fails at runtime with `Objects are not valid as a React child (found: object with keys {__v_isVNode, ...})`. `makeConfig` in `vite.config.mjs` sets this up.
- Type-checking follows the same split, in two programs per package that `check-ts` runs one after the other. `tsconfig.json` is the Vue program: `vue-tsc` with `jsxImportSource: vue`, over `.vue`, `.ts` and the Vue JSX files. `tsconfig.react.json` is the React program: plain `tsc` with `jsx: react-jsx`, over every other `.tsx`. It types a `.vue` import through [`vue-sfc.react.d.ts`](./vue-sfc.react.d.ts) as a plain `DefineComponent`, because `vue-tsc` would check the SFC's template as React JSX. Leave that file out of the Vue programs, where it would hide a mistyped `.vue` import.
- Start every React `.tsx` file with `/** @jsxImportSource react */`. A Vue file that imports a React component pulls the React file into the Vue program, which would otherwise check its JSX as Vue JSX and fail with errors such as `'MyComponent' cannot be used as a JSX component`.
- Render a React component inside a Vue tree with [`src/react-island/ReactIsland.ts`](./src/react-island/ReactIsland.ts). `defineReactIsland(Component)` returns a typed Vue component (`<SettingsPageIsland :gql="data" @select="onSelect" />`) whose attributes, `data-cy` included, become React props, except `class` and `style`, which go to the container. An island is a leaf: Vue slots can't render inside it, so pass callbacks as function props, and `v-model` isn't supported. Bind boolean props explicitly (`:compact="true"`): a bare `compact` reaches React as `''`, because the island declares no runtime props for Vue to cast. Pass replaced objects to React rather than changing them in place: an in-place change re-renders the top-level component, but a `React.memo` child or a hook that depends on the object sees the same object and keeps the old value. Don't hold a React root or element in a Vue `ref`, or hand React a reactive object yourself: React breaks in production builds on Vue proxies, which is why the island unwraps its props with `toRawDeep`.
- An island renders inside urql's React `Provider`, holding the Client the Vue app installed with `app.use(urql, client)`: in `app` and `launchpad` the one `makeUrqlClient` created, and in component tests the test client `cy.mount` installs. React components inside it take `useQuery`, `useMutation` and `useSubscription` from `urql` and share the Vue app's graphcache. In `app`, take `useSubscription` from [`src/graphqlReact.ts`](../app/src/graphqlReact.ts), which logs subscriptions to `cypress:app:graphql-subscription` as the Vue one does. Write documents with `gql` from `@urql/core`, as Vue files do: codegen collects them from `.tsx` files too, and the generated `…Document` types the React hooks' results.
- React code reads the route with `useAppRoute()` and navigates with `useAppNavigate()` from [`src/react/host/navigation.ts`](./src/react/host/navigation.ts), not from `vue-router`. They reach the app's services through `HostContext`, which the island provides with the Vue app's router, so the implementation behind them can change without touching callers. A test can render `HostContext.Provider` with a fake `HostRouter` instead. Launchpad has no router, so both hooks throw there.
- Keep a GraphQL operation's name when porting a component. It names the request URL (see [`urqlExchangeNamedRoute.ts`](./src/graphql/urqlExchangeNamedRoute.ts)), and a Cloud field's operation goes to Cloud as `<operation name>_<field path>` (`makeOperationName` in data-context's `CloudDataSource.ts`). The test-runner GraphQL router in cypress-services (`packages/dashboard-server/src/routers/addTrGraphqlRouter.ts`) records every operation name in its telemetry and acts on two: `RelevantRunsDataSource_RunsByCommitShas`, from data-context's `RelevantRunsDataSource.ts`, and `Debug_currentProject_cloudProject_cloudProjectBySlug`, built from `query Debug` in app's `Debug.vue`.
- Tailwind in `launchpad` scans every file under `src/` here, specs and comments included, so any token that reads as a class name ends up in launchpad's CSS. `if (!container.value)` once added an `!important` `.container` rule. Check launchpad's built CSS when a change adds words that are also Tailwind classes.
- There are **no E2E tests** in this package — only component tests. E2E coverage comes from `app` and `launchpad` which consume these components.
- The `build` target depends on `generate-shiki-theme` (declared in `nx.targets`) — run that first if the generated theme file is missing.
- `patch-package` is applied via `postinstall` to patch a local dependency; it is nohoisted to prevent conflicts.
- The `generated/schema-for-tests.gen.json` is an nx output artifact and must exist before component tests can run type-checking correctly.
- Don't write component tests that assert computed color values for a styling-only change, such as a global rule in `src/styles/`. Pinning RGB strings from the design tokens breaks on any palette change without catching anything a reviewer wouldn't see. Check the change visually instead, with before-and-after screenshots for the pull request.

## Integration Points

For what this package depends on, read `dependencies`, `devDependencies` and `nx.implicitDependencies` in its `package.json`; for what imports it, search the repo for `'@packages/frontend-shared'` outside this package.

- `src/generated/graphql*.ts` is written by `@packages/data-context`'s `build:graphql`, and this package's `build` (`script/build.js`) builds `schema-for-tests.gen.json` from data-context's `schemas/schema.graphql`; rerun both after a schema change.
- The package has no `main` or build output for consumers: they import Vue components and composables straight from `src/`.
