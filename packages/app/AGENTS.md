# @packages/app

The main Vue 3 front-end for the Cypress browser-side UI. It renders the specs list, runner toolbar, Studio panel, test replay controls, and settings screens that appear inside the Cypress-controlled browser window during `cypress open`.

## Key Commands

```bash
# Build production assets
yarn workspace @packages/app build

# Open the app in cypress-in-cypress dev mode (run from repo root first with yarn watch)
yarn workspace @packages/app dev

# Run component tests against a specific file or glob
yarn workspace @packages/app cypress:run:ct -- --spec <path-to-spec>

# Run E2E tests against a specific spec
yarn workspace @packages/app cypress:run:e2e -- --spec <path-to-spec>

# Type-check
yarn workspace @packages/app check-ts

# Lint
yarn workspace @packages/app lint
```

## Architecture

```
src/
  components/    General-purpose UI components used across the app
  composables/   Vue composables (reactive state helpers)
  debug/         Debug panel views
  generated/     Auto-generated GraphQL fragment and query types
  layouts/       Top-level Vue layout wrappers
  navigation/    Sidebar and navigation components
  pages/         Route-level page components (one per view)
  prompt/        `cy.prompt` modals, rendered from the Cloud-delivered cy-prompt bundle
  router/        Vue Router configuration
  runner/        AUT iframe container and runner toolbar components
  runs/          Cypress Cloud runs list and run details views
  settings/      Project and global settings views
  specs/         Specs list, spec search, and spec creation UI
  store/         Pinia stores for local UI state
  studio/        Studio panel and code generation UI
```

## Gotchas / Notes

- The app uses Vite for building but is **not** started directly — run `yarn watch` from the **repo root**, which spawns the Gulp pipeline. The `start` and `watch` scripts in this package intentionally error out to enforce this.
- Tests use a **cypress-in-cypress** self-testing pattern (canonical description; other packages point here): the app itself is the AUT. Two env vars are involved and they are not the same one. The outer process is started by the `cypress:run-cypress-in-cypress` script with `CYPRESS_INTERNAL_E2E_TESTING_SELF_PARENT_PROJECT=1`; the inner, unprefixed `INTERNAL_E2E_TESTING_SELF_PARENT_PROJECT=true` is handed to the child Cypress process via `--expose`. To see which other workspaces use the same pair, search `package.json` files for `INTERNAL_E2E_TESTING_SELF_PARENT_PROJECT`.
- The `test` script is a no-op (`echo 'ok'`) — use `cypress:run:ct` or `cypress:run:e2e` directly.
- Module Federation (`@module-federation/runtime`) loads the Studio and `cy.prompt` bundles at runtime (`src/studio/StudioPanel.vue`, `src/prompt/*Modal.vue`). The driver and reporter come instead from the runner's `cypress_runner.js`, which `src/runner/injectBundle.ts` adds as a script tag and which exposes them on `window.UnifiedRunner`.
- `CYPRESS_SNAPSHOT_UPDATE=1` triggers mocha event snapshot updates during the dedicated snapshot E2E run.

## Integration Points

For what this package depends on, read `dependencies`, `devDependencies` and `nx.implicitDependencies` in its `package.json`; for what imports it, search the repo for `'@packages/app'` outside this package.

- `@packages/server` serves the built `dist/` to the browser, finding it through `getPathToDist('app')` from `@packages/resolve-dist` (`packages/server/lib/routes.ts`).
