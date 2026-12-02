// Turns one run's raw record (events + measurement) into metrics. This is the
// only place metrics are defined; the harness uses it to validate each run and
// the analysis uses it to build every published number.
//
// All timestamps are epoch milliseconds from the same machine clock: the
// harness (spawn, CDP observations), the Cypress plugins process (event
// stamps), the browser (Cypress's stats.startedAt/endedAt, Playwright's test
// start times) and /proc (Chrome process start, ~10 ms resolution).

// On the idle machine, CPU outside a run (not the tool, backends or harness)
// measured 0.02–0.06 cores during the hardening pass; 0.3 leaves headroom for
// kernel noise while still catching another process competing for the CPUs.
export const FOREIGN_CORES_LIMIT = 0.3

const ms = (v) => (v == null ? null : Math.round(v))
const iso = (v) => (v == null ? null : Date.parse(v))

function sum (xs) {
  return xs.reduce((a, b) => a + b, 0)
}

function median (xs) {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)

  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

function resources (m) {
  const wallSec = m.wallMs / 1000

  return {
    cpuSec: m.cpuSec,
    avgCores: Number((m.cpuSec / wallSec).toFixed(3)),
    peakCores: m.sampler.peakCores,
    peakPssMb: m.sampler.peakPssMb,
    cgroupMemMaxMb: m.cgroupMemMaxMb,
    maxProcs: m.sampler.maxProcs,
  }
}

export function deriveCypressRun (rec) {
  const { events: ev, measurement: m } = rec
  const first = (name) => ev.find((e) => e.ev === name)
  const all = (name) => ev.filter((e) => e.ev === name)
  const plugins = first('plugins:loaded')
  const beforeRun = first('before:run')
  const afterRun = first('after:run')
  const bbl = all('before:browser:launch')
  const beforeSpecs = all('before:spec')
  const specs = all('after:spec').map((a) => {
    const b = beforeSpecs.find((x) => x.spec === a.spec)
    const startedAt = iso(a.stats?.startedAt ?? a.stats?.wallClockStartedAt)
    const endedAt = iso(a.stats?.endedAt ?? a.stats?.wallClockEndedAt)

    return {
      spec: a.spec,
      beforeSpecT: b?.t ?? null,
      startedAt,
      endedAt,
      afterSpecT: a.t,
      setupMs: ms(b && startedAt ? startedAt - b.t : null),
      durationMs: ms(a.stats?.duration ?? (endedAt - startedAt)),
      teardownMs: ms(endedAt ? a.t - endedAt : null),
      tests: a.stats?.tests ?? a.tests,
      passes: a.stats?.passes ?? null,
      failures: a.stats?.failures ?? null,
      pending: a.stats?.pending ?? null,
      skipped: a.stats?.skipped ?? null,
    }
  })

  const gaps = []

  for (let i = 1; i < specs.length; i++) {
    if (specs[i].startedAt && specs[i - 1].endedAt) gaps.push(specs[i].startedAt - specs[i - 1].endedAt)
  }

  // The browser Cypress launches always carries --remote-debugging-port.
  const chrome = m.sampler.chromeMains.find((c) => c.debugPort && c.startMs != null)
  const firstStart = specs[0]?.startedAt ?? null
  const lastEnd = specs.at(-1)?.endedAt ?? null

  return {
    wallMs: m.wallMs,
    startup: {
      toPluginsLoadedMs: ms(plugins ? plugins.t - m.spawnMs : null),
      toBeforeRunMs: ms(beforeRun ? beforeRun.t - m.spawnMs : null),
      toFirstBrowserLaunchMs: ms(bbl[0] ? bbl[0].t - m.spawnMs : null),
      toFirstTestMs: ms(firstStart ? firstStart - m.spawnMs : null),
    },
    browser: {
      name: beforeRun?.browser ?? null,
      version: beforeRun?.browserVersion ?? null,
      launches: bbl.length,
      chromeProcesses: m.sampler.chromeMains.filter((c) => c.debugPort).length,
      launchToProcessMs: ms(chrome && bbl[0] ? chrome.startMs - bbl[0].t : null),
      processToFirstTestMs: ms(chrome && firstStart ? firstStart - chrome.startMs : null),
      launchToFirstTestMs: ms(bbl[0] && firstStart ? firstStart - bbl[0].t : null),
    },
    specs,
    totals: {
      specFiles: specs.length,
      tests: afterRun?.totalTests ?? sum(specs.map((s) => s.tests || 0)),
      passed: afterRun?.totalPassed ?? null,
      failed: afterRun?.totalFailed ?? null,
      pending: afterRun?.totalPending ?? null,
      skipped: afterRun?.totalSkipped ?? null,
      sumSpecDurationMs: sum(specs.map((s) => s.durationMs || 0)),
      sumSetupMs: sum(specs.map((s) => s.setupMs || 0)),
      sumTeardownMs: sum(specs.map((s) => s.teardownMs || 0)),
      firstTestToLastEndMs: ms(firstStart && lastEnd ? lastEnd - firstStart : null),
      // Same boundary as Playwright: last test finished → process exited.
      shutdownMs: ms(lastEnd && m.exit ? m.exit.t - lastEnd : null),
      runUrl: afterRun?.runUrl ?? null,
    },
    gaps: { count: gaps.length, meanMs: ms(gaps.length ? sum(gaps) / gaps.length : null), medianMs: ms(median(gaps)), values: gaps.map(ms) },
    resources: resources(m),
  }
}

