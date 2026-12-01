#!/usr/bin/env node
// Materializes CT projects and runs every spec once, to prove each combination
// works before it is measured. Not a benchmark: runs are sequential, timings are
// rough wall-clock seconds, and nothing is cleaned between runs.
//
//   node ct/verify.mjs --combo all --sizes S,L
//   node ct/verify.mjs --combo cy-13.17.0-webpack-jit,pw-ct-1.62.1 --sizes M
//
// Cypress runs through the CLI in /home/user/bench-work/tools/cypress-<version>
// (pass --project-cli to use the project's own node_modules/cypress instead);
// Playwright runs through the project's @playwright/test CLI with --workers=1.
// Counts come from the benchmark event files, not from parsing console output.
// Prints one JSON line per run and exits non-zero if any run is not fully green.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { COMBOS, findCombo, materialize } from './materialize.mjs'

const CHROME = '/home/user/bench-work/chrome/cft-157.0.8103.78/chrome'
const TOOLS = '/home/user/bench-work/tools'
const LOG_DIR = '/home/user/bench-work/logs/ct-verify'
const EXPECTED_TESTS = 60

function parseArgs (argv) {
  const args = { combos: 'all', sizes: ['S'], projectCli: false, materialize: true }

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]

    if (a === '--combo') args.combos = argv[++i]
    else if (a === '--sizes' || a === '--size') args.sizes = argv[++i].split(',')
    else if (a === '--project-cli') args.projectCli = true
    else if (a === '--no-materialize') args.materialize = false
    else throw new Error(`unknown argument ${a}`)
  }

  return args
}

function run (cmd, args, { cwd, env, logFile }) {
  return new Promise((resolve) => {
    const out = fs.openSync(logFile, 'w')
    const started = Date.now()
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', out, out] })

    child.on('exit', (code, signal) => {
      fs.closeSync(out)
      resolve({ code, signal, seconds: Math.round((Date.now() - started) / 100) / 10 })
    })
  })
}

function readEvents (file) {
  if (!fs.existsSync(file)) return []

  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
}

// The same variables the harness strips, plus DISABLE_SNAPSHOT_REQUIRE: some
// agent hosts export it for Cypress monorepo development, and a packaged
// Cypress 13 binary cannot start with it set ("Cannot find module
// './start-cypress'").
const STRIP_ENV = [/^CYPRESS_/, /^ELECTRON_/, /^DISPLAY$/, /^NODE_OPTIONS$/, /^DEBUG$/, /^PW_/, /^PLAYWRIGHT_/, /^BENCH_/, /^CI$/, /^npm_/, /^DISABLE_SNAPSHOT_REQUIRE$/]

function baseEnv (extra) {
  const env = {}

  for (const [key, value] of Object.entries(process.env)) {
    if (!STRIP_ENV.some((re) => re.test(key))) env[key] = value
  }

  return { ...env, ...extra }
}

async function verifyCypress (combo, dir, size, { projectCli }) {
  const eventsFile = path.join(LOG_DIR, `${combo.id}-${size}.events.jsonl`)
  const logFile = path.join(LOG_DIR, `${combo.id}-${size}.log`)
  const cli = projectCli ? path.join(dir, 'node_modules/.bin/cypress') : `${TOOLS}/cypress-${combo.version}/node_modules/.bin/cypress`

  fs.rmSync(eventsFile, { force: true })

  const result = await run('xvfb-run', ['-a', cli, 'run', '--component', '--project', dir, '--browser', CHROME], {
    cwd: dir,
    env: baseEnv({ BENCH_EVENTS_FILE: eventsFile }),
    logFile,
  })
  const events = readEvents(eventsFile)
  const before = events.find((e) => e.ev === 'before:run') ?? {}
  const after = events.find((e) => e.ev === 'after:run') ?? {}
  const specs = events.filter((e) => e.ev === 'after:spec')

  return {
    exit: result.code,
    seconds: result.seconds,
    tests: after.totalTests ?? null,
    passed: after.totalPassed ?? null,
    failed: after.totalFailed ?? null,
    pending: after.totalPending ?? null,
    specs: specs.length,
    cypress: before.cypressVersion ?? null,
    browser: before.browser ? `${before.browser} ${before.browserVersion}` : null,
    log: logFile,
  }
}

async function verifyPlaywright (combo, dir, size) {
  const eventsFile = path.join(LOG_DIR, `${combo.id}-${size}.events.jsonl`)
  const logFile = path.join(LOG_DIR, `${combo.id}-${size}.log`)

  fs.rmSync(eventsFile, { force: true })

  const result = await run(process.execPath, [path.join(dir, 'node_modules/@playwright/test/cli.js'), 'test', '--workers=1'], {
    cwd: dir,
    env: baseEnv({ BENCH_EVENTS_FILE: eventsFile, BENCH_CHROME: CHROME, CI: 'true' }),
    logFile,
  })
  const events = readEvents(eventsFile)
  const ends = events.filter((e) => e.ev === 'test:end')
  const count = (status) => ends.filter((e) => e.status === status).length

  return {
    exit: result.code,
    seconds: result.seconds,
    tests: events.find((e) => e.ev === 'begin')?.tests ?? null,
    passed: count('passed'),
    failed: count('failed') + count('timedOut') + count('interrupted'),
    pending: count('skipped'),
    specs: new Set(ends.map((e) => e.file)).size,
    playwright: events.find((e) => e.ev === 'begin')?.version ?? null,
    status: events.find((e) => e.ev === 'end')?.status ?? null,
    log: logFile,
  }
}

async function main () {
  const args = parseArgs(process.argv.slice(2))
  const combos = args.combos === 'all' ? COMBOS : args.combos.split(',').map(findCombo)
  let allGreen = true

  fs.mkdirSync(LOG_DIR, { recursive: true })

  for (const size of args.sizes) {
    for (const combo of combos) {
      const info = args.materialize ? materialize(combo.id, size) : { dir: path.join('/home/user/bench-work/projects/ct', combo.id, size) }
      const outcome = combo.tool === 'cypress'
        ? await verifyCypress(combo, info.dir, size, args)
        : await verifyPlaywright(combo, info.dir, size)
      const green = outcome.exit === 0 && outcome.tests === EXPECTED_TESTS && outcome.passed === EXPECTED_TESTS && outcome.failed === 0

      allGreen &&= green
      process.stdout.write(`${JSON.stringify({ combo: combo.id, size, green, ...outcome })}\n`)
    }
  }

  process.exitCode = allGreen ? 0 : 1
}

main()
