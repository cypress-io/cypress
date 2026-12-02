#!/usr/bin/env node
// Per-boundary markers for one gap.mjs run directory.
//   node analyze.mjs <runDir>   → writes <runDir>/boundaries.json
// Boundary n (n ≥ 1) is spec n-1's stats.endedAt → spec n's stats.startedAt;
// runner tab n is the tab that runs spec n.
import fs from 'node:fs'
import zlib from 'node:zlib'

export function analyzeRun (dir) {
  const events = fs.readFileSync(`${dir}/events.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const afters = events.filter((e) => e.ev === 'after:spec')
  const befores = events.filter((e) => e.ev === 'before:spec')
  const obs = JSON.parse(fs.readFileSync(`${dir}/observer.json`, 'utf8'))
  const stderr = fs.readFileSync(`${dir}/stderr.log`, 'utf8').split('\n')
  const connected = stderr.flatMap((l) => {
    const m = l.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z) cypress:server:project socket:connected/)

    return m ? [Date.parse(m[1])] : []
  })
  const failed = afters.reduce((a, e) => a + (e.states?.failed ?? 0), 0)
  const passed = afters.reduce((a, e) => a + (e.states?.passed ?? 0), 0)
  const perfByN = new Map(obs.perf.filter((p) => p.n != null).map((p) => [p.n, p]))
  const traces = new Map()

  for (const f of fs.readdirSync(dir)) {
    const m = f.match(/^trace-(\d+)\.json\.gz$/)

    if (!m) continue
    const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(`${dir}/${f}`)))
    const evs = raw.traceEvents ?? raw
    const isRunner = (e) => /cypress_runner\.js$/.test(e.args?.data?.url ?? e.args?.data?.fileName ?? '')
    const evalEv = evs.filter((e) => e.name === 'EvaluateScript' && e.ph === 'X' && isRunner(e))
    const compileEv = evs.filter((e) => /^v8\.compile$/.test(e.name) && e.ph === 'X' && isRunner(e))
    // Main-thread work between the bundle's EvaluateScript end and the next
    // 50 ms of idle: its onload → initialize() → app:connect microtasks.
    const ev = evalEv[0]

    traces.set(Number(m[1]), {
      evaluateMs: ev ? ev.dur / 1000 : null,
      evaluateCount: evalEv.length,
      compile: compileEv.map((c) => ({ ms: c.dur / 1000, tid: c.tid, sameThread: ev ? c.tid === ev.tid : null, data: Object.fromEntries(Object.entries(c.args?.data ?? {}).filter(([k]) => !['url', 'fileName', 'frame', 'streamed'].includes(k) || k === 'streamed')) })),
      rcs: ev?.args?.['runtime-call-stats'] ?? null,
    })
  }

  const boundaries = []

  for (let n = 1; n < afters.length; n++) {
    const prevEnd = Date.parse(afters[n - 1].stats?.endedAt)
    const nextStart = Date.parse(afters[n].stats?.startedAt)
    const p = perfByN.get(n)
    const responseEnd = p?.runner ? p.timeOrigin + p.runner.end : null
    const conn = responseEnd ? connected.find((t) => t > responseEnd) : null
    const before = conn ? befores.find((b) => b.t >= conn)?.t ?? null : null
    const tr = traces.get(n) ?? null

    boundaries.push({
      n,
      spec: afters[n].spec,
      gap: nextStart - prevEnd,
      afterSpecToBeforeSpec: before ? before - afters[n - 1].t : null,
      responseEndToConnect: conn ? conn - responseEnd : null,
      connectToBeforeSpec: before && conn ? before - conn : null,
      responseEndToBeforeSpec: before && responseEnd ? before - responseEnd : null,
      runnerTransfer: p?.runner?.transfer ?? null,
      runnerDecoded: p?.runner?.decoded ?? null,
      download: p?.runner ? p.runner.end - p.runner.start : null,
      traced: tr != null,
      ...(tr ? { evaluateMs: tr.evaluateMs, compile: tr.compile, rcs: tr.rcs } : {}),
    })
  }

  const meas = JSON.parse(fs.readFileSync(`${dir}/measurement.json`, 'utf8'))
  // Test time inside specs (first test start → last test end), summed over specs.
  const specMs = afters.reduce((a, e) => a + (Date.parse(e.stats?.endedAt) - Date.parse(e.stats?.startedAt) || 0), 0)
  const firstStart = Date.parse(afters[0]?.stats?.startedAt)
  const lastEnd = Date.parse(afters.at(-1)?.stats?.endedAt)
  const out = { dir, label: meas.label, exit: meas.exit?.code, wallMs: meas.wallMs, specMs, firstToLastMs: lastEnd - firstStart, cpuSec: meas.cpuSec, foreignCores: meas.foreignCores, idle: meas.idle, browser: obs.browserVersion, specs: afters.length, passed, failed, inject: obs.inject, errors: obs.errors, boundaries }

  fs.writeFileSync(`${dir}/boundaries.json`, JSON.stringify(out, null, 2))

  return out
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = analyzeRun(process.argv[2])
  const med = (k) => {
    const v = r.boundaries.map((b) => b[k]).filter((x) => x != null).sort((a, b) => a - b)

    return v.length ? v[v.length >> 1] : null
  }

  console.log(JSON.stringify({ label: r.label, exit: r.exit, specs: r.specs, passed: r.passed, failed: r.failed, browser: r.browser, errors: r.errors.length,
    gap: med('gap'), reToConnect: med('responseEndToConnect'), connToBefore: med('connectToBeforeSpec'), evaluate: med('evaluateMs'), transfer: med('runnerTransfer'), download: med('download') }))
}
