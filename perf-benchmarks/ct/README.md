# Component-testing benchmark

The component-testing (CT) side of the benchmark: a deterministic generator for a React 18 + TypeScript component library in three sizes, the same 12 specs for Cypress and for Playwright CT, and a materializer that turns (tool, version, bundler, size) into a standalone, ready-to-run project under `/home/user/bench-work/projects/ct/`.

```
ct/
  generator/
    generate.mjs     node generate.mjs --size S|M|L --out <dir>
    areas.mjs        the 12 feature areas, their records and word lists
    kinds/           templates for generated components, area data and context
    static/src/      fixed code: theme, hooks, utils, global CSS, the 12 core panels
  templates/
    cypress/         cypress/component/FeatureNN.cy.tsx, support files, tsconfig
    cypress-support/ component.react18.tsx (13.17.0) and component.react.tsx (14+)
    webpack/         webpack.config.js, babel.config.json
    vite/            vite.config.mts
    playwright/      playwright.config.ts, playwright/index.{html,tsx},
                     playwright/component/FeatureNN.spec.tsx
  locks/             the package-lock.json of every install, reused with `npm ci`
  materialize.mjs    builds projects
  verify.mjs         runs every spec once per project and reports pass counts
```

Three files are verbatim copies from `e2e/`. `materialize.mjs` refuses to run if they drift:

- `templates/cypress/cypress/bench/events.ts`, imported by every `cypress.config.ts`.
- `templates/cypress/cypress/support/bench-open-mode.ts`, imported by the support file. It does nothing in `cypress run`.
- `templates/playwright/playwright/bench-reporter.ts`, the first Playwright reporter.

## The generated library

`generate.mjs` writes `<out>/src` (replacing any previous one) and `<out>/ct-manifest.json`. The same size always produces byte-identical output: every random choice comes from a mulberry32 PRNG seeded from the area name and size.

A *component* is a `<Name>/<Name>.tsx` folder under `src/components`. Each one has a CSS module next to it.

| Size | Components | Component LOC | All TS/TSX LOC | CSS LOC | Components per feature |
| --- | --- | --- | --- | --- | --- |
| S | 40 | 3,836 | 5,017 | 3,494 | 3–4 |
| M | 160 | 14,659 | 15,840 | 12,298 | 13–14 |
| L | 480 | 44,661 | 45,842 | 36,563 | 40 |

LOC counts non-blank lines. *Component LOC* is the component files only; *all TS/TSX* adds the features, shared hooks and utils, and the area data and context modules.

### Structure

The library is split into 12 areas: customers, invoices, orders, bookings, account, onboarding, projects, inventory, notifications, expenses, support and analytics. `src/features/Feature01.tsx` … `Feature12.tsx` each render one area:

- **The core panel:** one hand-written component per area, identical in every size. It is what the specs exercise, for example `CustomerDirectory`, `InvoiceEditor` or `BookingScheduler`.
- **`<Area>Overview`:** a generated composite that provides the area's context and renders the rest of the area's generated tree. That tree goes from the overview through collapsible and tabbed sections (nested two deep in L) down to leaf widgets.

Leaf widgets come from 10 kinds: stat tile with sparkline, status breakdown, sortable and paginated table with row selection, searchable list with keyboard navigation, validated form, modal details dialog, activity feed, month calendar, filter bar with saved views, and milestone tracker. They use hooks (`useState`, `useMemo`, `useCallback`, `useEffect`, `useRef` and the shared custom hooks), the area's React context, CSS modules, `clsx` and `date-fns`. Each generated component averages about 90 lines.

Every component belongs to exactly one area. `generate.mjs` follows the import graph from each feature and fails unless the 12 features import disjoint sets of components that together cover all of them; `ct-manifest.json` records each feature's count. The only code shared between features is non-component infrastructure: `theme/ThemeContext.tsx`, six hooks in `hooks/`, `utils/format.ts` and `styles/global.css`.