export function deriveCypressOpen (rec) {
  const { events: ev, measurement: m } = rec
  const c = m.controllerResult || {}
  const bbl = ev.find((e) => e.ev === 'before:browser:launch')
  const plugins = ev.find((e) => e.ev === 'plugins:loaded')
  const chrome = c.chrome
  const specs = (c.specs || []).map((s) => ({
    spec: s.spec,
    navToLoadedMs: ms(s.loadedT ? s.loadedT - s.navT : null),
    loadedToDoneMs: ms(s.loadedT ? s.doneT - s.loadedT : null),
    navToDoneMs: ms(s.doneT - s.navT),
    passed: s.passed,
    failed: s.failed,
    pending: s.pending,
  }))

  return {
    startup: {
      toPluginsLoadedMs: ms(plugins ? plugins.t - m.spawnMs : null),
      toBrowserLaunchMs: ms(bbl ? bbl.t - m.spawnMs : null),
      toChromeProcessMs: ms(chrome?.startMs != null ? chrome.startMs - m.spawnMs : null),
      toSpecListMs: ms(c.specListVisibleMs ? c.specListVisibleMs - m.spawnMs : null),
    },
    browser: {
      launchToProcessMs: ms(chrome?.startMs != null && bbl ? chrome.startMs - bbl.t : null),
      processToSpecListMs: ms(chrome?.startMs != null && c.specListVisibleMs ? c.specListVisibleMs - chrome.startMs : null),
      launchToSpecListMs: ms(bbl && c.specListVisibleMs ? c.specListVisibleMs - bbl.t : null),
    },
    specs,
    totals: {
      specFiles: specs.length,
      passed: sum(specs.map((s) => s.passed || 0)),
      failed: sum(specs.map((s) => s.failed || 0)),
      pending: sum(specs.map((s) => s.pending || 0)),
      sumNavToDoneMs: specs.length ? sum(specs.map((s) => s.navToDoneMs || 0)) : null,
      firstNavToLastDoneMs: ms(specs.length ? c.specs.at(-1).doneT - c.specs[0].navT : null),
    },
    // Shared with Playwright UI mode: running every spec interactively.
    run: { totalMs: ms(specs.length ? c.specs.at(-1).doneT - c.specs[0].navT : null) },
    controllerError: m.controllerError,
    resources: resources(m),
  }
}

// Playwright twin of deriveCypressRun. Boundaries are chosen to match Cypress's:
//
// - "First test executing" is the end of the first test's `page` fixture: the
//   worker has started, the browser has launched and a page is ready, which is
//   where Cypress's stats.startedAt sits (browser up, runner and spec loaded).
//   Playwright's own test startTime is earlier, before Before Hooks launch the
//   browser, so it can't be used for this.
// - A file runs from its first test's start to its last test's end. For the
//   first file a worker runs, the worker-scoped browser launch is excluded, as
//   Cypress spec durations exclude browser launch. A test's end is the wall time
//   its onTestEnd was reported, which includes afterEach/afterAll hooks and
//   trace saving; startTime + duration leaves those out.
const isFixture = (name) => (f) => new RegExp(`(^|")${name}("|$)`, 'i').test(f.title)

