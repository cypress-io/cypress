#!/usr/bin/env node
// Builds every published number from the committed raw records alone:
//
//   node analysis/analyze.mjs            → results/summary.json and RESULTS.md
//
// Warm-up and discarded (failed-validation) runs are excluded from statistics
// but counted per configuration. Metrics are recomputed from raw events with
// derive.mjs rather than trusted from the stored copy, so a change to a metric
// definition applies to every run. Pilot batches are never published.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { derive } from './derive.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RESULTS = `${ROOT}/results`
const UNPUBLISHED = /^(pilot|dev)/

function loadBatch (dir) {
  // A finished batch is compressed to runs.jsonl.gz; an --append run after
  // that writes a new runs.jsonl beside it. Both are read, older first.
  const plain = `${dir}/runs.jsonl`
  const gz = `${dir}/runs.jsonl.gz`
  let text = ''

  if (fs.existsSync(gz)) text += zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8')
  if (fs.existsSync(plain)) text += `\n${fs.readFileSync(plain, 'utf8')}`

  // A rerun on the same host appends a record with the same id; the newest one
  // wins. Runs from another host are kept separately (see hostResolver).
  const hostOf = hostResolver(dir)
  const byId = new Map()

  for (const l of text.split('\n').filter(Boolean)) {
    const r = JSON.parse(l)
    const host = hostOf(r)

    byId.set(`${r.id}|${host}`, { ...r, hostKey: host })
  }

  return [...byId.values()]
}

// A container restart can bring the session back on a different machine
// type, so runs are only ever compared with runs from the same host. Records
// carry their host since harness/run.mjs started tagging them; older ones get
// it from the batch's machine-<ms>.json files (the last one written before the
// run started).
function hostResolver (dir) {
  const machines = fs.readdirSync(dir).filter((f) => /^machine-\d+\.json$/.test(f))
  .map((f) => JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')))
  .map((m) => ({ t: Date.parse(m.recordedAt), key: `${m.cpuModel} x${m.cpus} ${m.memGb}GB` }))
  .sort((a, b) => a.t - b.t)

  return (r) => {
    if (r.host?.key) return r.host.key
    const t = r.measurement?.spawnMs ?? r.events?.[0]?.t

    return (t == null ? null : machines.filter((m) => m.t <= t).at(-1)?.key) ?? 'unknown host'
  }
}

export function stats (values) {
  const xs = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b)

  if (!xs.length) return null
  const n = xs.length
  const mean = xs.reduce((a, b) => a + b, 0) / n
  const sd = n > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0
  const mid = Math.floor(n / 2)

  return { n, median: n % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2, min: xs[0], max: xs[n - 1], mean, sd, values: xs }
}

// Exact two-sided Mann–Whitney U test: enumerates every way of splitting the
// pooled values into groups of the original sizes, and counts the splits at
// least as extreme as the observed one. Exact for small samples, ties handled
// by mid-ranks. With 3 vs 3 runs the smallest possible p is 0.1, so such a
// comparison can never be called clear; that is intended.
export function mannWhitneyP (a, b) {
  const pooled = [...a.map((v) => [v, 0]), ...b.map((v) => [v, 1])].sort((x, y) => x[0] - y[0])
  const ranks = new Array(pooled.length)

  for (let i = 0; i < pooled.length;) {
    let j = i

    while (j + 1 < pooled.length && pooled[j + 1][0] === pooled[i][0]) j++
    for (let k = i; k <= j; k++) ranks[k] = (i + j) / 2 + 1
    i = j + 1
  }

  const n1 = a.length
  const n2 = b.length
  const uOf = (rankSum) => rankSum - (n1 * (n1 + 1)) / 2
  const observed = uOf(pooled.reduce((s, p, i) => s + (p[1] === 0 ? ranks[i] : 0), 0))
  const center = (n1 * n2) / 2
  const obsDev = Math.abs(observed - center)
  let extreme = 0
  let total = 0
  const N = ranks.length
  const pick = (start, left, sum) => {
    if (left === 0) {
      total++
      if (Math.abs(uOf(sum) - center) >= obsDev - 1e-9) extreme++

      return
    }

    for (let i = start; i <= N - left; i++) pick(i + 1, left - 1, sum + ranks[i])
  }

  pick(0, n1, 0)

  return extreme / total
}

const get = (obj, p) => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj)

