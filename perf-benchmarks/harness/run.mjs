#!/usr/bin/env node
// Runs one batch of benchmark runs, strictly one at a time.
//
//   node harness/run.mjs --batch run-chrome [--reps 5] [--only <key>,<key>] [--dry]
//   CYPRESS_RECORD_KEY=… node harness/run.mjs --batch record-replay --project-id <id>
//
// Before every run: kill leftover tool processes, pause, then wait until the
// machine is ≥90% idle over 3 s. After every run: derive metrics, validate the
// run, keep full logs in /home/user/bench-work/runs and a compact record in
// perf-benchmarks/results/<batch>/runs.jsonl. A measured run that fails
// validation is kept (marked discarded) and rerun, up to two more times.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import zlib from 'node:zlib'
import { derive, validate } from '../analysis/derive.mjs'
import { APP_DIST, BENCH_ROOT, CHROME, CHROME_VERSION, OPEN_MODE_DISPLAY, RESULTS, RUNS } from './config.mjs'
import { executeRun } from './scenarios.mjs'
import { buildPlan } from './plan.mjs'
import { killStrays, listProcesses, sha256Dir, sleep, waitForIdle } from './lib/sys.mjs'

const argv = process.argv.slice(2)
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`)

  return i === -1 ? def : argv[i + 1]
}
const flag = (name) => argv.includes(`--${name}`)

const batch = opt('batch')
const reps = opt('reps') ? Number(opt('reps')) : undefined
const only = opt('only') ? opt('only').split(',') : null
const maxRetries = Number(opt('retries', '2'))

if (!batch) {
  console.error('usage: node harness/run.mjs --batch <name> [--reps N] [--only key,key] [--dry]')
  process.exit(2)
}

// The record key only ever comes from the environment (the user adds it to the
// cloud environment's settings); the project id isn't secret and is a flag.
const record = { key: process.env.CYPRESS_RECORD_KEY, projectId: opt('project-id') }
let plan = buildPlan(batch, { reps, record })

if (only) plan = plan.filter((r) => only.some((k) => r.key.startsWith(k)))

if (flag('dry')) {
  for (const r of plan) console.log(r.id)
  console.log(`${plan.length} runs`)
  process.exit(0)
}

const resultsDir = `${RESULTS}/${batch}`
const logsDir = `${resultsDir}/logs`

fs.mkdirSync(logsDir, { recursive: true })
const progressFile = `${resultsDir}/progress.log`
const log = (msg) => {
  const line = `${new Date().toISOString()} ${msg}`

  console.log(line)
  fs.appendFileSync(progressFile, `${line}\n`)
}

function ensureDisplay () {
  if (listProcesses().some((p) => p.args.includes(`Xvfb ${OPEN_MODE_DISPLAY} `))) return
  spawn('Xvfb', [OPEN_MODE_DISPLAY, '-screen', '0', '1920x1080x24', '-nolisten', 'tcp'], { detached: true, stdio: 'ignore' }).unref()
}

function machineInfo () {
  const sh = (c) => {
    try {
      return execFileSync('bash', ['-c', c], { encoding: 'utf8' }).trim()
    } catch {
      return null
    }
  }

  return {
    recordedAt: new Date().toISOString(),
    cpus: os.cpus().length,
    cpuModel: os.cpus()[0]?.model,
    memGb: Number((os.totalmem() / 2 ** 30).toFixed(1)),
    kernel: os.release(),
    node: process.version,
    chrome: sh(`${CHROME} --version`),
    appDistHash: sha256Dir(APP_DIST),
    gitSha: sh(`git -C ${BENCH_ROOT} rev-parse HEAD`),
    gitDirty: sh(`git -C ${BENCH_ROOT} status --porcelain -- . | wc -l`),
  }
}

function gzipInto (src, dest) {
  if (fs.existsSync(src)) fs.writeFileSync(dest, zlib.gzipSync(fs.readFileSync(src)))
}

function readEvents (file) {
  if (!fs.existsSync(file)) return []

  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
}

async function main () {
  fs.writeFileSync(`${resultsDir}/machine-${Date.now()}.json`, `${JSON.stringify(machineInfo(), null, 2)}\n`)
  if (plan.some((r) => r.scenario === 'cy-open' || r.scenario === 'pw-ui')) ensureDisplay()
  log(`batch ${batch}: ${plan.length} runs`)

  let discarded = 0

  for (const [i, run] of plan.entries()) {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const id = attempt ? `${run.id}-retry${attempt}` : run.id
      const runDir = `${RUNS}/${batch}/${id}`

      killStrays({ log })
      await sleep(2000)
      const idle = await waitForIdle({ log })

      log(`[${i + 1}/${plan.length}] ${id} (idle ${(idle * 100).toFixed(1)}%)`)

      let measurement
      let error = null

      try {
        measurement = await executeRun({ ...run, id }, { runDir })
      } catch (err) {
        error = String(err?.stack || err)
      }

      const events = readEvents(`${runDir}/events.jsonl`)
      const rec = { id, batch, run: { ...run, id, attempt }, idleBefore: idle, measurement, events }
      let metrics = null
      let problems = []

      if (error) {
        problems = [`harness error: ${error.split('\n')[0]}`]
      } else {
        try {
          metrics = derive(rec)
          problems = validate(rec, metrics, { chromeVersion: CHROME_VERSION })
        } catch (err) {
          problems = [`derive error: ${String(err?.stack || err).split('\n')[0]}`]
        }
      }

      const out = { ...rec, metrics, problems, error, discarded: !run.warmup && problems.length > 0 }

      fs.writeFileSync(`${runDir}/record.json`, JSON.stringify(out, null, 2))
      fs.appendFileSync(`${resultsDir}/runs.jsonl`, `${JSON.stringify(out)}\n`)
      gzipInto(`${runDir}/stdout.log`, `${logsDir}/${id}.stdout.log.gz`)
      gzipInto(`${runDir}/stderr.log`, `${logsDir}/${id}.stderr.log.gz`)

      const headline = metrics?.wallMs != null ? `wall ${(metrics.wallMs / 1000).toFixed(1)} s` : metrics?.startup?.toSpecListMs != null ? `ready ${(metrics.startup.toSpecListMs / 1000).toFixed(2)} s` : ''

      log(`    ${problems.length ? `PROBLEMS: ${problems.join('; ')}` : 'ok'} ${headline} cpu ${measurement?.cpuSec ?? '?'} s`)

      if (!problems.length || run.warmup) break
      discarded++
      if (attempt === maxRetries) log(`    giving up on ${run.id} after ${maxRetries + 1} attempts`)
    }
  }

  killStrays({ log })
  log(`batch ${batch} done; ${discarded} discarded attempts`)
}

main().catch((err) => {
  log(`FATAL ${err?.stack || err}`)
  process.exit(1)
})