All dates are fixed or relative to a fixed "now" (`2026-11-01 12:00` local time), so rendered text never depends on the day the benchmark runs.

CSS modules are imported as `import * as styles from './X.module.css'` with camelCase class names. That form works unchanged with css-loader 7, whose default is named exports, and with Vite.

## The specs

12 spec files with 5 tests each, 60 tests in all. They are identical for every size and every Cypress version. The file name, `describe` title and test titles are the same in Cypress and Playwright.

| Spec | Core panel | What the tests do |
| --- | --- | --- |
| Feature01 · Customer directory | `CustomerDirectory` | type to filter, select a plan, empty state, open and close a detail card |
| Feature02 · Invoice editor | `InvoiceEditor` | edit quantities, add and remove line items, tax and payment-term selects |
| Feature03 · Order table | `OrderTable` | sort by column (`aria-sort`), filter by status, paginate |
| Feature04 · Booking scheduler | `BookingScheduler` | pick a day, party size and slot, confirm or cancel in a modal |
| Feature05 · Notification preferences | `NotificationPreferences` | checkboxes, selects, dirty tracking, `onSave` callback, reset |
| Feature06 · Signup wizard | `SignupWizard` | multi-step form validation, back keeps values, `onComplete` callback |
| Feature07 · Project board | `ProjectBoard` | move cards between columns, add a card, work-in-progress limit |
| Feature08 · Inventory manager | `InventoryManager` | low-stock badges, add-product modal with validation, stock stepper |
| Feature09 · Notification center | `NotificationCenter` | tabs, unread badge, mark read, mark all, dismiss |
| Feature10 · Expense tracker | `ExpenseTracker` | add expenses, validation, category filter, over-budget warning |
| Feature11 · Support ticket | `TicketThread` | character counter, send replies, internal notes, resolved lock |
| Feature12 · Analytics dashboard | `AnalyticsDashboard` | range select, compare deltas, metric toggle, accordion |

Cypress specs mount with `cy.mount` and select elements by `data-test`. The only per-version file is `cypress/support/component.tsx`, which imports `mount` from `cypress/react18` on 13.17.0 and from `cypress/react` on 14.5.4 and later. Callbacks use `cy.stub().as(...)`.

The Playwright twins use each tool's idiomatic API for the same action: `fill` for `type`, `selectOption` for `select`, `getByTestId` with `testIdAttribute: 'data-test'`, a plain array plus `expect.poll` for `cy.stub`, and web-first assertions for `should`. Neither tool uses fixed waits.

## Tracks and pinned versions

Every combo has an exact `package.json` (written by `materialize.mjs`) and a saved lockfile in `locks/`.

| Combo | Tool | Bundler | Just-in-time compile |
| --- | --- | --- | --- |
| `cy-13.17.0-webpack` | Cypress 13.17.0 | webpack | off (version default) |
| `cy-13.17.0-webpack-jit` | Cypress 13.17.0 | webpack | on (`experimentalJustInTimeCompile: true`) |
| `cy-14.5.4-webpack` | Cypress 14.5.4 | webpack | on (version default) |
| `cy-15.21.2-webpack` | Cypress 15.21.2 | webpack | on (version default) |
| `cy-16.5.0-webpack` | Cypress 16.5.0 | webpack | on (version default) |
| `cy-13.17.0-vite5` | Cypress 13.17.0 | Vite 5 | n/a |
| `cy-14.5.4-vite5` | Cypress 14.5.4 | Vite 5 | n/a |
| `cy-15.21.2-vite5` | Cypress 15.21.2 | Vite 5 | n/a |
| `cy-15.21.2-vite8` | Cypress 15.21.2 | Vite 8 | n/a |
| `cy-16.5.0-vite8` | Cypress 16.5.0 | Vite 8 | n/a |
| `pw-ct-1.62.1` | Playwright CT 1.62.1 | Vite 8 (bundled by Playwright) | n/a |