export function derivePlaywrightRun (rec) {
  const { events: ev, measurement: m } = rec
  const begin = ev.find((e) => e.ev === 'begin')
  const end = ev.find((e) => e.ev === 'end')
  const ends = ev.filter((e) => e.ev === 'test:end').sort((a, b) => a.startTime - b.startTime)
  const workerFirst = new Map()

  for (const t of ends) if (!workerFirst.has(t.workerIndex)) workerFirst.set(t.workerIndex, t)

  const browserFixtureMs = (t) => (t.fixtures || []).find(isFixture('browser'))?.duration ?? 0
  const readyAt = (t) => {
    const page = (t.fixtures || []).find(isFixture('page'))

    if (page) return page.startTime + page.duration
    const fx = t.fixtures || []

    return fx.length ? Math.max(...fx.map((f) => f.startTime + f.duration)) : t.startTime
  }

  const byFile = new Map()

  for (const t of ends) {
    const isWorkerFirst = workerFirst.get(t.workerIndex) === t
    const start = t.startTime + (isWorkerFirst ? browserFixtureMs(t) : 0)
    const f = byFile.get(t.file) || { file: t.file, start: Infinity, end: -Infinity, tests: 0, passed: 0, failed: 0, other: 0, parallelIndex: t.parallelIndex }

    f.start = Math.min(f.start, start)
    f.end = Math.max(f.end, t.t)
    f.tests++
    if (t.status === 'passed') f.passed++
    else if (t.status === 'failed' || t.status === 'timedOut' || t.status === 'interrupted') f.failed++
    else f.other++
    byFile.set(t.file, f)
  }

  const files = [...byFile.values()].sort((a, b) => a.start - b.start).map((f) => ({ ...f, durationMs: ms(f.end - f.start) }))
  const gaps = []

  // Gaps are only meaningful within one worker, where files run back to back.
  for (const lane of new Set(files.map((f) => f.parallelIndex))) {
    const laneFiles = files.filter((f) => f.parallelIndex === lane)

    for (let i = 1; i < laneFiles.length; i++) gaps.push(laneFiles[i].start - laneFiles[i - 1].end)
  }

  const browserLaunch = [...workerFirst.values()].map(browserFixtureMs).filter((d) => d > 0)
  const firstReady = ends.length ? readyAt(ends[0]) : null
  const lastEnd = ends.length ? Math.max(...ends.map((t) => t.t)) : null

  return {
    wallMs: m.wallMs,
    startup: {
      toBeginMs: ms(begin ? begin.t - m.spawnMs : null),
      toFirstTestMs: ms(firstReady ? firstReady - m.spawnMs : null),
    },
    browser: {
      workers: begin?.workers ?? null,
      workersUsed: workerFirst.size,
      chromeProcesses: m.sampler.chromeMains.length,
      browserFixtureMs: browserLaunch.map(ms),
      browserLaunchMedianMs: ms(median(browserLaunch)),
    },
    files,
    totals: {
      specFiles: files.length,
      tests: ends.length,
      passed: ends.filter((t) => t.status === 'passed').length,
      failed: ends.filter((t) => t.status === 'failed' || t.status === 'timedOut' || t.status === 'interrupted').length,
      skipped: ends.filter((t) => t.status === 'skipped').length,
      sumFileDurationMs: sum(files.map((f) => f.durationMs)),
      sumTestDurationMs: sum(ends.map((t) => t.duration)),
      firstTestToLastEndMs: ms(firstReady && lastEnd ? lastEnd - firstReady : null),
      shutdownMs: ms(lastEnd && m.exit ? m.exit.t - lastEnd : null),
      status: end?.status ?? null,
    },
    gaps: { count: gaps.length, meanMs: ms(gaps.length ? sum(gaps) / gaps.length : null), medianMs: ms(median(gaps)), values: gaps.map(ms) },
    resources: resources(m),
  }
}

export function derivePlaywrightUi (rec) {
  const { measurement: m } = rec
  const c = m.controllerResult || {}

  return {
    startup: {
      toUrlMs: ms(c.urlSeenMs ? c.urlSeenMs - m.spawnMs : null),
      toSpecListMs: ms(c.specListVisibleMs ? c.specListVisibleMs - m.spawnMs : null),
    },
    run: {
      runAllMs: ms(c.runDoneT && c.runStartT ? c.runDoneT - c.runStartT : null),
      totalMs: ms(c.runDoneT && c.runStartT ? c.runDoneT - c.runStartT : null),
      doneValue: c.doneValue ?? null,
    },
    controllerError: m.controllerError,
    resources: resources(m),
  }
}

export function deriveVerify (rec) {
  return { wallMs: rec.measurement.wallMs, exitCode: rec.measurement.exit?.code ?? null, resources: resources(rec.measurement) }
}

export function derive (rec) {
  switch (rec.run.scenario) {
    case 'cy-run':
    case 'ct-run':
      return deriveCypressRun(rec)
    case 'cy-open':
      return deriveCypressOpen(rec)
    case 'pw-run':
    case 'pw-ct':
      return derivePlaywrightRun(rec)
    case 'pw-ui':
      return derivePlaywrightUi(rec)
    case 'cy-verify':
      return deriveVerify(rec)
    default:
      throw new Error(`no derivation for ${rec.run.scenario}`)
  }
}