// Spec cost tags come from the first line of each Cypress spec in the template.
function specTags () {
  const root = `${ROOT}/e2e/cypress/e2e`
  const out = {}
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)

      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.cy.ts')) {
        const first = fs.readFileSync(p, 'utf8').split('\n')[0]
        const m = first.match(/bench-tags:\s*(.*)$/)

        out[path.relative(`${ROOT}/e2e`, p)] = m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : []
      }
    }
  }

  if (fs.existsSync(root)) walk(root)

  return out
}

// Playwright reports file paths relative to its testDir (playwright/tests);
// map them to the Cypress twin's path so per-spec and per-tag rows line up.
export function cypressTwinOf (pwFile) {
  return `cypress/e2e/${pwFile.replace(/^playwright\/tests\//, '').replace(/\.spec\.ts$/, '.cy.ts')}`
}

// Which metrics each scenario reports. Metrics with the same path measure the
// same boundaries in both tools (see derive.mjs).
export const METRICS = {
  'cy-run': [
    ['wallMs', 'Total wall-clock time', 'ms'],
    ['startup.toBeforeRunMs', 'Command start → config and plugins loaded (before:run)', 'ms'],
    ['startup.toFirstTestMs', 'Command start → first test executing (browser ready)', 'ms'],
    ['browser.launchToProcessMs', 'Browser launch requested → Chrome process started', 'ms'],
    ['browser.processToFirstTestMs', 'Chrome process started → first test executing', 'ms'],
    ['browser.launchToFirstTestMs', 'Browser launch requested → first test executing', 'ms'],
    ['totals.sumSpecDurationMs', 'Test execution time (sum of spec durations)', 'ms'],
    ['totals.sumSetupMs', 'Per-spec setup, summed (before:spec → first test)', 'ms'],
    ['totals.sumTeardownMs', 'Per-spec teardown, summed (last test → after:spec)', 'ms'],
    ['gaps.meanMs', 'Mean gap between spec files', 'ms'],
    ['totals.shutdownMs', 'Last test finished → process exit', 'ms'],
    ['resources.cpuSec', 'CPU time, whole process tree', 's'],
    ['resources.avgCores', 'Average cores busy', 'cores'],
    ['resources.peakCores', 'Peak cores busy (busiest second)', 'cores'],
    ['resources.peakPssMb', 'Peak memory (summed PSS)', 'MB'],
  ],
  'pw-run': [
    ['wallMs', 'Total wall-clock time', 'ms'],
    ['startup.toBeginMs', 'Command start → test run begins (onBegin)', 'ms'],
    ['startup.toFirstTestMs', 'Command start → first test executing (browser ready)', 'ms'],
    ['browser.browserLaunchMedianMs', 'Browser launch (Playwright `browser` fixture)', 'ms'],
    ['totals.sumFileDurationMs', 'Test execution time (sum of spec file durations)', 'ms'],
    ['gaps.meanMs', 'Mean gap between spec files (within a worker)', 'ms'],
    ['totals.shutdownMs', 'Last test finished → process exit', 'ms'],
    ['resources.cpuSec', 'CPU time, whole process tree', 's'],
    ['resources.avgCores', 'Average cores busy', 'cores'],
    ['resources.peakCores', 'Peak cores busy (busiest second)', 'cores'],
    ['resources.peakPssMb', 'Peak memory (summed PSS)', 'MB'],
  ],
  'cy-open': [
    ['startup.toBrowserLaunchMs', 'Command start → browser launch requested', 'ms'],
    ['startup.toChromeProcessMs', 'Command start → Chrome process started', 'ms'],
    ['startup.toSpecListMs', 'Command start → spec / test list visible', 'ms'],
    ['browser.launchToSpecListMs', 'Browser launch requested → spec list visible', 'ms'],
    ['run.totalMs', 'Interactive mode: run every spec (first started → last finished)', 'ms'],
    ['totals.sumNavToDoneMs', 'Sum of per-spec times (spec opened → finished)', 'ms'],
    ['resources.cpuSec', 'CPU time, whole process tree', 's'],
    ['resources.peakPssMb', 'Peak memory (summed PSS)', 'MB'],
  ],
  'pw-ui': [
    ['startup.toSpecListMs', 'Command start → spec / test list visible', 'ms'],
    ['run.totalMs', 'Interactive mode: run every spec (first started → last finished)', 'ms'],
    ['resources.cpuSec', 'CPU time, whole process tree', 's'],
    ['resources.peakPssMb', 'Peak memory (summed PSS)', 'MB'],
  ],
  'cy-verify': [
    ['wallMs', 'Binary verification time', 'ms'],
    ['resources.cpuSec', 'CPU time', 's'],
  ],
}
METRICS['ct-run'] = METRICS['cy-run']
METRICS['pw-ct'] = METRICS['pw-run']

