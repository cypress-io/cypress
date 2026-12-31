# @packages/launchpad

The Vue 3 application rendered by Electron when a user runs `cypress open`. It is the visual Cypress desktop UI responsible for login, project selection, global and project settings, browser selection, onboarding (scaffolding `cypress.config.js`, installing dependencies), and initiating test runs.

## Key Commands

```bash
# Build production assets
yarn workspace @packages/launchpad build

# Open launchpad in cypress-in-cypress dev mode (run yarn watch from repo root first)
yarn workspace @packages/launchpad dev

# Run component tests against a specific file or glob
yarn workspace @packages/launchpad cypress:run:ct -- --spec <path-to-spec>

# Run E2E tests against a specific spec
yarn workspace @packages/launchpad cypress:run:e2e -- --spec <path-to-spec>

# Type-check
yarn workspace @packages/launchpad check-ts

# Lint
yarn workspace @packages/launchpad lint
```

## Architecture

```
src/
  components/    Launchpad-specific Vue components (project picker, browser selector, etc.)
  generated/     Auto-generated GraphQL query and fragment types
  global/        Global-mode project list (project cards, file dropzone)
  images/        Launchpad illustration assets
  setup/         Onboarding wizard steps (framework detection, config scaffolding, etc.)
  warning/       Deprecation and compatibility warning views
  welcome/       "What's New" screen shown after upgrading to a new major version
  App.vue        Root application component
  main.ts        Vite entry point
  Main.vue       Top-level layout with router-view
```

## Gotchas / Notes

- Like `@packages/app`, `start` and `watch` scripts intentionally error — always run from the repo root with `yarn watch`.
- Tests use the **cypress-in-cypress** self-testing pattern (same `CYPRESS_INTERNAL_E2E_TESTING_SELF_PARENT_PROJECT=1` env var as `app`).
- The `test` script runs component tests only (`cypress:run:ct`). The E2E specs in `cypress/e2e/` run through `cypress:run:e2e`.
- `nx.implicitDependencies` on `@packages/frontend-shared` and `@packages/data-context` means any change in those packages invalidates the launchpad build cache.

## Integration Points

For what this package depends on, read `dependencies`, `devDependencies` and `nx.implicitDependencies` in its `package.json`. Nothing imports it: other code reaches only its built `dist/`.

- `@packages/data-context`'s GraphQL server serves the built `dist/` under `/__launchpad/` (`graphql/makeGraphQLServer.ts`, through `getPathToDist('launchpad')` from `@packages/resolve-dist`), and `@packages/server`'s `lib/modes/interactive.ts` points the Electron window at that URL with `getPathToDesktopIndex`.
