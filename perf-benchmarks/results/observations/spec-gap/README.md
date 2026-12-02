# Where the time between spec files goes (Cypress 16.5.0, `cypress run`, Chrome)

Dev-only diagnostic runs, separate from the published benchmark batches. They break the gap between one spec's last test and the next spec's first test into its steps.

## Result

On the 2.30 GHz host (four runs, 120 boundaries), the median gap is 1,058.5 ms (p10 972, p90 1,194).

| Step | Median | Share |
| --- | --- | --- |
| Last test ends → `after:spec` | 3 ms | 0.3% |
| Server teardown, new tab, state reset, `Page.navigate` | 60 ms | 5.7% |
| Runner HTML and app shell, until `injectBundle` | 153 ms | 14.4% |
| `cypress_runner.js` download (10,086,568 bytes, 2,142,299 bytes over the wire) | 316 ms | 29.9% |
| Evaluate the runner bundle, `app:connect`, `before:spec` | 375 ms | 35.5% |
| Driver created, spec iframe inserted | 69 ms | 6.5% |
| Spec iframe loads | 35 ms | 3.3% |
| Mocha starts the first test | 47 ms | 4.4% |

Reloading the runner tab (rows 3–5) takes 79.8% of the gap. Before each new tab navigates, Cypress clears the whole browser cache: `onInitializeNewBrowserTab` → `resetBrowserState` → `Network.clearBrowserCache`, in `open_project.ts`, `chrome.ts` and `cdp_automation.ts`. So every tab fetched the runner app again: every sampled tab transferred the same 2,989,005 bytes, and none of its scripts or stylesheets came from the cache. After a container restart, two runs on a 2.10 GHz host had median gaps of 1,345 and 1,331 ms, with the same 79.5% share.

## Files

- `runs/<label>-<time>/`: one folder per diagnostic run.
  - `events.jsonl`: plugin lifecycle events.
  - `observer.json.gz`: the CDP target log plus one Navigation and Resource Timing capture per runner tab.
  - `analysis.json`: per-boundary markers from `harness/diag-spec-gap-analyze.mjs`.
  - `measurement.json`: wall time and CPU.
  - `stdout.log.gz`: the run's output.
  - `stderr.server-and-cdp-send.log.gz` (the `debug` runs only): Cypress's `DEBUG` lines for the run loop and Chrome launcher, plus every CDP command sent, minus `Fetch.*` and `Runtime.evaluate`.
  - `trace-*.json.gz` (`trace-light` only): Chrome traces of boundaries 8, 16 and 24.
- `segments.mjs` recomputes `segments.json` from `runs/`, giving step medians and shares per host.
- `runner-bundle-cache.json`: the micro-benchmark from `harness/diag-runner-bundle-cache.mjs`. It loads `cypress_runner.js` on its own in Chrome for Testing 157, with the cache wiped before every load and with the cache kept. The bundle throws as soon as it starts when it has no host page, so these numbers cover compiling it, not running it.

## Reproduce

```bash
node harness/diag-spec-gap.mjs --label plain
```

```bash
node harness/diag-spec-gap.mjs --label debug --debug
```

```bash
node harness/diag-spec-gap.mjs --label trace-light --trace
```

```bash
node harness/diag-spec-gap-analyze.mjs /home/user/bench-work/runs/dev-gap/<label>-<time> --json <out>
```

The `debug` runs set `DEBUG` (including `cypress:electron`, which makes the CLI pass the binary's stderr through unfiltered) and `NO_COLOR=1`, which gives absolute timestamps.
