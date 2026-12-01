// Turns one run's raw record (events + measurement) into metrics. This is the
// only place metrics are defined; the harness uses it to validate each run and
// the analysis uses it to build every published number.
//
// All timestamps are epoch milliseconds from the same machine clock: the
// harness (spawn, CDP observations), the Cypress plugins process (event
// stamps), the browser (Cypress's stats.startedAt/endedAt, Playwright's test
// start times) and /proc (Chrome process start, ~10 ms resolution).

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

  const chrome = m.sampler.chromeMains[0]
  const firstStart = specs[0]?.startedAt ?? null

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
      chromeProcesses: m.sampler.chromeMains.length,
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
      firstTestToLastEndMs: ms(firstStart && specs.at(-1)?.endedAt ? specs.at(-1).endedAt - firstStart : null),
      shutdownMs: ms(afterRun && m.exit ? m.exit.t - afterRun.t : null),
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
      toChromeProcessMs: ms(c.chrome?.startMs ? c.chrome.startMs - m.spawnMs : null),
      toSpecListMs: ms(c.specListVisibleMs ? c.specListVisibleMs - m.spawnMs : null),
    },
    browser: {
      launchToProcessMs: ms(c.chrome?.startMs && bbl ? c.chrome.startMs - bbl.t : null),
      processToSpecListMs: ms(c.chrome?.startMs && c.specListVisibleMs ? c.specListVisibleMs - c.chrome.startMs : null),
      launchToSpecListMs: ms(bbl && c.specListVisibleMs ? c.specListVisibleMs - bbl.t : null),
    },
    specs,
    totals: {
      specFiles: specs.length,
      passed: sum(specs.map((s) => s.passed || 0)),
      failed: sum(specs.map((s) => s.failed || 0)),
      pending: sum(specs.map((s) => s.pending || 0)),
      sumNavToDoneMs: sum(specs.map((s) => s.navToDoneMs || 0)),
      firstNavToLastDoneMs: ms(specs.length ? c.specs.at(-1).doneT - c.specs[0].navT : null),
    },
    controllerError: m.controllerError,
    resources: resources(m),
  }
}

export function derivePlaywrightRun (rec) {
  const { events: ev, measurement: m } = rec
  const begin = ev.find((e) => e.ev === 'begin')
  const end = ev.find((e) => e.ev === 'end')
  const ends = ev.filter((e) => e.ev === 'test:end')
  const byFile = new Map()

  for (const t of ends) {
    const f = byFile.get(t.file) || { file: t.file, start: Infinity, end: -Infinity, tests: 0, passed: 0, failed: 0, other: 0, parallelIndex: t.parallelIndex }

    f.start = Math.min(f.start, t.startTime)
    f.end = Math.max(f.end, t.startTime + t.duration)
    f.tests++
    if (t.status === 'passed') f.passed++
    else if (t.status === 'failed' || t.status === 'timedOut') f.failed++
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

  // The first test each worker runs pays for launching that worker's browser;
  // Playwright reports it as the `browser` fixture step.
  const browserLaunch = []
  const seenWorkers = new Set()

  for (const t of [...ends].sort((a, b) => a.startTime - b.startTime)) {
    if (seenWorkers.has(t.workerIndex)) continue
    seenWorkers.add(t.workerIndex)
    const fx = (t.fixtures || []).find((f) => /browser/i.test(f.title) && !/context|page/i.test(f.title))

    if (fx) browserLaunch.push(fx.duration)
  }

  const firstStart = ends.length ? Math.min(...ends.map((t) => t.startTime)) : null

  return {
    wallMs: m.wallMs,
    startup: {
      toBeginMs: ms(begin ? begin.t - m.spawnMs : null),
      toFirstTestMs: ms(firstStart ? firstStart - m.spawnMs : null),
    },
    browser: {
      workers: begin?.workers ?? null,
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
      firstTestToLastEndMs: ms(files.length ? Math.max(...files.map((f) => f.end)) - firstStart : null),
      shutdownMs: ms(end && m.exit ? m.exit.t - end.t : null),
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

  switch (run.scenario) {
    case 'cy-run':
    case 'ct-run': {
      if (m.exit?.code !== 0) problems.push(`exit code ${m.exit?.code}`)
      if (metrics.totals.failed !== 0) problems.push(`${metrics.totals.failed} failed`)
      if (metrics.totals.pending) problems.push(`${metrics.totals.pending} pending`)
      if (exp.tests != null && metrics.totals.tests !== exp.tests) problems.push(`tests ${metrics.totals.tests} != expected ${exp.tests}`)
      if (exp.specFiles != null && metrics.totals.specFiles !== exp.specFiles) problems.push(`spec files ${metrics.totals.specFiles} != expected ${exp.specFiles}`)
      if (run.browser === 'chrome' && metrics.browser.version !== chromeVersion) problems.push(`browser version ${metrics.browser.version} != ${chromeVersion}`)
      if (metrics.specs.some((s) => s.startedAt == null || s.endedAt == null)) problems.push('missing startedAt/endedAt in after:spec stats')
      break
    }
    case 'cy-open': {
      if (metrics.startup.toSpecListMs == null) problems.push('spec list never seen')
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
      if (metrics.totals.failed) problems.push(`${metrics.totals.failed} failed`)
      if (metrics.totals.skipped) problems.push(`${metrics.totals.skipped} skipped`)
      if (exp.tests != null && metrics.totals.passed !== exp.tests) problems.push(`passed ${metrics.totals.passed} != expected ${exp.tests}`)
      if (exp.specFiles != null && metrics.totals.specFiles !== exp.specFiles) problems.push(`spec files ${metrics.totals.specFiles} != expected ${exp.specFiles}`)
      break
    }
    case 'pw-ui': {
      if (metrics.startup.toSpecListMs == null) problems.push('test list never seen')
      if (run.mode === 'run') {
        if (metrics.run.runAllMs == null) problems.push('run-all never finished')
        const want = exp.tests != null ? `${exp.tests}/${exp.tests} (100%) — ${exp.tests} passed` : null

        if (want && metrics.run.doneValue !== want) problems.push(`UI status "${metrics.run.doneValue}" != "${want}"`)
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
