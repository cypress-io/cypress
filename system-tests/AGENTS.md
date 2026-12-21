This workspace (`@tooling/system-tests`) contains Cypress's suite of system (integration) tests. Each test launches the real Cypress server process against a self-contained project fixture and asserts on stdout, exit codes, and snapshots — making them as close to real-world runs as possible. Tests run in CI across Electron, Chrome, Firefox, and WebKit.

**Key Commands**

- `yarn test <name-fragment>` — preferred for local runs; runs the specs under `test/` and `test-binary/` whose file name contains the fragment (e.g. `screenshot` matches all screenshot specs). Pass a fragment, not a path: the script wraps it in `{test,test-binary}/**/*<fragment>*`, so `test/go_spec.js` matches nothing. From the repo root, `yarn test-system <name-fragment>` does the same.
- `yarn test` with no argument — runs the full system test suite; very slow and intended for CI only
- `yarn test:ci` — CI-only variant (no glob-in-dir filter); do not run locally
- `yarn build` — scaffold fixture dirs via `scripts/scaffold.js`
- `yarn projects:yarn:install` — install `node_modules` for all test projects that have a `package.json`
- `yarn update:snapshots` / `SNAPSHOT_UPDATE=1 yarn test <name-fragment>` — regenerate stdout snapshots

**Architecture**

- `test/` — Mocha specs (`.spec.ts`/`.spec.js`) run against the unbuilt Cypress app; these are the primary system test files
- `test-binary/` — Mocha specs run against the *built* Cypress binary inside Docker containers; used to test node versions, CI environments, and module API behavior
- `lib/` — Test harness library: `system-tests.ts` (the main `systemTests.it`/`systemTests.setup` wrapper), `fixtures.ts` (project scaffolding), `normalizeStdout.ts` (stdout scrubbing for snapshots), `dep-installer/` (yarn/npm install logic), `protocol-stubs/` (cloud protocol stubs), `docker.ts`
- `projects/` — Self-contained Cypress project fixtures, one directory per project; each is copied to a temp dir before the test runs
- `project-fixtures/` — Reusable fixture fragments, such as React and Angular setups, copied into projects at scaffold time via `projectFixtureDirectory` in the project's `package.json`
- `scripts/` — Internal runner helpers: `run.js` (test runner entry), `scaffold.js` (build step), `projects-yarn-install.js`, `bootstrap-docker-container.sh`

**Gotchas / Notes**

- Test projects are copied to a temp directory *outside* the monorepo before each run, so they do not inherit monorepo `node_modules`. Dependencies needed inside a project must be declared in that project's own `package.json`.
- A small set of common packages (`lodash`, `debug`, etc.) is scaffolded automatically for all projects via `scaffoldCommonNodeModules` in `lib/fixtures.ts` — these do not need to be listed in project `package.json` files.
- To keep the browser open after a run for debugging: pass `--no-exit` to the test command (e.g. `yarn test go_spec --browser chrome --no-exit`).
- Tests under `test/` need the monorepo built first (compiled packages, the dev Electron app, and `cli/dist`). Local installs build it in postinstall; cloud containers that set `CI` skip that step. See [Running system tests](../AGENTS.md#running-system-tests).
- `test-binary/` specs require a built Cypress `.zip` and a running Docker daemon; they should not be run locally without the full build artifact.
- Snapshot mismatches on Retina displays can occur when updating screenshots; set `SNAPSHOT_BROWSER=chrome` when running `SNAPSHOT_UPDATE=1` on a Retina machine.
- `UPDATE_LOCK_FILE=1` allows `yarn.lock`/`package-lock.json` inside a project fixture to be updated and synced back from the temp dir. Regenerate fixture lockfiles with `UPDATE_LOCK_FILE=1 yarn workspace @tooling/system-tests projects:yarn:install`, after `yarn build`: some fixtures depend on `cypress@file:../../../cli/build`, and their lockfile copies the dependency list from `cli/build/package.json`. Without a fresh build that directory is missing or stale, and the lockfile records the old CLI dependencies.
- The `pretest` / `pretest:ci` hooks run `yarn gulp ensureCloudValidations` — this must pass before tests execute.
- **Fixture projects are linted for correctness only.** `projects/**` and `project-fixtures/**` are sample user apps, and snapshots assert on line and column numbers inside them, so `eslint.config.ts` turns off every rule whose `meta.type` is `layout` or whose `meta.fixable` is `whitespace` (computed from `baseConfig` and the fixtures' `reactConfig` block, so a layout rule added to either later is off here too; the second check catches whitespace-only rules a plugin types `suggestion`, such as `mocha/consistent-spacing-between-blocks`), stops reporting unused `eslint-disable` directives (deleting one moves every line below it), and turns off rules that flag ordinary user-app code. `@typescript-eslint/consistent-type-imports` is off as well: Angular resolves a constructor parameter's type to a DI token at runtime, so a type-only import breaks the app. So is `cypress/no-unnecessary-waiting`: fixture specs wait on purpose to produce the timings, videos, command logs and mid-wait errors that system tests assert on. So are `mocha/consistent-structure` (which reports duplicate sibling hooks) and `mocha/no-return-and-done`: fixture specs exercise how the runner orders sibling hooks and reports a test that both returns a promise and takes `done`. So is `cypress/unsafe-to-chain-command`: fixture specs chain off actions the way user specs do, and some of those chains build the command logs and errors that system tests assert on. Files that fail to parse on purpose are in `ignores`, and fixture `package.json` files are left out of `jsonConfig` because they mirror the projects they stand in for. Don't run a bulk `eslint --fix` over the fixtures to clear a new rule; fix each violation by hand and rerun the affected system tests.
- **Snapshots are never pruned.** `lib/snapshot.ts` only adds and overwrites entries in `__snapshots__/`, so a run that skips browser-gated tests leaves their snapshots alone. When you rename or remove a test, delete its snapshot entry by hand. With `CI` set, a test with no stored snapshot fails with `Cannot store new snapshot` instead of recording one, unless `SNAPSHOT_UPDATE=1` is also set.