export function summarize () {
  const batches = fs.existsSync(RESULTS)
    ? fs.readdirSync(RESULTS).filter((d) => fs.statSync(`${RESULTS}/${d}`).isDirectory() && !UNPUBLISHED.test(d))
    : []
  const tags = specTags()
  const out = { generatedFrom: batches, groups: {}, counts: {}, unmappedPlaywrightFiles: [] }

  for (const batchDir of batches) {
    const all = loadBatch(`${RESULTS}/${batchDir}`)

    // Each (batch, host) pair is analysed as its own batch, so no group,
    // count or comparison ever mixes machines.
    for (const host of [...new Set(all.map((r) => r.hostKey))]) {
      const b = `${batchDir} [${host}]`
      const recs = all.filter((r) => r.hostKey === host)

      out.counts[b] = { total: recs.length, warmups: recs.filter((r) => r.run.warmup).length, discarded: recs.filter((r) => r.discarded).length }

      for (const rec of recs) {
        const key = `${b}/${rec.run.key}`
        const g = out.groups[key] ||= { batch: b, batchDir, host, key: rec.run.key, scenario: rec.run.scenario, tool: rec.run.tool, compareTo: rec.run.compareTo || [], runIds: [], discardedIds: [], raw: {}, perSpec: {}, perTag: {} }

        if (rec.run.warmup) continue
        if (rec.discarded || !rec.measurement) {
          g.discardedIds.push(rec.id)
          continue
        }

        const m = derive(rec)

        g.runIds.push(rec.id)
        for (const [p] of METRICS[rec.run.scenario] || []) (g.raw[p] ||= []).push(get(m, p))

        // A tag's number is the time one run spent in specs carrying that tag.
        const tagTotals = {}
        const addSpec = (cyName, d) => {
          if (!(cyName in tags)) {
            out.unmappedPlaywrightFiles.push(cyName)

            return
          }
          ;(g.perSpec[cyName] ||= []).push(d)
          for (const t of tags[cyName]) tagTotals[t] = (tagTotals[t] || 0) + (d || 0)
        }

        if (rec.run.scenario === 'cy-run' || rec.run.scenario === 'cy-open') {
          for (const s of m.specs || []) addSpec(s.spec, s.durationMs ?? s.navToDoneMs)
        }
        if (rec.run.scenario === 'pw-run') {
          for (const f of m.files || []) addSpec(cypressTwinOf(f.file), f.durationMs)
        }
        for (const [t, v] of Object.entries(tagTotals)) (g.perTag[t] ||= []).push(v)
      }
    }
  }

  out.unmappedPlaywrightFiles = [...new Set(out.unmappedPlaywrightFiles)]

  for (const g of Object.values(out.groups)) {
    g.metrics = Object.fromEntries(Object.entries(g.raw).map(([p, v]) => [p, stats(v)]))
    delete g.raw
    g.perSpec = Object.fromEntries(Object.entries(g.perSpec).map(([k, v]) => [k, stats(v)]))
    g.perTag = Object.fromEntries(Object.entries(g.perTag).map(([k, v]) => [k, stats(v)]))
  }

  // Only the comparisons the plan lists, over metrics both sides define (the
  // same path means the same boundaries in both tools; see derive.mjs).
  out.comparisons = []
  for (const g of Object.values(out.groups)) {
    for (const targetKey of g.compareTo) {
      const t = out.groups[`${g.batch}/${targetKey}`]

      if (!t) continue
      const shared = (METRICS[g.scenario] || []).filter(([p]) => (METRICS[t.scenario] || []).some(([q]) => q === p))
      const metrics = {}

      for (const [p, label, unit] of shared) {
        const c = compare(g.metrics[p], t.metrics[p])

        if (c) metrics[p] = { label, unit, ...c }
      }
      for (const tag of Object.keys(g.perTag)) {
        const c = compare(g.perTag[tag], t.perTag[tag])

        if (c) metrics[`tag:${tag}`] = { label: `Time in specs tagged "${tag}"`, unit: 'ms', ...c }
      }
      out.comparisons.push({ batch: g.batch, from: g.key, to: t.key, metrics })
    }
  }

  return out
}

