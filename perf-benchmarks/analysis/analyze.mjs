#!/usr/bin/env node
// Builds every published number from the committed raw records alone:
//
//   node analysis/analyze.mjs            → results/summary.json and RESULTS.md
//
// Warm-up runs and discarded (failed-validation) runs are excluded from the
// statistics but counted in the report. Metrics are recomputed from raw events
// with derive.mjs rather than trusted from the stored copy, so a change to a
// metric definition applies to every run.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { derive } from './derive.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RESULTS = `${ROOT}/results`
const BASELINE_CYPRESS = 'cy-16.5.0'

function loadBatch (dir) {
  const plain = `${dir}/runs.jsonl`
  const gz = `${dir}/runs.jsonl.gz`
  let text = ''

  if (fs.existsSync(plain)) text = fs.readFileSync(plain, 'utf8')
  else if (fs.existsSync(gz)) text = zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8')

  return text.split('\n').filter(Boolean).map((l) => JSON.parse(l))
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

// Which metrics each scenario reports, with a label and unit for the tables.
const METRICS = {
  'cy-run': [
    ['wallMs', 'Total wall-clock time', 'ms'],
    ['startup.toBeforeRunMs', 'Command start → config and plugins loaded (before:run)', 'ms'],
    ['startup.toFirstTestMs', 'Command start → first test running', 'ms'],
    ['browser.launchToProcessMs', 'before:browser:launch → Chrome process started', 'ms'],
    ['browser.processToFirstTestMs', 'Chrome process started → first test running', 'ms'],
    ['browser.launchToFirstTestMs', 'Browser launch → first test running', 'ms'],
    ['totals.sumSpecDurationMs', 'Test execution time (sum of spec durations)', 'ms'],
    ['totals.sumSetupMs', 'Per-spec setup, summed (before:spec → first test)', 'ms'],
    ['totals.sumTeardownMs', 'Per-spec teardown, summed (last test → after:spec)', 'ms'],
    ['gaps.meanMs', 'Mean gap between spec files (end of one → start of next)', 'ms'],
    ['totals.shutdownMs', 'after:run → process exit', 'ms'],
    ['resources.cpuSec', 'CPU time, whole process tree', 's'],
    ['resources.avgCores', 'Average cores busy', 'cores'],
    ['resources.peakCores', 'Peak cores busy (busiest second)', 'cores'],
    ['resources.peakPssMb', 'Peak memory (summed PSS)', 'MB'],
  ],
  'pw-run': [
    ['wallMs', 'Total wall-clock time', 'ms'],
    ['startup.toBeginMs', 'Command start → test run begins (onBegin)', 'ms'],
    ['startup.toFirstTestMs', 'Command start → first test running', 'ms'],
    ['browser.browserLaunchMedianMs', 'Browser launch (Playwright `browser` fixture)', 'ms'],
    ['totals.sumFileDurationMs', 'Test execution time (sum of file durations)', 'ms'],
    ['gaps.meanMs', 'Mean gap between spec files (same worker)', 'ms'],
    ['totals.shutdownMs', 'onEnd → process exit', 'ms'],
    ['resources.cpuSec', 'CPU time, whole process tree', 's'],
    ['resources.avgCores', 'Average cores busy', 'cores'],
    ['resources.peakCores', 'Peak cores busy (busiest second)', 'cores'],
    ['resources.peakPssMb', 'Peak memory (summed PSS)', 'MB'],
  ],
  'cy-open': [
    ['startup.toBrowserLaunchMs', 'Command start → browser launch requested', 'ms'],
    ['startup.toChromeProcessMs', 'Command start → Chrome process started', 'ms'],
    ['startup.toSpecListMs', 'Command start → spec list visible in Chrome', 'ms'],
    ['browser.launchToSpecListMs', 'Browser launch → spec list visible', 'ms'],
    ['totals.sumNavToDoneMs', 'Open-mode run time (sum of per-spec times)', 'ms'],
    ['totals.firstNavToLastDoneMs', 'First spec opened → last spec finished', 'ms'],
    ['resources.cpuSec', 'CPU time, whole process tree', 's'],
    ['resources.peakPssMb', 'Peak memory (summed PSS)', 'MB'],
  ],
  'pw-ui': [
    ['startup.toSpecListMs', 'Command start → test list visible in UI mode', 'ms'],
    ['run.runAllMs', 'UI mode "run all" time', 'ms'],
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
  const batches = fs.existsSync(RESULTS) ? fs.readdirSync(RESULTS).filter((d) => fs.statSync(`${RESULTS}/${d}`).isDirectory()) : []
  const tags = specTags()
  const out = { generatedFrom: batches, groups: {}, counts: {} }

  for (const b of batches) {
    const recs = loadBatch(`${RESULTS}/${b}`)

    out.counts[b] = { total: recs.length, warmups: recs.filter((r) => r.run.warmup).length, discarded: recs.filter((r) => r.discarded).length }

    for (const rec of recs) {
      if (rec.run.warmup || rec.discarded || !rec.measurement) continue
      const key = `${b}/${rec.run.key}`
      const g = out.groups[key] ||= { batch: b, key: rec.run.key, scenario: rec.run.scenario, tool: rec.run.tool, runIds: [], raw: {}, perSpec: {}, perTag: {} }
      const m = derive(rec)

      g.runIds.push(rec.id)
      for (const [p] of METRICS[rec.run.scenario] || []) (g.raw[p] ||= []).push(get(m, p))

      // A tag's number is the time one run spent in specs carrying that tag.
      const tagTotals = {}
      const addSpec = (cyName, d) => {
        ;(g.perSpec[cyName] ||= []).push(d)
        for (const t of tags[cyName] || []) tagTotals[t] = (tagTotals[t] || 0) + (d || 0)
      }

      for (const s of m.specs || []) addSpec(s.spec, s.durationMs ?? s.navToDoneMs)
      for (const f of m.files || []) addSpec(f.file.replace('playwright/tests/', 'cypress/e2e/').replace('.spec.ts', '.cy.ts'), f.durationMs)
      for (const [t, v] of Object.entries(tagTotals)) (g.perTag[t] ||= []).push(v)
    }
  }

  for (const g of Object.values(out.groups)) {
    g.metrics = Object.fromEntries(Object.entries(g.raw).map(([p, v]) => [p, stats(v)]))
    delete g.raw
    g.perSpec = Object.fromEntries(Object.entries(g.perSpec).map(([k, v]) => [k, stats(v)]))
    g.perTag = Object.fromEntries(Object.entries(g.perTag).map(([k, v]) => [k, stats(v)]))
  }

  return out
}

// "Clear" only when every run of one tool beat every run of the other; with
// overlapping ranges the difference is reported as within run-to-run noise.
export function compare (a, b) {
  if (!a || !b) return null
  const pct = ((a.median - b.median) / a.median) * 100

  return {
    from: a.median,
    to: b.median,
    deltaPct: Number(pct.toFixed(1)),
    clear: a.max < b.min || b.max < a.min,
  }
}

function fmt (v, unit) {
  if (v == null) return '—'
  if (unit === 'ms') return v >= 10000 ? `${(v / 1000).toFixed(1)} s` : v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`
  if (unit === 's') return `${v.toFixed(1)} s`
  if (unit === 'MB') return `${Math.round(v)} MB`

  return v.toFixed(2)
}

function markdown (summary) {
  const lines = ['# Benchmark results', '', 'Generated by `analysis/analyze.mjs` from `results/*/runs.jsonl*`. Medians, with min–max and n. "Clear" means every run of one side beat every run of the other.', '']

  lines.push('## Runs per batch', '', '| Batch | Runs | Warm-ups | Discarded |', '|---|---|---|---|')
  for (const [b, c] of Object.entries(summary.counts)) lines.push(`| ${b} | ${c.total} | ${c.warmups} | ${c.discarded} |`)
  lines.push('')

  const byBatch = {}

  for (const g of Object.values(summary.groups)) (byBatch[g.batch] ||= []).push(g)

  for (const [b, groups] of Object.entries(byBatch)) {
    lines.push(`## ${b}`, '')
    const scen = groups[0].scenario
    const metricDefs = new Map()

    for (const g of groups) for (const d of METRICS[g.scenario] || []) metricDefs.set(d[0], d)
    lines.push(`| Metric | ${groups.map((g) => g.key).join(' | ')} |`, `|---|${groups.map(() => '---').join('|')}|`)
    for (const [p, label, unit] of metricDefs.values()) {
      lines.push(`| ${label} | ${groups.map((g) => {
        const s = g.metrics[p]

        return s ? `${fmt(s.median, unit)} (${fmt(s.min, unit)}–${fmt(s.max, unit)}, n=${s.n})` : '—'
      }).join(' | ')} |`)
    }

    const base = groups.find((g) => g.key.startsWith(BASELINE_CYPRESS))

    if (base && scen) {
      lines.push('', `Compared with ${base.key}:`, '')
      lines.push(`| Metric | ${groups.filter((g) => g !== base).map((g) => `${g.key} → ${base.key}`).join(' | ')} |`, `|---|${groups.filter((g) => g !== base).map(() => '---').join('|')}|`)
      for (const [p, label] of metricDefs.values()) {
        lines.push(`| ${label} | ${groups.filter((g) => g !== base).map((g) => {
          const c = compare(g.metrics[p], base.metrics[p])

          return c ? `${c.deltaPct > 0 ? '−' : '+'}${Math.abs(c.deltaPct)}% ${c.clear ? '(clear)' : '(within noise)'}` : '—'
        }).join(' | ')} |`)
      }
    }
    lines.push('')
  }

  return `${lines.join('\n')}\n`
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const summary = summarize()

  fs.writeFileSync(`${RESULTS}/summary.json`, `${JSON.stringify(summary, null, 2)}\n`)
  fs.writeFileSync(`${ROOT}/RESULTS.md`, markdown(summary))
  console.log(`wrote results/summary.json and RESULTS.md from ${summary.generatedFrom.length} batches`)
}
