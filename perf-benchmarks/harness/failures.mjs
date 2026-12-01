#!/usr/bin/env node
// Lists what went wrong in a results folder: each run's validation problems
// and the exact failing specs/tests with their errors.
//
//   node harness/failures.mjs results/pilot-hardening-1 [--json]
import fs from 'node:fs'
import zlib from 'node:zlib'

const dir = process.argv[2]
const asJson = process.argv.includes('--json')

if (!dir) {
  console.error('usage: node harness/failures.mjs <results dir> [--json]')
  process.exit(2)
}

const text = [
  fs.existsSync(`${dir}/runs.jsonl.gz`) ? zlib.gunzipSync(fs.readFileSync(`${dir}/runs.jsonl.gz`)).toString('utf8') : '',
  fs.existsSync(`${dir}/runs.jsonl`) ? fs.readFileSync(`${dir}/runs.jsonl`, 'utf8') : '',
].join('\n')
const out = []

for (const l of text.split('\n').filter(Boolean)) {
  const r = JSON.parse(l)
  const failures = []

  for (const e of r.events || []) {
    if (e.ev === 'after:spec') {
      for (const t of e.failedTests || []) failures.push({ spec: e.spec, test: t.title, error: t.error })
      if (e.error) failures.push({ spec: e.spec, test: '(spec error)', error: String(e.error).slice(0, 800) })
    }
    if (e.ev === 'test:end' && e.status !== 'passed' && e.status !== 'skipped') {
      failures.push({ spec: e.file, test: e.title, error: e.error })
    }
  }

  for (const s of r.measurement?.controllerResult?.specs || []) {
    if (s.failed) failures.push({ spec: s.spec, test: `(${s.failed} failed in open mode)`, error: null })
  }

  if (r.problems?.length || failures.length) out.push({ id: r.id, key: r.run.key, scenario: r.run.scenario, problems: r.problems, failures })
}

if (asJson) {
  console.log(JSON.stringify(out, null, 2))
} else {
  for (const r of out) {
    console.log(`${r.id} [${r.scenario}]`)
    for (const p of r.problems || []) console.log(`  problem: ${p}`)
    for (const f of r.failures) console.log(`  FAIL ${f.spec} :: ${f.test}${f.error ? `\n       ${f.error.replace(/\x1b\[[0-9;]*m/g, '').split('\n').slice(0, 3).join(' | ').slice(0, 400)}` : ''}`)
  }
  console.log(`${out.length} runs with problems`)
}
