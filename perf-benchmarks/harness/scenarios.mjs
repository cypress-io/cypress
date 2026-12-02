// How each kind of run is launched. Every scenario calls the tool's own CLI the
// way a user would from the project root, with defaults left alone.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { APP_PORT, CHROME, CYPRESS_VERSIONS, WORK } from './config.mjs'
import { startBackends } from './lib/app.mjs'
import * as cdp from './lib/cdp.mjs'
import { cleanEnv, runMeasured } from './lib/measure.mjs'
import { playwrightUiChromeArgs } from './lib/pw-ui-launch.mjs'
import { sleep } from './lib/sys.mjs'

const cypressBin = (project) => `${project}/node_modules/cypress/bin/cypress`
const playwrightCli = (project) => `${project}/node_modules/@playwright/test/cli.js`

// Display for open-mode runs. Each run starts its own Xvfb here inside its
// cgroup; the number is high enough not to collide with xvfb-run or the Xvfb
// that `cypress run` starts for itself.
const RUN_DISPLAY = ':120'

// Playwright 1.65.1 records video with its own ffmpeg build (revision 1013),
// installed here; no browsers are installed in it.
const PW_BROWSERS_PATH = `${WORK}/pw-browsers`

// A returning user has already dismissed each major version's welcome page.
// Without this, 13, 14 and 15 stop on that page in `cypress open` and never
// launch the browser, while 16 skips it only for unattended launches.
function dismissCypressWelcome () {
  const file = path.join(os.homedir(), '.config/Cypress/cy/production/projects/__global__/state.json')
  let state = {}

  try {
    state = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {}
  state.majorVersionWelcomeDismissed = { ...(state.majorVersionWelcomeDismissed || {}) }
  for (const v of CYPRESS_VERSIONS) state.majorVersionWelcomeDismissed[v.split('.')[0]] ??= 1796000000000
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(state))
}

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
  if (run.browser === 'chrome') args.push('--browser', run.browserPath ?? CHROME)
  if (run.spec) args.push('--spec', run.spec)
  if (run.config) args.push('--config', run.config)
  if (run.record) args.push('--record')

  return args
}

// The record key is read from the harness's environment at the moment of the
// run and never stored in the run descriptor, so it can't reach a results file.
function recordEnv (run) {
  if (!run.record) return {}
  if (!process.env.CYPRESS_RECORD_KEY || !run.projectId) throw new Error('recording needs CYPRESS_RECORD_KEY and a project id')

  return { CYPRESS_RECORD_KEY: process.env.CYPRESS_RECORD_KEY, CYPRESS_PROJECT_ID: run.projectId }
}

