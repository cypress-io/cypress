#!/usr/bin/env node
// Runs one batch of benchmark runs, strictly one at a time.
//
//   node harness/run.mjs --batch run-chrome [--reps 5] [--only <key>,<key>] [--dry] [--append]
//   CYPRESS_RECORD_KEY=… node harness/run.mjs --batch record-replay --project-id <id>
//
// Before every run: kill leftover tool processes, pause, then wait until the
// machine is ≥90% idle over 3 s. After every run: derive metrics, validate the
// run, keep full logs in /home/user/bench-work/runs and a compact record in
// perf-benchmarks/results/<batch>/runs.jsonl. A measured run that fails
// validation is kept (marked discarded) and queued again at the end of the
// batch, so its replacement still runs among the other tools rather than
// straight after the failure; each run gets at most `--retries` replacements.
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import zlib from 'node:zlib'
import { derive, validate } from '../analysis/derive.mjs'
import { APP_DIR, APP_DIST, BENCH_ROOT, CHROME, CHROME_VERSION, RESULTS, RUNS } from './config.mjs'
import { executeRun } from './scenarios.mjs'
import { buildPlan } from './plan.mjs'
import { killStrays, sha256Dir, sleep, waitForIdle } from './lib/sys.mjs'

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
  console.error('usage: node harness/run.mjs --batch <name> [--reps N] [--only key,key] [--dry] [--append]')
  process.exit(2)
}

// The record key only ever comes from the environment (the user adds it to the
// cloud environment's settings) and is read at run time by scenarios.mjs; the
// project id isn't secret and is a flag.
const record = { projectId: opt('project-id') }
let plan = buildPlan(batch, { reps, record })

if (only) plan = plan.filter((r) => only.some((k) => r.key.startsWith(k)))
if (flag('no-warmup')) plan = plan.filter((r) => !r.warmup)
if (opt('spec-timeout')) plan = plan.map((r) => ({ ...r, specTimeoutMs: Number(opt('spec-timeout')) * 1000 }))
// Dev-only experiments: reverse the open-mode spec order, or pass a Cypress
// config override to every run.
if (opt('spec-order') === 'reverse') plan = plan.map((r) => (r.specs ? { ...r, specs: [...r.specs].reverse() } : r))
if (opt('cy-config')) plan = plan.map((r) => ({ ...r, config: [r.config, opt('cy-config')].filter(Boolean).join(',') }))
// Dev-only: limit open-mode runs to specs whose path contains this text.
if (opt('spec-filter')) {
  plan = plan.map((r) => (r.specs ? { ...r, specs: r.specs.filter((s) => s.includes(opt('spec-filter'))), expected: { tests: null, specFiles: r.specs.filter((s) => s.includes(opt('spec-filter'))).length } } : r))
}

if (flag('dry')) {
  for (const r of plan) console.log(r.id)
  console.log(`${plan.length} runs`)
  process.exit(0)
}

// --no-kill and --no-idle exist only for checking the harness while other work
// is using the machine. Their output can only go to a pilot-*/dev-* folder,
// which the analysis never publishes.
const outName = opt('out', batch)
const devMode = flag('no-kill') || flag('no-idle') || flag('no-warmup') || Boolean(opt('spec-timeout')) || Boolean(opt('spec-filter')) || Boolean(opt('spec-order')) || Boolean(opt('cy-config'))

if (devMode && !/^(pilot|dev)/.test(outName)) {
  console.error('--no-kill/--no-idle/--no-warmup need --out pilot-… or --out dev-…, which are never published')
  process.exit(2)
}

// The backends serve app/dist. A source file newer than that build means the
// tests would run against an app that doesn't match the code in git.
function staleAppBuild () {
  const built = fs.statSync(`${APP_DIST}/index.html`).mtimeMs
  const newer = []
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = `${d}/${e.name}`

      if (e.isDirectory()) walk(p)
      else if (fs.statSync(p).mtimeMs > built) newer.push(p)
    }
  }

  for (const d of ['src', 'public']) walk(`${APP_DIR}/${d}`)
  if (fs.statSync(`${APP_DIR}/index.html`).mtimeMs > built) newer.push('index.html')

  return newer
}

