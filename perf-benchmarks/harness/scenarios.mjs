// How each kind of run is launched. Every scenario calls the tool's own CLI the
// way a user would from the project root, with defaults left alone.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { APP_PORT, CHROME, OPEN_MODE_DISPLAY } from './config.mjs'
import { startBackends } from './lib/app.mjs'
import * as cdp from './lib/cdp.mjs'
import { cleanEnv, runMeasured } from './lib/measure.mjs'
import { sleep } from './lib/sys.mjs'

const cypressBin = (project) => `${project}/node_modules/cypress/bin/cypress`
const playwrightCli = (project) => `${project}/node_modules/@playwright/test/cli.js`

async function waitFor (fn, timeoutMs, intervalMs = 25) {
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    const v = fn()

    if (v) return v
    await sleep(intervalMs)
  }

  throw new Error(`waitFor timed out after ${timeoutMs} ms`)
}

function cypressRunArgs (run) {
  const args = ['run']

  if (run.testingType === 'component') args.push('--component')
  if (run.browser === 'chrome') args.push('--browser', CHROME)
  if (run.spec) args.push('--spec', run.spec)
  if (run.config) args.push('--config', run.config)
  if (run.record) args.push('--record')

  return args
}

// Opens the runner page Cypress launched in Chrome and waits until the spec
// list has rendered. With mode 'run' it then opens every spec in turn through
// the runner's own route and waits for the open-mode marker to report it done.
function cypressOpenController (run) {
  return async ({ sampler }) => {
    const chrome = await waitFor(() => sampler.chromeMains.find((c) => c.debugPort), 180000)
    const target = await cdp.waitForTarget(chrome.debugPort, (t) => t.type === 'page' && t.url.includes('/__/'), { timeoutMs: 180000 })
    const client = await cdp.connect(target.webSocketDebuggerUrl)
    const ready = await cdp.pollUntil(client, `(() => { const b = document.body; return !!(b && b.textContent.includes(${JSON.stringify(run.readyText)})) })()`, { timeoutMs: 180000 })
    const result = { chrome, targetUrl: target.url, specListVisibleMs: ready.t, specs: [] }

    if (run.mode === 'run') {
      for (const spec of run.specs) {
        const navT = await client.evaluate(`(() => { location.hash = ${JSON.stringify(`#/specs/runner?file=${spec}`)}; return Date.now() })()`)
        const done = await cdp.pollUntil(client, `(() => {
          const ev = (window.__bench || []).filter((e) => e.spec === ${JSON.stringify(spec)} && e.t >= ${navT})
          const d = ev.find((e) => e.ev === 'spec:done')
          const l = ev.find((e) => e.ev === 'spec:loaded')
          return d ? { loadedT: l ? l.t : null, doneT: d.t, passed: d.passed, failed: d.failed, pending: d.pending } : null
        })()`, { timeoutMs: 10 * 60 * 1000, intervalMs: 50 })

        result.specs.push({ spec, navT, seenT: done.t, ...done.value })
      }
    }

    client.close()

    return result
  }
}

// Playwright UI mode served over HTTP (--ui-port), viewed in the same Chrome
// for Testing build every other scenario uses. The selectors are filled in by
// the pilot once UI mode's DOM has been inspected for this Playwright version.
function playwrightUiController (run) {
  return async ({ cgroup, sampler, dir }) => {
    const stdoutFile = `${dir}/stdout.log`
    const url = await waitFor(() => {
      const m = fs.readFileSync(stdoutFile, 'utf8').match(/https?:\/\/127\.0\.0\.1:\d+\S*/)

      return m ? m[0] : null
    }, 120000)
    const urlSeenMs = Date.now()
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-ui-chrome-'))
    const wrapped = cgroup.wrap(CHROME, [
      // --no-sandbox because the container runs as root, where Chrome refuses
      // to start sandboxed; Cypress and Playwright pass it for the same reason.
      `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--no-sandbox',
      '--window-size=1280,800', url,
    ])
    const { spawn } = await import('node:child_process')

    spawn(wrapped.cmd, wrapped.args, { env: cleanEnv({ DISPLAY: OPEN_MODE_DISPLAY }), stdio: 'ignore' })
    const port = await waitFor(() => {
      try {
        return Number(fs.readFileSync(`${profile}/DevToolsActivePort`, 'utf8').split('\n')[0]) || null
      } catch {
        return null
      }
    }, 60000)
    const target = await cdp.waitForTarget(port, (t) => t.type === 'page' && t.url.startsWith(url.split('#')[0].replace(/\/$/, '')), { timeoutMs: 60000 })
    const client = await cdp.connect(target.webSocketDebuggerUrl)
    const ready = await cdp.pollUntil(client, run.uiReadyExpression, { timeoutMs: 180000 })
    const result = { url, urlSeenMs, specListVisibleMs: ready.t, readyValue: ready.value }

    if (run.mode === 'run') {
      const startT = await client.evaluate(run.uiRunAllExpression)
      const done = await cdp.pollUntil(client, run.uiDoneExpression, { timeoutMs: 60 * 60 * 1000, intervalMs: 100 })

      result.runStartT = startT
      result.runDoneT = done.t
      result.doneValue = done.value
    }

    client.close()

    return result
  }
}

export async function executeRun (run, { runDir }) {
  const eventsFile = `${runDir}/events.jsonl`

  fs.mkdirSync(runDir, { recursive: true })
  fs.writeFileSync(eventsFile, '')

  const backends = run.backends ? await startBackends({ basePort: APP_PORT, count: run.backends, logDir: runDir }) : null

  try {
    for (const p of run.cleanPaths || []) fs.rmSync(path.join(run.project, p), { recursive: true, force: true })

    const common = { id: run.id, dir: runDir, cwd: run.project, chromePath: CHROME }

    switch (run.scenario) {
      case 'cy-run':
      case 'ct-run':
        return await runMeasured({
          ...common,
          cmd: process.execPath,
          args: [cypressBin(run.project), ...cypressRunArgs(run)],
          env: cleanEnv({ CI: 'true', BENCH_EVENTS_FILE: eventsFile, ...run.env }),
        })

      case 'cy-open':
        return await runMeasured({
          ...common,
          cmd: process.execPath,
          args: [cypressBin(run.project), 'open', '--e2e', '--browser', CHROME],
          env: cleanEnv({ DISPLAY: OPEN_MODE_DISPLAY, BENCH_EVENTS_FILE: eventsFile, ...run.env }),
          controller: cypressOpenController(run),
        })

      case 'cy-verify': {
        fs.rmSync(path.join(os.homedir(), '.cache/Cypress', run.tool.version, 'binary_state.json'), { force: true })

        return await runMeasured({
          ...common,
          cmd: process.execPath,
          args: [cypressBin(run.project), 'verify'],
          env: cleanEnv({ CI: 'true' }),
        })
      }

      case 'pw-run':
      case 'pw-ct':
        return await runMeasured({
          ...common,
          cmd: process.execPath,
          args: [playwrightCli(run.project), 'test', ...(run.pwArgs || [])],
          env: cleanEnv({ CI: 'true', BENCH_EVENTS_FILE: eventsFile, BENCH_CHROME: CHROME, FH_APP_PORT: String(APP_PORT), ...run.env }),
        })

      case 'pw-ui':
        return await runMeasured({
          ...common,
          cmd: process.execPath,
          args: [playwrightCli(run.project), 'test', '--ui-port=0', '--ui-host=127.0.0.1', ...(run.pwArgs || [])],
          env: cleanEnv({ BENCH_EVENTS_FILE: eventsFile, BENCH_CHROME: CHROME, FH_APP_PORT: String(APP_PORT), DISPLAY: OPEN_MODE_DISPLAY, ...run.env }),
          controller: playwrightUiController(run),
        })

      default:
        throw new Error(`unknown scenario ${run.scenario}`)
    }
  } finally {
    await backends?.stop()
  }
}
