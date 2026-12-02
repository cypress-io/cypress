#!/usr/bin/env node
// Interleaved A/B runner: node run-batch.mjs <rounds> <variant> [<variant>...]
// Each variant is a directory under /home/user/bench/variants/<name>/Cypress.
// Rounds rotate the variant order so no variant always runs first.
import fs from 'node:fs'
import os from 'node:os'
import { spawn, execSync } from 'node:child_process'

const [rounds, ...variants] = process.argv.slice(2)
// EXTRA=1 marks a top-up batch, so its round numbers never collide with excluded ones.
const EXTRA = process.env.EXTRA === '1'
const OUT = process.env.BENCH_OUT || '/home/user/bench/results'
const CHROME = execSync('ls -d $PLAYWRIGHT_BROWSERS_PATH/chromium-*/chrome-linux64/chrome | head -1').toString().trim()
const cpu = os.cpus()[0].model

fs.mkdirSync(OUT, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const loadAvg = () => os.loadavg()[0]

async function runOne (variant, round) {
  const id = `${variant}-r${round}-${Date.now()}`
  const events = `${OUT}/${id}.jsonl`

  fs.writeFileSync(events, '')
  const t0 = Date.now()
  const child = spawn(process.execPath, ['node_modules/cypress/bin/cypress', 'run', '--browser', CHROME], {
    cwd: '/home/user/bench/proj',
    env: {
      ...process.env,
      CI: 'true',
      NO_COLOR: '1',
      CYPRESS_RUN_BINARY: `/home/user/bench/variants/${variant}/Cypress/Cypress`,
      BENCH_EVENTS_FILE: events,
      ELECTRON_RUN_AS_NODE: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let out = ''

  child.stdout.on('data', (d) => { out += d })
  child.stderr.on('data', (d) => { out += d })
  const code = await new Promise((r) => child.on('exit', r))

  fs.writeFileSync(`${OUT}/${id}.log`, out)
  fs.appendFileSync(events, `${JSON.stringify({ e: 'meta', variant, round, extra: EXTRA, code, wallMs: Date.now() - t0, cpu, load1Before: null })}\n`)
  console.log(`${new Date().toISOString()} ${id} exit=${code} wall=${((Date.now() - t0) / 1000).toFixed(1)}s load1=${loadAvg().toFixed(2)}`)
}

for (let r = 0; r < Number(rounds); r++) {
  const order = variants.map((_, i) => variants[(i + r) % variants.length])

  for (const v of order) {
    // Let the machine settle between runs.
    for (let i = 0; i < 30 && loadAvg() > 0.6; i++) await sleep(2000)
    await sleep(3000)
    await runOne(v, r)
  }
}
