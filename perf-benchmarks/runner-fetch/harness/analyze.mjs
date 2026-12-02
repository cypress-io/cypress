#!/usr/bin/env node
// node analyze.mjs <resultsDir> [baselineVariant]
// Per variant: medians and p10–p90 over every spec boundary of every run, plus a
// two-sided Mann–Whitney U test (normal approximation, tie-corrected) against
// the baseline for each metric.
import fs from 'node:fs'

const [dir, baseline = 'base'] = process.argv.slice(2)
const q = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b)
  if (!s.length) return NaN
  const i = (s.length - 1) * p
  const lo = Math.floor(i)

  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo)
}

function mannWhitney (a, b) {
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
  const r1 = all.reduce((s, [, g], i) => s + (g === 0 ? ranks[i] : 0), 0)
  const u1 = r1 - n1 * (n1 + 1) / 2
  const mu = n1 * n2 / 2
  const n = n1 + n2
  const sigma = Math.sqrt(n1 * n2 / 12 * ((n + 1) - tie / (n * (n - 1))))
  const z = Math.max(0, Math.abs(u1 - mu) - 0.5) / sigma
  // two-sided p from the standard normal
  const erfc = (x) => {
    const t = 1 / (1 + 0.5 * x)
    const y = t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))))

    return x >= 0 ? y : 2 - y
  }

  return erfc(z / Math.SQRT2)
}

// e.g. EXCLUDE_ROUNDS=0 drops a round that ran on a busy machine
const EXCLUDE_ROUNDS = new Set((process.env.EXCLUDE_ROUNDS ?? '').split(',').filter(Boolean).map(Number))
const byVariant = {}

for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'))) {
  const ev = fs.readFileSync(`${dir}/${f}`, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const meta = ev.find((e) => e.e === 'meta')
  const run = ev.find((e) => e.e === 'after:run')

  if (meta && EXCLUDE_ROUNDS.has(meta.round) && !meta.extra) continue
  if (!meta || !run || meta.code !== 0) {
    console.error(`skip ${f}: code=${meta?.code} afterRun=${!!run}`)
    continue
  }
  const v = (byVariant[meta.variant] ??= { runs: 0, cpuModel: meta.cpu, browser: run.browser, m: {} })
  const push = (k, x) => Number.isFinite(x) && (v.m[k] ??= []).push(x)

  v.runs++
  push('runWallS', meta.wallMs / 1000)
  const runs = run.runs

  for (let i = 1; i < runs.length; i++) {
    push('gapMs', new Date(runs[i].stats.startedAt) - new Date(runs[i - 1].stats.endedAt))
  }
  const after = ev.filter((e) => e.e === 'after:spec')
  const before = ev.filter((e) => e.e === 'before:spec')

  // Server CPU from one spec's after:spec to the next spec's before:spec.
  for (let i = 0; i < after.length - 1; i++) {
    const b = before.find((x) => x.spec === runs[i + 1]?.spec && x.t >= after[i].t)

    if (b) {
      push('gapServerCpuMs', b.cpu - after[i].cpu)
      push('afterToBeforeSpecMs', b.t - after[i].t)
    }
  }
  const perf = ev.filter((e) => e.e === 'perf')

  // Skip the first spec: it has no state reset and a cold server.
  for (const p of perf.slice(1)) {
    const r = p.runner[0]

    if (!r) continue
    push('runnerRequestStartMs', r.start)
    push('runnerTtfbMs', r.resStart - r.reqStart)
    push('runnerDownloadMs', r.end - r.resStart)
    push('runnerTotalMs', r.end - r.start)
    push('runnerEndMs', r.end)
    push('runnerTransferB', r.transfer)
    push('runnerDecodedB', r.decoded)
    push('runnerEntries', p.runner.length)
    push('ownTransferB', p.ownTransfer)
    push('ownCount', p.ownCount)
    push('ownFromCache', p.ownFromCache)
  }
}

const metrics = ['gapMs', 'afterToBeforeSpecMs', 'gapServerCpuMs', 'runnerRequestStartMs', 'runnerTtfbMs', 'runnerDownloadMs', 'runnerTotalMs', 'runnerEndMs', 'runnerTransferB', 'runnerDecodedB', 'ownTransferB', 'ownCount', 'ownFromCache', 'runnerEntries', 'runWallS']
const out = {}

for (const [name, v] of Object.entries(byVariant)) {
  out[name] = { runs: v.runs, cpuModel: v.cpuModel, browser: v.browser }
  for (const k of metrics) {
    const xs = v.m[k] ?? []
    const base = byVariant[baseline]?.m[k] ?? []

    out[name][k] = { n: xs.length, p10: q(xs, 0.1), median: q(xs, 0.5), p90: q(xs, 0.9), ...(name !== baseline && base.length && xs.length ? { pVsBase: mannWhitney(xs, base) } : {}) }
  }
}
fs.writeFileSync(`${dir}/summary.json`, JSON.stringify(out, null, 2))

const fmt = (s) => (s && Number.isFinite(s.median) ? `${s.median.toFixed(0)} (${s.p10.toFixed(0)}–${s.p90.toFixed(0)})${s.pVsBase !== undefined ? ` p=${s.pVsBase.toExponential(1)}` : ''}` : '-')

for (const k of metrics) {
  console.log(`\n${k}`)
  for (const [name, s] of Object.entries(out)) console.log(`  ${name.padEnd(16)} n=${String(s[k].n).padStart(4)}  ${fmt(s[k])}`)
}
