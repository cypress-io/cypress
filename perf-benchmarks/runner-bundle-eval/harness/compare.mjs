#!/usr/bin/env node
// Aggregates gap.mjs runs by label and compares each label with a baseline.
//   node compare.mjs <runsRoot> --base <label> [--labels a,b,c] [--json out.json]
// Gap statistics use only untraced boundaries (even n when --trace odd).
import fs from 'node:fs'
import { analyzeRun } from './analyze.mjs'

const argv = process.argv.slice(2)
const root = argv[0]
const opt = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d)
const base = opt('base', 'base')
const only = opt('labels') ? opt('labels').split(',') : null
const prefix = opt('prefix', '')

const q = (a, p) => {
  const s = [...a].sort((x, y) => x - y)

  if (!s.length) return null
  const i = (s.length - 1) * p
  const lo = Math.floor(i)

  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo)
}

// Two-sided Mann–Whitney U, normal approximation with tie correction.
export function mannWhitney (a, b) {
  const all = [...a.map((v) => [v, 0]), ...b.map((v) => [v, 1])].sort((x, y) => x[0] - y[0])
  const ranks = new Array(all.length)
  let tie = 0

  for (let i = 0; i < all.length;) {
    let j = i

    while (j + 1 < all.length && all[j + 1][0] === all[i][0]) j++
    const r = (i + j) / 2 + 1

    for (let k = i; k <= j; k++) ranks[k] = r
    const t = j - i + 1

    tie += t ** 3 - t
    i = j + 1
  }

  const n1 = a.length
  const n2 = b.length
  const r1 = all.reduce((s, x, i) => s + (x[1] === 0 ? ranks[i] : 0), 0)
  const u1 = r1 - (n1 * (n1 + 1)) / 2
  const mu = (n1 * n2) / 2
  const n = n1 + n2
  const sigma = Math.sqrt((n1 * n2 / 12) * ((n + 1) - tie / (n * (n - 1))))
  const z = (u1 - mu) / sigma
  // erfc-based two-sided p
  const p = erfc(Math.abs(z) / Math.SQRT2)

  return { u: u1, z, p }
}

function erfc (x) {
  const t = 1 / (1 + 0.5 * x)
  const y = t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851547 + t * (-0.82215223 + t * 0.17087277)))))))))

  return y
}

const since = opt('since', '')
const runs = fs.readdirSync(root).filter((d) => fs.existsSync(`${root}/${d}/observer.json`) && d.startsWith(prefix) && (!since || d.slice(d.length - 24) >= since)).map((d) => analyzeRun(`${root}/${d}`))
const byLabel = new Map()

for (const r of runs) {
  if (only && !only.includes(r.label)) continue
  if (!byLabel.has(r.label)) byLabel.set(r.label, [])
  byLabel.get(r.label).push(r)
}

const METRICS = [
  ['gap', (b) => !b.traced, 'gap (untraced boundaries)'],
  ['afterSpecToBeforeSpec', (b) => !b.traced, 'after:spec → before:spec (untraced)'],
  ['responseEndToConnect', (b) => !b.traced, 'responseEnd → socket:connected (untraced)'],
  ['connectToBeforeSpec', (b) => !b.traced, 'socket:connected → before:spec (untraced)'],
  ['evaluateMs', (b) => b.traced, 'EvaluateScript (traced)'],
  ['download', () => true, 'runner download (all)'],
  ['runnerTransfer', () => true, 'runner transfer bytes'],
]

const summary = {}

for (const [label, rs] of byLabel) {
  summary[label] = { runs: rs.length, failedTests: rs.reduce((a, r) => a + r.failed, 0), passedTests: rs.reduce((a, r) => a + r.passed, 0), exits: rs.map((r) => r.exit), foreign: rs.map((r) => r.foreignCores), metrics: {} }
  for (const [k, filt] of METRICS) {
    const v = rs.flatMap((r) => r.boundaries.filter(filt).map((b) => b[k])).filter((x) => x != null && Number.isFinite(x))

    summary[label].metrics[k] = { n: v.length, p10: q(v, 0.1), median: q(v, 0.5), p90: q(v, 0.9), values: v }
  }
}

const fmt = (x) => (x == null ? '—' : x >= 1e5 ? Math.round(x).toLocaleString('en-US') : x.toFixed(1))

for (const [k, , title] of METRICS) {
  console.log(`\n## ${title}`)
  for (const [label, s] of Object.entries(summary)) {
    const m = s.metrics[k]
    let cmp = ''

    if (label !== base && summary[base]?.metrics[k]?.n && m.n) {
      const b = summary[base].metrics[k]
      const mw = mannWhitney(m.values, b.values)

      cmp = `  Δmedian ${fmt(m.median - b.median)} (${((m.median / b.median - 1) * 100).toFixed(1)}%)  MW p=${mw.p.toExponential(2)}`
    }

    console.log(`${label.padEnd(22)} n=${String(m.n).padStart(4)}  median ${fmt(m.median).padStart(9)}  p10–p90 ${fmt(m.p10)}–${fmt(m.p90)}${cmp}`)
  }
}

console.log('\n## per run (median over runs; MW over runs)')
for (const k of ['wallMs', 'firstToLastMs', 'specMs', 'cpuSec']) {
  const bv = (byLabel.get(base) ?? []).map((r) => r[k])
  for (const [label, rs] of byLabel) {
    const v = rs.map((r) => r[k])
    const cmp = label !== base && bv.length ? `  Δmedian ${fmt(q(v, 0.5) - q(bv, 0.5))}  MW p=${mannWhitney(v, bv).p.toExponential(2)}` : ''

    console.log(`${k.padEnd(14)} ${label.padEnd(16)} n=${v.length} median ${fmt(q(v, 0.5))} [${v.map((x) => Math.round(x)).join(', ')}]${cmp}`)
    summary[label].metrics[k] = { n: v.length, p10: q(v, 0.1), median: q(v, 0.5), p90: q(v, 0.9), values: v }
  }
}

console.log('\n## runs')
for (const [label, s] of Object.entries(summary)) console.log(`${label.padEnd(22)} runs ${s.runs}  exits ${s.exits.join(',')}  passed ${s.passedTests} failed ${s.failedTests}  foreignCores ${s.foreign.join(',')}`)

if (opt('json')) {
  const slim = Object.fromEntries(Object.entries(summary).map(([l, s]) => [l, { ...s, metrics: Object.fromEntries(Object.entries(s.metrics).map(([k, m]) => [k, { n: m.n, p10: m.p10, median: m.median, p90: m.p90 }])) }]))

  for (const [label, s] of Object.entries(slim)) {
    if (label === base) continue
    for (const k of Object.keys(s.metrics)) {
      const a = summary[label].metrics[k].values
      const b = summary[base]?.metrics[k]?.values ?? []

      if (a.length && b.length) s.metrics[k].mannWhitneyP = mannWhitney(a, b).p
    }
  }

  fs.writeFileSync(opt('json'), JSON.stringify(slim, null, 2))
}