if (!devMode) {
  if (process.env.BENCH_APP_DIST) {
    console.error('BENCH_APP_DIST is only for dev-mode checks')
    process.exit(2)
  }

  const stale = staleAppBuild()

  if (stale.length) {
    console.error(`app/dist is older than ${stale.length} source file(s), e.g. ${stale[0]}; run npm run build in app/ first`)
    process.exit(2)
  }
}

// Only one harness may measure at a time: each one kills the other's
// processes as strays and doubles the load. A lock file holds the owner's
// pid; a stale one (its process gone) is taken over.
const LOCK = `${RUNS}/.harness.lock`

fs.mkdirSync(RUNS, { recursive: true })
try {
  const owner = Number(fs.readFileSync(LOCK, 'utf8'))

  if (owner && owner !== process.pid) {
    try {
      process.kill(owner, 0)
      console.error(`another harness (pid ${owner}) is running; refusing to start`)
      process.exit(2)
    } catch {}
  }
} catch {}
fs.writeFileSync(LOCK, String(process.pid))
process.on('exit', () => {
  try {
    if (Number(fs.readFileSync(LOCK, 'utf8')) === process.pid) fs.rmSync(LOCK)
  } catch {}
})

const resultsDir = `${RESULTS}/${outName}`
const logsDir = `${resultsDir}/logs`

const hasResults = fs.existsSync(`${resultsDir}/runs.jsonl`) || fs.existsSync(`${resultsDir}/runs.jsonl.gz`)

if (hasResults && !flag('append')) {
  console.error(`${resultsDir} already has results; pass --append to resume it, or move it aside`)
  process.exit(2)
}

// A container restart can bring the session back on a different machine type
// (the CPU model string changes, and the same suite costs ~25% more CPU), so
// every record carries the host it ran on and runs are only ever compared
// with runs from the same host.
const HOST = hostFingerprint()

// --append resumes an interrupted batch: every planned run that already has a
// valid record (or a warm-up record) *from this host* is skipped; the rest run
// again here, so a batch that moves host builds a complete set on the new one.
if (hasResults && flag('append')) {
  const text = [
    fs.existsSync(`${resultsDir}/runs.jsonl.gz`) ? zlib.gunzipSync(fs.readFileSync(`${resultsDir}/runs.jsonl.gz`)).toString('utf8') : '',
    fs.existsSync(`${resultsDir}/runs.jsonl`) ? fs.readFileSync(`${resultsDir}/runs.jsonl`, 'utf8') : '',
  ].join('\n')
  const done = new Set()
  const hostOf = recordHostResolver(resultsDir)
  let otherHost = 0

  for (const l of text.split('\n').filter(Boolean)) {
    const r = JSON.parse(l)

    if (hostOf(r) !== HOST.key) {
      otherHost++
      continue
    }
    if (r.run.warmup || !r.discarded) done.add(r.run.id.replace(/-retry\d+$/, ''))
  }
  const before = plan.length

  plan = plan.filter((r) => !done.has(r.id))
  console.log(`resuming ${batch} on ${HOST.key}: ${before - plan.length} runs already recorded on this host, ${plan.length} to go (${otherHost} records from other hosts kept, not reused)`)
}

fs.mkdirSync(logsDir, { recursive: true })
const progressFile = `${resultsDir}/progress.log`
const log = (msg) => {
  const line = `${new Date().toISOString()} ${msg}`

  console.log(line)
  fs.appendFileSync(progressFile, `${line}\n`)
}

function hostFingerprint () {
  let cpuModel = os.cpus()[0]?.model ?? 'unknown'

  try {
    cpuModel = fs.readFileSync('/proc/cpuinfo', 'utf8').match(/^model name\s*:\s*(.*)$/m)?.[1] ?? cpuModel
  } catch {}
  const cpus = os.cpus().length
  const memGb = Number((os.totalmem() / 2 ** 30).toFixed(1))
  const key = `${cpuModel} x${cpus} ${memGb}GB`

  return { key, tag: crypto.createHash('sha256').update(key).digest('hex').slice(0, 8), cpuModel, cpus, memGb, kernel: os.release() }
}

