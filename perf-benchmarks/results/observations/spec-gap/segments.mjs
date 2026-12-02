import fs from 'node:fs'
// Recomputes segments.json from the run folders beside this script:
//   node segments.mjs [runsDir]
const base = (process.argv[2] ?? new URL('./runs/', import.meta.url).pathname).replace(/\/?$/, '/')
const pick = (p) => base + fs.readdirSync(base).filter((d) => d.startsWith(p + '-2')).sort().at(-1)
const median = (a) => { const s = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const q = (a, p) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))] : null }
const SEG = [
  ['lastTestEnd', 'afterSpec', 'Last test ends → after:spec'],
  ['afterSpec', 'browser.navStart', 'Server teardown, new tab, reset, navigate'],
  ['browser.navStart', 'browser.runnerJsStart', 'Runner HTML + app shell (≈60 files) until injectBundle'],
  ['browser.runnerJsStart', 'browser.runnerJsEnd', 'cypress_runner.js download (10.1 MB, Brotli on the fly)'],
  ['browser.runnerJsEnd', 'beforeSpec', 'Evaluate runner bundle, init, app:connect, before:spec'],
  ['beforeSpec', 'browser.specFrameNavStart', 'Driver created, spec iframe inserted'],
  ['browser.specFrameNavStart', 'browser.specFrameLoad', 'Spec iframe loads spec + support bundle'],
  ['browser.specFrameLoad', 'firstTestStart', 'Mocha starts, first test begins'],
]
const SUB = [
  ['afterSpec', 'closeTabStart'], ['closeTabStart', 'resetTabsDone'], ['resetTabsDone', 'connectNewTab'], ['connectNewTab', 'navigating'], ['navigating', 'browser.navStart'],
  ['browser.runnerJsEnd', 'socketConnected'], ['socketConnected', 'beforeSpec'],
]
const out = {}
for (const [label, passes] of [['host230', ['plain', 'plain2', 'debug', 'debug2']], ['host210', ['plain3']], ['host210-trace', ['trace-light']]]) {
  const rows = []
  const perPass = {}
  for (const p of passes) {
    const a = JSON.parse(fs.readFileSync(pick(p) + '/analysis.json', 'utf8'))
    const m = JSON.parse(fs.readFileSync(pick(p) + '/measurement.json', 'utf8'))
    perPass[p] = { dir: pick(p).split('/').pop(), wallS: m.wallMs / 1000, boundaries: a.perBoundary.length, captures: a.perBoundary.filter((b) => b.browser).length, medianGapMs: a.medianGapMs }
    for (const b of a.perBoundary) rows.push({ pass: p, t: b.t, browser: b.browser })
  }
  const full = rows.filter((r) => SEG.every(([x, y]) => r.t[x] != null && r.t[y] != null))
  const seg = SEG.map(([x, y, name]) => { const v = full.map((r) => r.t[y] - r.t[x]); return { from: x, to: y, name, medianMs: median(v), p10: q(v, 0.1), p90: q(v, 0.9) } })
  const sub = SUB.map(([x, y]) => { const v = rows.filter((r) => r.t[x] != null && r.t[y] != null).map((r) => r.t[y] - r.t[x]); return { from: x, to: y, n: v.length, medianMs: median(v), p10: q(v, 0.1), p90: q(v, 0.9) } })
  const gaps = rows.map((r) => r.t.firstTestStart - r.t.lastTestEnd)
  const sumMed = seg.reduce((s, x) => s + x.medianMs, 0)
  const runnerTab = seg.slice(2, 5).reduce((s, x) => s + x.medianMs, 0)
  out[label] = { perPass, boundaries: rows.length, boundariesWithAllMarkers: full.length, medianGapMs: median(gaps), gapP10: q(gaps, 0.1), gapP90: q(gaps, 0.9), sumOfSegmentMediansMs: sumMed, runnerTabLoadMs: runnerTab, runnerTabShare: runnerTab / sumMed, segments: seg.map((s) => ({ ...s, share: s.medianMs / sumMed })), sub,
    transfer: { runnerJs: [...new Set(rows.filter((r) => r.browser).map((r) => r.browser.runnerJsTransferBytes))], totalPerCapture: [Math.min(...rows.filter((r) => r.browser).map((r) => r.browser.totalTransferBytes)), Math.max(...rows.filter((r) => r.browser).map((r) => r.browser.totalTransferBytes))], resources: [Math.min(...rows.filter((r) => r.browser).map((r) => r.browser.resources)), Math.max(...rows.filter((r) => r.browser).map((r) => r.browser.resources))], cachedResources: rows.filter((r) => r.browser).reduce((s, r) => s + r.browser.cachedResources, 0) } }
}
fs.writeFileSync(new URL('./segments.json', import.meta.url), JSON.stringify(out, null, 1))
for (const [k, v] of Object.entries(out)) {
  console.log(`\n== ${k}: boundaries ${v.boundaries} (all markers ${v.boundariesWithAllMarkers}), median gap ${v.medianGapMs} (p10 ${v.gapP10}, p90 ${v.gapP90}); runner-tab load ${v.runnerTabLoadMs} ms = ${(v.runnerTabShare * 100).toFixed(1)}% of ${v.sumOfSegmentMediansMs}`)
  for (const s of v.segments) console.log(`  ${String(s.medianMs).padStart(6)} (${s.p10}-${s.p90})  ${(s.share * 100).toFixed(1).padStart(5)}%  ${s.name}`)
  for (const s of v.sub) if (s.n) console.log(`     sub ${s.from}→${s.to}: ${s.medianMs} (${s.p10}-${s.p90}) n=${s.n}`)
  console.log('  transfer', JSON.stringify(v.transfer), JSON.stringify(Object.fromEntries(Object.entries(v.perPass).map(([p, x]) => [p, [x.wallS, x.medianGapMs, x.captures]]))))
}