// A run only counts if it did exactly what it was supposed to: every expected
// test ran and passed, on the pinned browser, with nothing timing out.
export function validate (rec, metrics, { chromeVersion }) {
  const problems = []
  const { run, measurement: m } = rec
  const exp = run.expected || {}

  if (m.timedOut) problems.push('timed out')
  if (m.controllerError) problems.push(`controller error: ${m.controllerError.split('\n')[0]}`)
  // CPU used outside the run (not the tool, not the app backends, not the
  // harness) means something else competed for the machine during the run.
  if (m.foreignCores != null && m.foreignCores > FOREIGN_CORES_LIMIT) problems.push(`outside CPU load ${m.foreignCores} cores > ${FOREIGN_CORES_LIMIT}`)

  switch (run.scenario) {
    case 'cy-run':
    case 'ct-run': {
      if (m.exit?.code !== 0) problems.push(`exit code ${m.exit?.code}`)
      if (metrics.totals.failed !== 0) problems.push(`${metrics.totals.failed} failed`)
      if (metrics.totals.pending) problems.push(`${metrics.totals.pending} pending`)
      if (exp.tests != null && metrics.totals.tests !== exp.tests) problems.push(`tests ${metrics.totals.tests} != expected ${exp.tests}`)
      if (exp.specFiles != null && metrics.totals.specFiles !== exp.specFiles) problems.push(`spec files ${metrics.totals.specFiles} != expected ${exp.specFiles}`)
      if (run.browser === 'chrome' && metrics.browser.version !== chromeVersion) problems.push(`browser version ${metrics.browser.version} != ${chromeVersion}`)
      if (run.browser === 'chrome' && !metrics.browser.chromeProcesses) problems.push('no Chrome browser process observed')
      // Chrome's start comes from /proc in 10 ms clock ticks via a boot-time
      // offset good to about ±10 ms, and launch → process start is a few ms,
      // so only a value beyond two ticks means the wrong process was matched.
      if (metrics.browser.launchToProcessMs != null && metrics.browser.launchToProcessMs < -20) problems.push(`Chrome started ${metrics.browser.launchToProcessMs} ms before launch was requested`)
      if (metrics.specs.some((s) => s.startedAt == null || s.endedAt == null)) problems.push('missing startedAt/endedAt in after:spec stats')
      break
    }
    case 'cy-open': {
      if (metrics.startup.toSpecListMs == null) problems.push('spec list never seen')
      if (m.controllerResult?.timedOutSpec) problems.push(`${m.controllerResult.timedOutSpec.spec} did not finish within ${Math.round(m.controllerResult.timedOutSpec.after / 1000)} s`)
      if (run.mode === 'run') {
        if (metrics.totals.failed) problems.push(`${metrics.totals.failed} failed`)
        if (exp.tests != null && metrics.totals.passed !== exp.tests) problems.push(`passed ${metrics.totals.passed} != expected ${exp.tests}`)
        if (exp.specFiles != null && metrics.totals.specFiles !== exp.specFiles) problems.push(`spec files ${metrics.totals.specFiles} != expected ${exp.specFiles}`)
      }
      break
    }
    case 'pw-run':
    case 'pw-ct': {
      if (m.exit?.code !== 0) problems.push(`exit code ${m.exit?.code}`)
      if (run.browserPath && !m.sampler?.chromeMains?.length) problems.push(`${run.browserPath.split('/').pop()} never launched`)
      if (metrics.totals.failed) problems.push(`${metrics.totals.failed} failed`)
      if (metrics.totals.skipped) problems.push(`${metrics.totals.skipped} skipped`)
      if (exp.tests != null && metrics.totals.passed !== exp.tests) problems.push(`passed ${metrics.totals.passed} != expected ${exp.tests}`)
      if (exp.specFiles != null && metrics.totals.specFiles !== exp.specFiles) problems.push(`spec files ${metrics.totals.specFiles} != expected ${exp.specFiles}`)
      break
    }
    case 'pw-ui': {
      if (metrics.startup.toSpecListMs == null) problems.push('test list never seen')
      if (run.mode === 'run' && run.browserPath && !m.sampler?.chromeMains?.length) problems.push(`${run.browserPath.split('/').pop()} never launched`)
      if (run.mode === 'run') {
        if (metrics.run.runAllMs == null) problems.push('run-all never finished')
        const done = metrics.run.doneValue || ''
        const m = done.match(/^(\d+)\/(\d+) \(100%\) — (\d+) passed$/)

        // Any status other than "N/N (100%) — N passed" (failures, skips,
        // flaky, an incomplete run) invalidates the run, expected count or not.
        if (!m || m[1] !== m[2] || m[1] !== m[3]) problems.push(`UI status "${done}" is not all-passed`)
        else if (exp.tests != null && Number(m[1]) !== exp.tests) problems.push(`UI ran ${m[1]} tests != expected ${exp.tests}`)
      }
      break
    }
    case 'cy-verify': {
      if (m.exit?.code !== 0) problems.push(`exit code ${m.exit?.code}`)
      break
    }
  }

  return problems
}