// `deltaPct` is how much lower `b` is than `a`, as a share of `a` (positive =
// b is faster/smaller). "Clear" needs an exact Mann–Whitney p < 0.05.
export function compare (a, b) {
  if (!a || !b || !a.median) return null
  const p = mannWhitneyP(a.values, b.values)

  return {
    from: a.median,
    to: b.median,
    deltaPct: Number((((a.median - b.median) / a.median) * 100).toFixed(1)),
    p: Number(p.toFixed(4)),
    nFrom: a.n,
    nTo: b.n,
    clear: p < 0.05,
  }
}

function fmt (v, unit) {
  if (v == null) return '—'
  if (unit === 'ms') return Math.abs(v) >= 10000 ? `${(v / 1000).toFixed(1)} s` : Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`
  if (unit === 's') return `${v.toFixed(1)} s`
  if (unit === 'MB') return `${Math.round(v)} MB`

  return v.toFixed(2)
}

function markdown (summary) {
  const lines = [
    '# Benchmark results',
    '',
    'Generated by `analysis/analyze.mjs` from `results/*/runs.jsonl*`. Each cell is the median, with min–max and the number of measured runs. In comparisons, a percentage is how much lower the right-hand side is; "clear" means an exact two-sided Mann–Whitney test gives p < 0.05, otherwise the difference is within run-to-run noise.',
    '',
    '## Runs per batch',
    '',
    '| Batch | Runs | Warm-ups | Discarded |',
    '|---|---|---|---|',
  ]

  for (const [b, c] of Object.entries(summary.counts)) lines.push(`| ${b} | ${c.total} | ${c.warmups} | ${c.discarded} |`)
  lines.push('')
  if (summary.unmappedPlaywrightFiles.length) lines.push(`**Unmapped Playwright files:** ${summary.unmappedPlaywrightFiles.join(', ')}`, '')

  const byBatchScenario = {}

  for (const g of Object.values(summary.groups)) {
    if (!g.runIds.length && !g.discardedIds.length) continue
    ;(byBatchScenario[`${g.batch} — ${g.scenario}`] ||= []).push(g)
  }

  for (const [title, groups] of Object.entries(byBatchScenario)) {
    const defs = METRICS[groups[0].scenario] || []

    lines.push(`## ${title}`, '')
    lines.push(`| Metric | ${groups.map((g) => g.key).join(' | ')} |`, `|---|${groups.map(() => '---').join('|')}|`)
    for (const [p, label, unit] of defs) {
      lines.push(`| ${label} | ${groups.map((g) => {
        const s = g.metrics[p]

        return s ? `${fmt(s.median, unit)} (${fmt(s.min, unit)}–${fmt(s.max, unit)}, n=${s.n})` : '—'
      }).join(' | ')} |`)
    }
    lines.push(`| Discarded runs | ${groups.map((g) => g.discardedIds.length).join(' | ')} |`, '')
  }

  const byBatch = {}

  for (const c of summary.comparisons) (byBatch[c.batch] ||= []).push(c)
  for (const [batch, comps] of Object.entries(byBatch)) {
    lines.push(`## ${batch} — comparisons`, '', 'A percentage is how much lower the right-hand side is than the left (− = right side lower).', '')
    for (const c of comps) {
      lines.push(`### ${c.from} → ${c.to}`, '', '| Metric | From | To | Change | p | n | Verdict |', '|---|---|---|---|---|---|---|')
      for (const m of Object.values(c.metrics)) {
        lines.push(`| ${m.label} | ${fmt(m.from, m.unit)} | ${fmt(m.to, m.unit)} | ${m.deltaPct >= 0 ? '−' : '+'}${Math.abs(m.deltaPct)}% | ${m.p} | ${m.nFrom}/${m.nTo} | ${m.clear ? 'clear' : 'within noise'} |`)
      }
      lines.push('')
    }
  }

  return `${lines.join('\n')}\n`
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const summary = summarize()

  fs.writeFileSync(`${RESULTS}/summary.json`, `${JSON.stringify(summary, null, 2)}\n`)
  fs.writeFileSync(`${ROOT}/RESULTS.md`, markdown(summary))
  console.log(`wrote results/summary.json and RESULTS.md from ${summary.generatedFrom.length} batches`)
  if (summary.unmappedPlaywrightFiles.length) {
    console.error(`unmapped Playwright files: ${summary.unmappedPlaywrightFiles.join(', ')}`)
    process.exitCode = 1
  }
}
