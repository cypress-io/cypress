#!/usr/bin/env node
// Turns one diag-spec-gap.mjs run directory into a per-boundary timeline.
//
//   node harness/diag-spec-gap-analyze.mjs <runDir> [--json out.json]
//
// A boundary is the stretch from one spec's last test ending (its
// stats.endedAt) to the next spec's first test starting (its stats.startedAt).
// Every marker is placed on the epoch-ms clock that Cypress's DEBUG timestamps,
// the benchmark's event logger and the browser's performance.timeOrigin share.
import fs from 'node:fs'

const dir = process.argv[2]
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null
const median = (a) => {
  const s = a.filter((x) => x != null && Number.isFinite(x)).sort((x, y) => x - y)

  if (!s.length) return null
  const m = s.length >> 1

  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10)

const events = fs.readFileSync(`${dir}/events.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const afters = events.filter((e) => e.ev === 'after:spec')
const befores = events.filter((e) => e.ev === 'before:spec')
const iso = (s) => (s ? Date.parse(s) : null)

// DEBUG lines: "<ISO> <namespace> <message>"; lines without a timestamp
// continue the previous message.
const lines = []
const stderr = fs.existsSync(`${dir}/stderr.log`) ? fs.readFileSync(`${dir}/stderr.log`, 'utf8').split('\n') : []

for (const l of stderr) {
  const m = l.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z) (\S+) (.*)$/)

  if (m) lines.push({ t: Date.parse(m[1]), ns: m[2], msg: m[3] })
  else if (lines.length) lines.at(-1).msg += ` ${l.trim()}`
}

// CDP commands: pair each "sending CDP command { id, method }" with the
// "received CDP message { id }" on the same connection.
const cdp = []
const open = new Map()

for (const l of lines) {
  const m = l.ns.match(/^cypress-verbose:server:browsers:cdp-connection:(.+):(send|recv):/)

  if (!m) continue
  const conn = m[1]
  const id = l.msg.match(/\bid: (\d+)/)?.[1]

  if (m[2] === 'send') {
    const method = l.msg.match(/method: '([^']+)'/)?.[1]

    if (id && method) {
      const c = { conn, id, method, sent: l.t, recv: null, params: l.msg.match(/params: (\{.*?\})(, sessionId|\s*\}$)/)?.[1]?.slice(0, 160) ?? null }

      open.set(`${conn}#${id}`, c)
      cdp.push(c)
    }
  } else if (id && !/method: '/.test(l.msg.split('params')[0])) {
    const c = open.get(`${conn}#${id}`)

    if (c) {
      c.recv = l.t
      open.delete(`${conn}#${id}`)
    }
  }
}

// Server-side markers, in the order the code reaches them.
const MARKERS = [
  ['projectEnd', 'cypress:server:run', /^received project end/],
  ['afterSpecExec', 'cypress:server:run', /^execute after:spec/],
  ['teardownStart', 'cypress:server:run', /^post-spec teardown/],
  ['closeTabStart', 'cypress:server:run', /^attempting to close the browser tab/],
  ['oldTargetClosed', 'cypress:server:browsers:browser-cri-client', /^target closed/],
  ['oldClientsClosed', 'cypress:server:browsers:browser-cri-client', /^target client closed/],
  ['resetTabsDone', 'cypress:server:run', /^resetBrowserTabsForNextSpec completed/],
  ['serverReset', 'cypress:server:run', /^resetting server state/],
  ['aboutToRun', 'cypress:server:run', /^about to run spec/],
  ['waitBrowser', 'cypress:server:run', /^waiting for socket to connect and browser to launch/],
  ['launching', 'cypress:server:open_project', /^launching browser/],
  ['connectNewTab', 'cypress:server:browsers:chrome', /^connecting to new chrome tab/],
  ['attachListeners', 'cypress:server:browsers:chrome', /^attaching listeners to chrome/],
  ['resetState', 'cypress:server:browsers:cdp_automation', /^resetting browser state for origins/],
  ['navigating', 'cypress:server:browsers:chrome', /^navigating to page/],
  ['socketConnected', 'cypress:server:project', /^socket:connected/],
]

const boundaries = []

for (let i = 1; i < afters.length; i++) {
  const prev = afters[i - 1]
  const next = afters[i]
  const endedAt = iso(prev.stats?.endedAt)
  const startedAt = iso(next.stats?.startedAt)
  const b = { from: prev.spec, to: next.spec, t: { lastTestEnd: endedAt, afterSpec: prev.t, beforeSpec: befores[i]?.t, firstTestStart: startedAt } }

  for (const [key, ns, re] of MARKERS) {
    const hit = lines.find((l) => l.ns === ns && l.t >= endedAt - 5 && l.t <= startedAt && re.test(l.msg))

    if (hit) b.t[key] = hit.t
  }

  // CDP commands Cypress sent between the two tests.
  b.cdp = cdp.filter((c) => c.sent >= endedAt && c.sent <= startedAt).map((c) => ({ method: c.method, conn: c.conn.slice(0, 8), at: c.sent - endedAt, ms: c.recv == null ? null : c.recv - c.sent, params: c.params }))
  boundaries.push(b)
}

// Browser side: each runner tab's capture, matched to the boundary whose new
// tab it is (its navigation started between that boundary's after:spec and
// first test).
const observer = fs.existsSync(`${dir}/observer.json`) ? JSON.parse(fs.readFileSync(`${dir}/observer.json`, 'utf8')) : null