// Records written before hosts were tagged get the host from the batch's
// machine-<ms>.json files: the last one written before the run started.
function recordHostResolver (dir) {
  const machines = fs.readdirSync(dir).filter((f) => /^machine-\d+\.json$/.test(f))
  .map((f) => JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')))
  .map((m) => ({ t: Date.parse(m.recordedAt), key: `${m.cpuModel} x${m.cpus} ${m.memGb}GB` }))
  .sort((a, b) => a.t - b.t)

  return (r) => {
    if (r.host?.key) return r.host.key
    const t = r.measurement?.spawnMs

    return t == null ? null : machines.filter((m) => m.t <= t).at(-1)?.key ?? null
  }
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

// Defence in depth: nothing that leaves this process may contain the key.
function assertNoSecret (text, where) {
  const key = process.env.CYPRESS_RECORD_KEY

  if (key && key.length >= 8 && text.includes(key)) {
    throw new Error(`refusing to write ${where}: it contains the Cypress record key`)
  }
}

async function measureOnce (run, attempt, position, total) {
  const id = attempt ? `${run.id}-retry${attempt}` : run.id
  const runDir = `${RUNS}/${outName}/${HOST.tag}/${id}`

  if (!flag('no-kill')) killStrays({ log })
  await sleep(2000)
  const idle = flag('no-idle') ? null : await waitForIdle({ log })

  log(`[${position}/${total}] ${id} (idle ${idle == null ? 'not checked' : `${(idle * 100).toFixed(1)}%`})`)

  let measurement
  let error = null

  try {
    measurement = await executeRun({ ...run, id }, { runDir })
  } catch (err) {
    error = String(err?.stack || err)
  }

  const events = readEvents(`${runDir}/events.jsonl`)
  const rec = { id, batch, host: HOST, run: { ...run, id, attempt }, idleBefore: idle, measurement, events }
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
  const line = JSON.stringify(out)

  assertNoSecret(line, 'the run record')
  for (const f of ['stdout.log', 'stderr.log']) {
    if (fs.existsSync(`${runDir}/${f}`)) assertNoSecret(fs.readFileSync(`${runDir}/${f}`, 'utf8'), f)
  }

  fs.writeFileSync(`${runDir}/record.json`, JSON.stringify(out, null, 2))
  fs.appendFileSync(`${resultsDir}/runs.jsonl`, `${line}\n`)
  gzipInto(`${runDir}/stdout.log`, `${logsDir}/${id}.${HOST.tag}.stdout.log.gz`)
  gzipInto(`${runDir}/stderr.log`, `${logsDir}/${id}.${HOST.tag}.stderr.log.gz`)

  const headline = metrics?.wallMs != null ? `wall ${(metrics.wallMs / 1000).toFixed(1)} s` : metrics?.startup?.toSpecListMs != null ? `ready ${(metrics.startup.toSpecListMs / 1000).toFixed(2)} s` : ''

  log(`    ${problems.length ? `PROBLEMS: ${problems.join('; ')}` : 'ok'} ${headline} cpu ${measurement?.cpuSec ?? '?'} s foreign ${measurement?.foreignCores ?? '?'}`)

  return problems.length === 0
}

async function main () {
  fs.writeFileSync(`${resultsDir}/machine-${Date.now()}.json`, `${JSON.stringify(machineInfo(), null, 2)}\n`)
  log(`batch ${batch}: ${plan.length} runs on host ${HOST.tag} (${HOST.key}, kernel ${HOST.kernel})`)

  const queue = plan.map((run) => ({ run, attempt: 0 }))
  let discarded = 0
  let done = 0

  while (queue.length) {
    const { run, attempt } = queue.shift()
    const ok = await measureOnce(run, attempt, ++done, done + queue.length)

    if (ok || run.warmup) continue
    discarded++
    if (attempt < maxRetries) queue.push({ run, attempt: attempt + 1 })
    else log(`    giving up on ${run.id} after ${maxRetries + 1} attempts`)
  }

  if (!flag('no-kill')) killStrays({ log })
  log(`batch ${batch} done; ${discarded} discarded attempts`)
}

main().catch((err) => {
  log(`FATAL ${err?.stack || err}`)
  process.exit(1)
})
