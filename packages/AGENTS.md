# Packages Workspace

## Purpose

The `packages/` workspace contains all first-party Cypress packages that make up the Cypress monorepo. These packages are the implementation of the Cypress test runner, its tooling, and supporting infrastructure. Each package is a standalone npm package (scoped under `@packages/`) consumed by the Cypress binary build, by each other, and in some cases by the public.

## Package Map

The directories under `packages/` are the list of packages. For a one-line orientation to each, see [Architecture](../AGENTS.md#architecture) in the root `AGENTS.md`, and read a package's own `AGENTS.md` before working in it.

## Workspace Commands

```bash
# Run tests targeting a specific file (vitest packages)
yarn workspace @packages/<name> test -- <path-to-spec>

# Run tests targeting a specific file glob (vitest packages)
yarn workspace @packages/<name> test -- "<glob-pattern>"

# Build a specific package
yarn workspace @packages/<name> build

# Run lint for a specific package
yarn workspace @packages/<name> lint

# Type-check a specific package
yarn workspace @packages/<name> check-ts

# Run all package builds (from repo root)
yarn build
```

## Notes

- Most packages publish both CJS (`cjs/`) and ESM (`esm/`) builds; the `main` field points to CJS and `module` to ESM.
- Do not build `.js` files by hand. Whether a package needs a pre-build is decided by where its `main` points. A few still point at tracked source and resolve TypeScript at require time, through an `@packages/ts/register` shim, through `tsx`, or straight at a `.ts` entry, and those need no build. That is the legacy pattern and is being retired: most Node-side packages now point `main` at build output under `cjs/`, `esm/`, or `dist/`, and a package cannot run its tests until every first-party dependency resolved that way has been built. Check the dependency's own `main` rather than assuming either way.
- A missing dependency build surfaces as `Failed to resolve entry for package "@packages/x"` from `vite:import-analysis`, which reads like a malformed `package.json` rather than a missing build. Each run only names the next one, so a fresh worktree can need several builds in turn — see [`network/AGENTS.md`](./network/AGENTS.md) for a worked example. A full root `yarn` runs a lerna build and covers this; `yarn clean` or an interrupted install is what leaves you short.
- The browser bundles always need building, by `yarn watch` from the repo root. The `dev:watch` task in `scripts/gulp/gulpfile.ts` says which bundles it builds.
- Many packages use `vitest` for unit tests; others run Cypress component and E2E tests (cypress-in-cypress pattern). A package's `package.json` scripts say which: a `cypress:run:ct` script means Cypress component tests, and a `vitest.config.*` at its root means Vitest.
- The `nohoist` workspace option prevents specific dependencies from being hoisted to the monorepo root. Check the package's own `package.json` `workspaces.nohoist` rather than assuming; `driver` nohoists everything (`["*"]`).
- Packages that depend on generated GraphQL types (from `data-context`) must run `yarn build:graphql` before type-checking will pass.
- **When adding or removing a package under `packages/`**, regenerate the path map with `yarn gulp makePathMap` (from the repo root). This rewrites the auto-generated [`scripts/gulp/monorepoPaths.ts`](../scripts/gulp/monorepoPaths.ts), produced by [`scripts/gulp/utils/makePathMap.ts`](../scripts/gulp/utils/makePathMap.ts) from an enumeration of `packages/*` — do not hand-edit it. `yarn dev` regenerates it too, but run the task explicitly so the change is committed alongside the package addition.