// Opens the runner page Cypress launched in Chrome and waits until the spec
// list has rendered. With mode 'run' it then opens every spec in turn through
// the runner's own route and waits for the open-mode marker to report it done.
function cypressOpenController (run) {
  return async ({ sampler, dir }) => {
    const chrome = await waitFor(() => sampler.chromeMains.find((c) => c.debugPort), 180000)
    const target = await cdp.waitForTarget(chrome.debugPort, (t) => t.type === 'page' && t.url.includes('/__/'), { timeoutMs: 180000 })
    const client = await cdp.connect(target.webSocketDebuggerUrl)
    const ready = await cdp.pollUntil(client, `(() => { const b = document.body; return !!(b && b.textContent.includes(${JSON.stringify(run.readyText)})) })()`, { timeoutMs: 180000 })
    const result = { chrome, targetUrl: target.url, specListVisibleMs: ready.t, specs: [] }

    if (run.mode === 'run') {
      for (const spec of run.specs) {
        const navT = await client.evaluate(`(() => { location.hash = ${JSON.stringify(`#/specs/runner?file=${spec}`)}; return Date.now() })()`)

        try {
          const done = await cdp.pollUntil(client, `(() => {
            const ev = (window.__bench || []).filter((e) => e.spec === ${JSON.stringify(spec)} && e.t >= ${navT})
            const d = ev.find((e) => e.ev === 'spec:done')
            const l = ev.find((e) => e.ev === 'spec:loaded')
            return d ? { loadedT: l ? l.t : null, doneT: d.t, passed: d.passed, failed: d.failed, pending: d.pending } : null
          })()`, { timeoutMs: run.specTimeoutMs ?? 10 * 60 * 1000, intervalMs: 50 })

          result.specs.push({ spec, navT, seenT: done.t, ...done.value })
        } catch (err) {
          // Keep what finished and name the spec that didn't, with what the
          // runner showed at that moment, so a hang can be diagnosed; the run
          // is still invalid (validate() sees missing specs).
          result.timedOutSpec = { spec, navT, after: Date.now() - navT }
          try {
            result.timedOutSpec.page = await client.evaluate(`(() => ({
              hash: location.hash,
              bench: (window.__bench || []).filter((e) => e.spec === ${JSON.stringify(spec)}),
              reporter: (document.querySelector('.reporter') || document.body).innerText.slice(-3000),
            }))()`)
            const shot = await client.send('Page.captureScreenshot', { format: 'png' }, 20000)

            fs.writeFileSync(`${dir}/timeout-${path.basename(spec)}.png`, Buffer.from(shot.data, 'base64'))
          } catch {}
          client.close()

          return result
        }
      }
    }

    client.close()

    return result
  }
}

// Playwright UI mode served with --ui-port and shown in the pinned Chrome for
// Testing build, launched with the same arguments Playwright's own UI window
// uses (see lib/pw-ui-launch.mjs). The viewer runs inside the run's cgroup, as
// Cypress's browser does in open mode.
function playwrightUiController (run) {
  return async ({ cgroup, dir, env }) => {
    const url = await waitFor(() => {
      const m = fs.readFileSync(`${dir}/stdout.log`, 'utf8').match(/https?:\/\/127\.0\.0\.1:\d+\S*/)

      return m ? m[0] : null
    }, 120000)
    const urlSeenMs = Date.now()
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-ui-chrome-'))
    const wrapped = cgroup.wrap(CHROME, playwrightUiChromeArgs({ url, profileDir: profile }))

    spawn(wrapped.cmd, wrapped.args, { env, stdio: 'ignore' })
    const port = await waitFor(() => {
      try {
        return Number(fs.readFileSync(`${profile}/DevToolsActivePort`, 'utf8').split('\n')[0]) || null
      } catch {
        return null
      }
    }, 60000)
    const origin = new URL(url).origin
    const target = await cdp.waitForTarget(port, (t) => t.type === 'page' && t.url.startsWith(origin), { timeoutMs: 60000 })
    const client = await cdp.connect(target.webSocketDebuggerUrl)
    const ready = await cdp.pollUntil(client, run.uiReadyExpression, { timeoutMs: 180000 })
    const result = { url, urlSeenMs, specListVisibleMs: ready.t }

    if (run.mode === 'run') {
      result.runStartT = await client.evaluate(run.uiRunAllExpression)
      const done = await cdp.pollUntil(client, run.uiDoneExpression, { timeoutMs: 60 * 60 * 1000, intervalMs: 100 })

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

    // browserPath: the binary a Playwright run is meant to launch (a headless
    // shell, say), so the sampler records that process instead of Chrome for Testing.
    const common = { id: run.id, dir: runDir, cwd: run.project, chromePath: run.browserPath ?? CHROME, backendPids: backends?.pids ?? [] }
    const pwBrowserEnv = run.pwBrowser ? { BENCH_PW_BROWSER: run.pwBrowser } : {}

    switch (run.scenario) {
      case 'cy-run':
      case 'ct-run':
        return await runMeasured({
          ...common,
          cmd: process.execPath,
          args: [cypressBin(run.project), ...cypressRunArgs(run)],
          env: cleanEnv({ CI: 'true', BENCH_EVENTS_FILE: eventsFile, ...run.env, ...recordEnv(run) }),
        })

      case 'cy-open':
        dismissCypressWelcome()

        return await runMeasured({
          ...common,
          cmd: process.execPath,
          args: [cypressBin(run.project), 'open', '--e2e', '--browser', CHROME, ...(run.config ? ['--config', run.config] : [])],
          env: cleanEnv({ DISPLAY: RUN_DISPLAY, BENCH_EVENTS_FILE: eventsFile, ...run.env }),
          display: RUN_DISPLAY,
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
          env: cleanEnv({ CI: 'true', BENCH_EVENTS_FILE: eventsFile, BENCH_CHROME: run.browserPath ?? CHROME, FH_APP_PORT: String(APP_PORT), PLAYWRIGHT_BROWSERS_PATH: PW_BROWSERS_PATH, ...pwBrowserEnv, ...run.env }),
        })

      case 'pw-ui':
        return await runMeasured({
          ...common,
          cmd: process.execPath,
          args: [playwrightCli(run.project), 'test', '--ui-port=0', '--ui-host=127.0.0.1', ...(run.pwArgs || [])],
          env: cleanEnv({ DISPLAY: RUN_DISPLAY, BENCH_EVENTS_FILE: eventsFile, BENCH_CHROME: run.browserPath ?? CHROME, FH_APP_PORT: String(APP_PORT), PLAYWRIGHT_BROWSERS_PATH: PW_BROWSERS_PATH, ...pwBrowserEnv, ...run.env }),
          display: RUN_DISPLAY,
          controller: playwrightUiController(run),
        })

      default:
        throw new Error(`unknown scenario ${run.scenario}`)
    }
  } finally {
    await backends?.stop()
  }
}
