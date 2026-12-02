# `cypress_runner.js` fetch between specs: benchmark harness and raw results

These are the measurements behind the investigation into the time Chrome spends fetching `cypress_runner.js` between spec files in `cypress run`. They run against the shipped Cypress 16.5.0 Linux x64 binary, patched into one copy per option.

## Machine and browser

- **CPU:** Intel Xeon @ 2.10 GHz, 4 vCPU, 15 GB RAM. This is the slower of the two hosts the original benchmark saw.
- **Browser:** Chrome for Testing 158.0.8127.36, the Chromium that Playwright bundles. It runs headless, which is `cypress run`'s default.
- **Node:** 24.22.1, for the CLI and the harness.

## Variants

`harness/make-variant.mjs` hard-links `variants/base` (the unzipped 16.5.0 binary) and replaces only the files a patch touches:

- **`nocomp`:** the compression filter skips `/__cypress/runner/*`.
- **`precomp`:** writes Brotli (quality 11) and gzip (level 9) siblings and serves them from the runner handler.
- **`minify`:** swaps in `terser -c -m` output of both runner bundles.
- **`minifykn`:** `terser -c inline=false -m --keep-fnames --keep-classnames`.
- **`minifyws`:** `terser` with no compress or mangle, which only drops comments and whitespace.
- **`preload`:** adds a static `<link rel="preload" as="script">` and a stylesheet link to the app's `index.html`.
- **`preloadjs`:** the script preload only, as committed.
- **`nowipe`:** drops `Network.clearBrowserCache` from `resetBrowserState`. This breaks cache isolation for the application under test, so it is an upper bound only.

Batch variant names combine these: `ship1` is `precomp,preload`; `ship1js` is `precomp,preloadjs`; `ship0` is `nocomp,preload`; `combo` is `minify,precomp,preload`; `combokn` is `minifykn,precomp,preload`.

## What each run records

- **The project:** 30 specs against a static two-origin site (`harness/project/site/server.mjs`). Spec 15 uses `cy.origin`.
- **Per spec (`cypress.config.mjs`):** `before:spec` and `after:spec` timestamps, plus the server's CPU time read from `/proc/<ppid>/stat` (the plugins child's parent is the Cypress main process). `after:run` gives `stats.startedAt` and `stats.endedAt`.
- **Runner fetch (`cypress/support/e2e.js`):** the runner tab's Resource Timing for `cypress_runner.js`, relative to the tab's navigation start.

## Batches

- **`batch-A`:** 9 variants, 5 rotated rounds, plus a top-up round. Round 0 ran while a build was using the machine, so `summary.txt` comes from `EXCLUDE_ROUNDS=0 node analyze.mjs results/batch-A`, which keeps the top-up round.
- **`batch-B`:** `base`, `ship1`, `ship0` and `combokn`, 5 rotated rounds. It replicates batch A.
- **`batch-C`:** `ship1js` against `ship1`, 2 rounds. It checks the committed form of the preload.

`summary.txt` gives medians with p10–p90 per metric, and a two-sided Mann–Whitney p-value against the baseline variant.

## Reproduce

```bash
node harness/make-variant.mjs ship1 precomp,preload
BENCH_OUT=results/new node harness/run-batch.mjs 5 base ship1
node harness/analyze.mjs results/new base
```

The scripts assume `/home/user/bench/variants/<name>/Cypress` and a project at `/home/user/bench/proj` with `cypress@16.5.0` installed (`CYPRESS_INSTALL_BINARY=0`) and `node site/server.mjs` running. Adapt the paths before running them elsewhere.
