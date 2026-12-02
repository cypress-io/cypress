# Why evaluating `cypress_runner.js` takes ~350 ms in Chrome, and what to do about it

Dev-only investigation, Cypress 16.5.0, `cypress run` with Chrome for Testing 157, the 31-spec e2e project from `claude/serene-ptolemy-xntxp0`. Every number below is measured unless it’s marked otherwise.

## The short version

About 240 of the ~350 ms Chrome spends in `EvaluateScript` for the runner bundle is V8 re-parsing the whole 10 MB file to compute line and column numbers for stack traces. Our modules initialising takes only about 55 ms. Two things ask for those positions while the bundle evaluates:

1. Cypress’s own CDP session runs `Runtime.enable`. With `Runtime` enabled, V8 records a 200-frame stack trace, with positions, for every thrown exception, even caught ones. Cypress never reads them.
2. bluebird formats stacks at load (its stack-format check and `setBounds()`) after raising `Error.stackTraceLimit` to 16, which is deep enough to reach webpack’s outer wrapper, a single function spanning the whole file.

The fix on this branch sends `Runtime.setMaxCallStackSizeToCapture({ size: 0 })` right after `Runtime.enable` and patches bluebird to defer those formats. V8 uses the largest size any session asks for, so DevTools and the protocol client keep their traces.

| Base → fix (2.10 GHz, clean batch, 5 interleaved runs each) | Base | Fix | Mann–Whitney p |
| --- | --- | --- | --- |
| `EvaluateScript`, median (p10–p90) | 352 ms (340–398) | 74 ms (68–97) | 4e-26 |
| Bundle `responseEnd` → `socket:connected` | 461 ms (437–505) | 175 ms (165–193) | 8e-23 |
| Gap between specs | 1,379 ms (1,295–1,455) | 1,065 ms (1,000–1,139) | 1e-25 |
| Whole 31-spec run | 175.0 s | 163.8 s | 0.009 |

## Ranked options

Gap medians; each row is compared with the base in its own batch.

| Option | `EvaluateScript` | `responseEnd` → connect | Gap (Δ vs its base) | Runner over the wire | Batch |
| --- | --- | --- | --- | --- | --- |
| Single-tab e2e runs | not reloaded | n/a | 139 ms (−1,240) | not reloaded | 2 |
| No cache wipe (upper bound; breaks isolation) | 60 ms | 98 ms | 680 ms (−678) | 300 B (304) | 1 |
| Fix + minify, names kept | 72 ms | 183 ms | 929 ms (−450) | 1.37 MB | 2 |
| Fix | 74 ms | 175 ms | 1,065 ms (−314) | 2.14 MB | 2 |
| Fix, built from source (2.30 GHz) | 73 ms | 182 ms | 1,132 ms (−369) | 2.14 MB | 3 |
| Fix + concatenateModules + minify (2.30 GHz) | 178 ms | 256 ms | 1,081 ms (−420; fix + minify: −479) | 1.35 MB | 3 |
| Fix + compile hints | 51 ms | 250 ms | 1,115 ms (−243; fix: −287) | 2.14 MB | 1 |
| Minify alone | 307 ms | 411 ms | 1,168 ms (−190) | 1.37 MB | 1 |
| Server call alone | 333 ms | 438 ms | 1,296 ms (−62) | 2.14 MB | 1 |
| bluebird patch alone | 340–396 ms (smoke, n=3) | — | — | 2.14 MB | smoke |

- `cy.origin` spec bridge, `cypress_cross_origin_runner.js`: 313–325 ms → 70–88 ms with the fix (traces, n=3 and n=2).
- Electron 43 (2.30 GHz, 5 interleaved runs each): `EvaluateScript` 331 → 70 ms, `responseEnd` → connect 411 → 162 ms, gap 1,389 → 1,160 ms (−229, p 2e-20), whole run −10 s.
- A V8 code cache can’t be injected: `Page.addCompilationCache` returns “Permission denied” over the debugging port. Chromium allows it only through `--remote-debugging-pipe` (read from source).

## Files

- `harness/gap.mjs` runs one full `cypress run` with an observer on a second CDP connection. It imports `perf-benchmarks/harness/` from `claude/serene-ptolemy-xntxp0`. `gap-electron.mjs` and `gap-origin.mjs` are its Electron and `cy.origin` variants.
- `harness/batch.sh <outDir> <rounds> <variant>...` interleaves variants. `base` is the shipped binary; any other name is a binary copy under `/home/user/bench-work/variants/<name>/Cypress`.
- `harness/analyze.mjs`, `compare.mjs` (medians, p10–p90, Mann–Whitney U), `evalbreak.mjs` (main-thread breakdown of `EvaluateScript`), `profile-analyze.mjs` and `names.mjs` (CPU profiles to webpack modules), `xorigin.mjs`.
- `harness/stackprobe-prefix.txt` is the `Error.prepareStackTrace` hook that found bluebird’s load-time stack formats.
- `harness/build-variant.ts.txt` builds the runner from `packages/runner`’s own config with optional concatenation and minification.
- `prototypes/*.diff` holds one diff per option not applied on this branch.
- `results/*.json` holds the batch summaries and the CPU-profile breakdown.

The harness kills any process whose command line mentions Cypress before each run, including the shell that started it, so start loops from a script file (as `batch.sh` does) rather than inline.