for (const p of observer?.perf ?? []) {
  if (!p.timeOrigin) continue
  const b = boundaries.find((x) => p.timeOrigin >= x.t.afterSpec && p.timeOrigin <= x.t.firstTestStart)

  if (!b) continue
  const at = (ms) => (ms == null ? null : p.timeOrigin + ms)
  const res = (re) => p.res.find((r) => re.test(r.name))
  const runner = res(/\/runner\/cypress_runner\.js/)
  const appJs = p.res.filter((r) => /\/assets\/.*\.js$/.test(r.name) && r.type === 'script')
  const specFrame = p.frames.find((f) => /spec-iframe/.test(f.cls) || /\/iframes\//.test(f.src ?? ''))

  b.browser = {
    url: p.url,
    navStart: p.timeOrigin,
    htmlResponseEnd: at(p.nav?.responseEnd),
    domContentLoaded: at(p.nav?.domContentLoadedEventEnd),
    load: at(p.nav?.loadEventEnd),
    runnerJsStart: at(runner?.start),
    runnerJsEnd: at(runner?.end),
    runnerJsTransferBytes: runner?.transfer ?? null,
    runnerJsDecodedBytes: runner?.decoded ?? null,
    appJsCount: appJs.length,
    appJsLastEnd: appJs.length ? at(Math.max(...appJs.map((r) => r.end))) : null,
    resources: p.res.length,
    totalTransferBytes: p.res.reduce((s, r) => s + (r.transfer || 0), 0),
    cachedResources: p.res.filter((r) => r.transfer === 0 && r.decoded > 0).length,
    specFrameNavStart: specFrame?.timeOrigin ?? null,
    specFrameLoad: specFrame?.nav ? specFrame.timeOrigin + specFrame.nav.loadEventEnd : null,
    specFrameResources: specFrame?.res?.map((r) => ({ name: r.name.slice(0, 80), start: specFrame.timeOrigin + r.start, end: specFrame.timeOrigin + r.end, transfer: r.transfer, decoded: r.decoded })) ?? null,
  }

  for (const k of ['navStart', 'htmlResponseEnd', 'runnerJsStart', 'runnerJsEnd', 'appJsLastEnd', 'domContentLoaded', 'load', 'specFrameNavStart', 'specFrameLoad']) {
    if (b.browser[k] != null) b.t[`browser.${k}`] = b.browser[k]
  }
}

// Medians of each marker's offset from the previous test's end, in time order.
const keys = [...new Set(boundaries.flatMap((b) => Object.keys(b.t)))]
const offsets = keys.map((k) => ({ key: k, n: boundaries.filter((b) => b.t[k] != null).length, medianMs: r1(median(boundaries.map((b) => (b.t[k] == null ? null : b.t[k] - b.t.lastTestEnd)))) }))
.filter((o) => o.medianMs != null)
.sort((a, b) => a.medianMs - b.medianMs)

// CDP methods inside boundaries: how often, how long, and their summed time.
const byMethod = {}

for (const b of boundaries) {
  const seen = {}

  for (const c of b.cdp) {
    const m = byMethod[c.method] ??= { durations: [], perBoundary: [], firstAt: [] }

    if (c.ms != null) m.durations.push(c.ms)
    seen[c.method] = (seen[c.method] || 0) + 1
    m.firstAt.push(c.at)
  }
  for (const [k, n] of Object.entries(seen)) byMethod[k].perBoundary.push(n)
}

const cdpSummary = Object.entries(byMethod).map(([method, m]) => ({
  method,
  boundariesSeen: m.perBoundary.length,
  medianCountPerBoundary: median(m.perBoundary),
  medianMs: r1(median(m.durations)),
  maxMs: m.durations.length ? Math.max(...m.durations) : null,
  medianFirstAtMs: r1(median(m.firstAt)),
})).sort((a, b) => a.medianFirstAtMs - b.medianFirstAtMs)

const gaps = boundaries.map((b) => b.t.firstTestStart - b.t.lastTestEnd)
const summary = {
  dir,
  boundaries: boundaries.length,
  medianGapMs: median(gaps),
  medianAfterToBeforeMs: median(boundaries.map((b) => b.t.beforeSpec - b.t.afterSpec)),
  medianBeforeToStartMs: median(boundaries.map((b) => b.t.firstTestStart - b.t.beforeSpec)),
  runnerJsTransferBytes: median(boundaries.map((b) => b.browser?.runnerJsTransferBytes)),
  browserCaptures: boundaries.filter((b) => b.browser).length,
  offsets,
  cdpSummary,
}

console.log(JSON.stringify({ ...summary, offsets: undefined, cdpSummary: undefined }, null, 1))
console.log('\nmarker offsets from the previous spec\'s last test end (median ms, n):')
for (const o of offsets) console.log(`  ${String(o.medianMs).padStart(8)}  ${o.key} (${o.n})`)
if (cdpSummary.length) {
  console.log('\nCDP commands inside boundaries (median first-sent offset, median round trip, count per boundary):')
  for (const c of cdpSummary) console.log(`  ${String(c.medianFirstAtMs).padStart(8)}  ${String(c.medianMs).padStart(7)} ms x${c.medianCountPerBoundary}  ${c.method}`)
}

if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ ...summary, perBoundary: boundaries }, null, 1))