The JIT defaults come from each binary's config: 13.17.0 has `experimentalJustInTimeCompile` defaulting to `false`; 14.5.4, 15.21.2 and 16.5.0 have `justInTimeCompile` defaulting to `true`. Only the 13.17.0 JIT variant sets it; every other Cypress option is left at its default.

Pinned versions:

- **Every project:** `react` and `react-dom` 18.3.1, `date-fns` 4.4.0, `clsx` 2.1.1, `typescript` 5.6.3, `@types/react` 18.3.32, `@types/react-dom` 18.3.7, `@types/node` 22.19.1.
- **Cypress projects:** `cypress` at the combo's version, installed with `CYPRESS_INSTALL_BINARY=0` (the binaries are already in `~/.cache/Cypress`). The project needs the package so the bundler can resolve `cypress/react`.
- **webpack:** `webpack` 5.113.0, `webpack-dev-server` 5.2.7, `babel-loader` 10.1.1, `@babel/core` 7.29.16, `@babel/preset-env` 7.29.14, `@babel/preset-react` 7.29.7, `@babel/preset-typescript` 7.29.16, `css-loader` 7.1.5, `style-loader` 4.0.0. No `html-webpack-plugin`: Cypress's webpack dev server falls back to the copy it bundles, so the project does not need one.
- **Vite 5:** `vite` 5.4.21 (esbuild 0.21.5), `@vitejs/plugin-react` 4.7.0, whose peer range is `^4.2.0 || ^5.0.0 || ^6.0.0 || ^7.0.0`.
- **Vite 8:** `vite` 8.4.0 (rolldown 1.3.4), `@vitejs/plugin-react` 6.3.0, whose peer range is `vite ^8.0.0` (checked with `npm view`). Cypress 16.5.0's Vite dev server requires Vite 8; 15.21.2 accepts 5 and 8.
- **Playwright CT:** `@playwright/experimental-ct-react` 1.62.1 and `@playwright/test` 1.62.1, with `vite` 8.4.0 and `@vitejs/plugin-react` 6.3.0 pinned at the top level (the versions Playwright's own ranges resolve to).

Bundler configuration is the minimum each bundler needs, with defaults otherwise:

- `webpack.config.js`: `resolve.extensions`, `babel-loader` for `.js/.jsx/.ts/.tsx` outside `node_modules`, `style-loader` + `css-loader` for `.css`. Cypress finds it in the project root. `babel.config.json` uses `@babel/preset-env` with no targets (its default), `@babel/preset-react` with the automatic runtime, and `@babel/preset-typescript`. `babel-loader`'s cache stays off (its default).
- `vite.config.mts`: `plugins: [react()]`. The `.mts` extension keeps the config ESM in a project without `"type": "module"`, which Cypress 13 needs to load `cypress.config.ts`.
- `cypress.config.ts`: a plain object with `component.devServer: { framework: 'react', bundler }` and `setupNodeEvents` calling `registerBenchEvents(on)`.
- `playwright.config.ts`: `testDir: './playwright/component'`, reporters `./playwright/bench-reporter.ts` and `list`, `retries: 0`, `fullyParallel: false`, `testIdAttribute: 'data-test'`, `launchOptions.executablePath` = `BENCH_CHROME` or Chrome for Testing 157, `trace`/`video` from `PW_TRACE`/`PW_VIDEO` (default `off`), `screenshot: 'only-on-failure'`. The viewport is set to 500×500, Cypress CT's default, so both tools lay out the same page. Workers come from the CLI.

### Caches

Nobody added a persistent cache. The ones the tools create by default live inside each size's project, so the harness can delete them for cold runs:

- **Vite (Cypress):** `node_modules/.vite` (Vite's default `cacheDir`; Cypress sets the project as the Vite root).
- **Playwright CT:** `playwright/.cache` (Playwright's default `ctCacheDir`).
- **webpack:** none on disk. webpack 5 keeps its cache in memory in development mode, and `babel-loader` caching is off.

`materialize.mjs` deletes all three whenever it rebuilds a project.

## Materializing projects

```bash
cd perf-benchmarks
node ct/materialize.mjs --list                                # every combo id
node ct/materialize.mjs --combo cy-13.17.0-webpack-jit --size L
node ct/materialize.mjs --combo cy-15.21.2-vite8,pw-ct-1.62.1 --sizes S,M,L
node ct/materialize.mjs --all --sizes S,M,L
node ct/materialize.mjs --install-only --all                  # just the installs
```

Each project lands in `/home/user/bench-work/projects/ct/<combo>/<size>/` and is printed as one JSON line (`dir`, `components`, `loc`, …). It contains:

- `package.json` and `package-lock.json`.
- `node_modules`: a hard-linked copy (`cp -al`) of `/home/user/bench-work/projects/ct/_installs/<install>/node_modules`. Each install runs once per (version, bundler); the two 13.17.0 webpack combos share one. A new install runs `npm ci` from `locks/<install>.package-lock.json`, so every machine gets the same tree. If there is no saved lockfile, it runs `npm install` and saves the lockfile it produces.
- The generated `src/` and `ct-manifest.json`.
- The tool's config, support files and specs, and the bundler config.
- `.bench-project.json`, which records what the project was built from.

Re-running materialize rebuilds everything except `node_modules`, which it keeps when the install is unchanged. `--force` deletes the whole project first. Don't run anything inside `_installs/`: a cache written there would be hard-linked into every project made afterwards.

`materialize.mjs` also exports `COMBOS`, `materialize(comboId, size)` and `projectDir(comboId, size)` for the harness.

## Running

From a project directory, the way a user would. Unset `ELECTRON_RUN_AS_NODE` and `DISABLE_SNAPSHOT_REQUIRE` (see below):

```bash
cd /home/user/bench-work/projects/ct/cy-14.5.4-vite5/M
env -u ELECTRON_RUN_AS_NODE -u DISABLE_SNAPSHOT_REQUIRE xvfb-run -a \
  /home/user/bench-work/tools/cypress-14.5.4/node_modules/.bin/cypress run --component \
  --project . --browser /home/user/bench-work/chrome/cft-157.0.8103.78/chrome

cd /home/user/bench-work/projects/ct/pw-ct-1.62.1/M
node node_modules/@playwright/test/cli.js test --workers=1
```

The project's own `node_modules/.bin/cypress` works too; it is the same version and uses the same cached binary. Set `BENCH_EVENTS_FILE` to collect benchmark events from either tool.

`verify.mjs` materializes projects and runs each one once, sequentially, and reads pass counts from the event files:

```bash
node ct/verify.mjs --combo all --sizes S,L
node ct/verify.mjs --combo cy-13.17.0-webpack-jit --sizes M --project-cli
```

Logs and event files go to `/home/user/bench-work/logs/ct-verify/`.

Things to know when running:

- **`DISABLE_SNAPSHOT_REQUIRE`:** some agent hosts export `DISABLE_SNAPSHOT_REQUIRE=1` for Cypress monorepo development. With it set, the packaged 13.17.0, 14.5.4 and 15.21.2 binaries cannot start: `Cypress --smoke-test` fails with `Cannot find module './start-cypress'`. 16.5.0 ignores it. Strip it from every Cypress run, including measured ones. `verify.mjs` strips it, along with the variables the harness strips.
- **One Playwright CT run at a time:** Playwright CT serves components on port 3100 by default, so two concurrent runs on one machine collide. Cypress's dev servers pick free ports.
- **Vite 5 on Cypress 13 and 14:** these versions load Vite with `require('vite')`, so Vite prints "The CJS build of Vite's Node API is deprecated". The warning comes from Cypress's loader, not from the project's config, and it is what users of those versions see. Cypress 15 imports Vite's ESM build.
- **Viewport:** both tools use 500×500, so the larger sizes render a long page below the core panel. Both scroll elements into view before acting.

## Verification

Every combination was run with `verify.mjs` in this container, on Chrome for Testing 157.0.8103.78 (the version each run's `before:run` event reports). A run counts as green only if it exits with code 0 and its event file reports 60 tests, 60 passed and 0 failed.

- **S and L:** Cypress through `/home/user/bench-work/tools/cypress-<version>`.
- **M:** Cypress through each project's own `node_modules/.bin/cypress` (`--project-cli`), the way the harness calls it.
- **Playwright:** `@playwright/test`'s CLI from the project, with `--workers=1`.

S was run twice, before and after `e2e/` updated `bench-open-mode.ts` (a no-op in `cypress run`). Wall seconds are rough: each run is a cold start of a freshly materialized project, and other agents were running Cypress and Playwright on the same 4-core machine.

| Combo | S | M | L |
| --- | --- | --- | --- |
| `cy-13.17.0-webpack` | 2/2 runs green (60/60 tests), 57 s, 52 s | 1/1 runs green (60/60 tests), 62 s | 1/1 runs green (60/60 tests), 86 s |
| `cy-13.17.0-webpack-jit` | 2/2 runs green (60/60 tests), 56 s, 54 s | 1/1 runs green (60/60 tests), 56 s | 1/1 runs green (60/60 tests), 67 s |
| `cy-14.5.4-webpack` | 2/2 runs green (60/60 tests), 54 s, 54 s | 1/1 runs green (60/60 tests), 55 s | 1/1 runs green (60/60 tests), 65 s |
| `cy-15.21.2-webpack` | 2/2 runs green (60/60 tests), 56 s, 51 s | 1/1 runs green (60/60 tests), 53 s | 1/1 runs green (60/60 tests), 69 s |
| `cy-16.5.0-webpack` | 2/2 runs green (60/60 tests), 43 s, 45 s | 1/1 runs green (60/60 tests), 46 s | 1/1 runs green (60/60 tests), 62 s |
| `cy-13.17.0-vite5` | 2/2 runs green (60/60 tests), 52 s, 52 s | 1/1 runs green (60/60 tests), 56 s | 5/6 runs green (60/60 tests), 72 s, 69 s, 68 s, 65 s, 63 s; 1 crashed |
| `cy-14.5.4-vite5` | 2/2 runs green (60/60 tests), 52 s, 50 s | 1/1 runs green (60/60 tests), 55 s | 1/1 runs green (60/60 tests), 62 s |
| `cy-15.21.2-vite5` | 2/2 runs green (60/60 tests), 48 s, 48 s | 1/1 runs green (60/60 tests), 54 s | 1/1 runs green (60/60 tests), 69 s |
| `cy-15.21.2-vite8` | 2/2 runs green (60/60 tests), 46 s, 46 s | 1/1 runs green (60/60 tests), 52 s | 1/1 runs green (60/60 tests), 66 s |
| `cy-16.5.0-vite8` | 2/2 runs green (60/60 tests), 40 s, 40 s | 1/1 runs green (60/60 tests), 44 s | 1/1 runs green (60/60 tests), 55 s |
| `pw-ct-1.62.1` | 2/2 runs green (60/60 tests), 18 s, 19 s | 1/1 runs green (60/60 tests), 19 s | 1/1 runs green (60/60 tests), 28 s |

One `cy-13.17.0-vite5` L run crashed: the Cypress 13.17.0 server process exited with an unhandled `Error: read ECONNRESET at TCP.onStreamRead` during the second test of `Feature02.cy.tsx`, after `Feature01.cy.tsx` had passed. The five runs after it were green, and no other combination crashed. Expect this combination to crash occasionally during measurement, and count crashed runs rather than dropping them.
