#!/usr/bin/env node
// Dev-only diagnostic, not part of the published benchmark: dissects the time
// between spec files in `cypress run` with Chrome.
//
//   node harness/diag-spec-gap.mjs --label plain
//   node harness/diag-spec-gap.mjs --label debug --debug
//   node harness/diag-spec-gap.mjs --label trace --trace [--trace-at 8,16,24]
//   node harness/diag-spec-gap.mjs --label profile --profile [--profile-at 4,8,12]
//
// Runs Cypress 16.5.0 on the benchmark's e2e project exactly as the run-chrome
// batch does, and alongside it:
//   - with --debug, turns on Cypress's own DEBUG logging for the run-mode spec
//     loop, the Chrome launcher and every CDP command it sends and receives, so
//     each step between two specs can be timed from its log line;
//   - in every mode, watches Chrome's targets from a second CDP connection
//     (target discovery only) and, 2.5 s after each runner tab navigates, reads
//     that tab's Navigation and Resource Timing entries, and those of its
//     iframes, once.
//
// Output goes to /home/user/bench-work/runs/dev-gap/<label>-<time>/.
import fs from 'node:fs'
import zlib from 'node:zlib'
import { APP_PORT, CHROME, RUNS, WORK } from './config.mjs'
import { startBackends } from './lib/app.mjs'
import { cleanEnv, runMeasured } from './lib/measure.mjs'
import { killStrays, sleep, waitForIdle } from './lib/sys.mjs'

const argv = process.argv.slice(2)
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`)

  return i === -1 ? def : argv[i + 1]
}
const flag = (name) => argv.includes(`--${name}`)

const label = opt('label', flag('debug') ? 'debug' : 'plain')
const project = `${WORK}/projects/e2e/cy-16.5.0`
const runDir = `${RUNS}/dev-gap/${label}-${new Date().toISOString().replace(/[:.]/g, '-')}`
const CAPTURE_DELAY_MS = Number(opt('capture-delay', '2500'))
// --profile: a V8 CPU profile of the runner tab of each listed boundary,
// started as the tab navigates to the runner, saved as profile-<n>.json.gz
// with an hrtime/epoch pair (both CLOCK_MONOTONIC-based on Linux) so samples
// can be put on the epoch clock.
const PROFILE_AT = flag('profile') ? new Set(opt('profile-at', '4,8,12,16,20,24').split(',').map(Number)) : null
const PROFILE_MS = 2200
const PROFILE_INTERVAL_US = Number(opt('profile-interval', '100'))
const TRACE_AT = flag('trace') ? new Set(opt('trace-at', '8,16,24').split(',').map(Number)) : null
const TRACE_MS = 1600
// Light categories only: stack-trace capture (disabled-by-default-devtools.timeline)
// makes V8 re-parse scripts to collect source positions, inflating script times.
const TRACE_CATEGORIES = (opt('trace-categories') ?? 'toplevel,devtools.timeline,v8.execute,loading').split(',')

const DEBUG_NAMESPACES = [
  // Enabling cypress:electron makes the CLI pass the binary's stderr through
  // unfiltered; otherwise its filter keeps only indented (coloured) debug lines
  // and drops the timestamped ones.
  'cypress:electron',
  'cypress:server:run',
  'cypress:server:browsers:*',
  'cypress:server:project',
  'cypress:server:open_project',
  'cypress:server:socket-base',
  'cypress:server:preprocessor',
  'cypress:server:plugins',
  'cypress:server:plugins:*',
  'cypress-verbose:server:browsers:cdp-connection:*',
].join(',')

// A CDP client with events and flat sessions, separate from lib/cdp.mjs so the
// measured harness is untouched.
async function connectCdp (wsUrl) {
  const ws = new WebSocket(wsUrl)
  const pending = new Map()
  const listeners = new Map()
  let nextId = 1

  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', () => reject(new Error('CDP connect failed')), { once: true })
  })
  ws.addEventListener('message', (e) => {
    const t = Date.now()
    const msg = JSON.parse(e.data)

    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)

      pending.delete(msg.id)
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
    } else if (msg.method) {
      for (const fn of listeners.get(msg.method) || []) fn(msg.params, t, msg.sessionId)
    }
  })
  ws.addEventListener('close', () => {
    for (const [, { reject }] of pending) reject(new Error('CDP socket closed'))
    pending.clear()
  })

  return {
    send: (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = nextId++

      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    }),
    on: (method, fn) => listeners.set(method, [...(listeners.get(method) || []), fn]),
    close: () => {
      try {
        ws.close()
      } catch {}
    },
  }
}

// Read once per runner tab. Everything is relative to each document's own
// performance.timeOrigin, which is reported so it can be put on the same
// epoch-ms clock as the harness and Cypress's DEBUG timestamps.
const PERF_EXPRESSION = `(() => {
  const res = (p) => p.getEntriesByType('resource').map((e) => ({
    name: e.name.replace(location.origin, ''), type: e.initiatorType,
    start: e.startTime, reqStart: e.requestStart, resStart: e.responseStart, end: e.responseEnd,
    transfer: e.transferSize, encoded: e.encodedBodySize, decoded: e.decodedBodySize,
  }))
  const nav = (p) => { const n = p.getEntriesByType('navigation')[0]; return n ? n.toJSON() : null }
  const frames = [...document.querySelectorAll('iframe')].map((f) => {
    try {
      const p = f.contentWindow.performance
      return { cls: f.className, id: f.id, src: f.getAttribute('src'), timeOrigin: p.timeOrigin, nav: nav(p), res: res(p) }
    } catch (e) {
      return { cls: f.className, id: f.id, src: f.getAttribute('src'), error: String(e) }
    }
  })
  return { url: location.href, now: Date.now(), timeOrigin: performance.timeOrigin, nav: nav(performance), res: res(performance),
    paint: performance.getEntriesByType('paint').map((e) => ({ name: e.name, start: e.startTime })), frames }
})()`

function observeTargets ({ sampler, exited }) {
  return (async () => {
    const obs = { targets: [], perf: [], errors: [], traces: [] }
    let chrome = null

    while (!chrome) {
      chrome = sampler.chromeMains.find((c) => c.debugPort)
      if (!chrome && await Promise.race([exited.then(() => true), sleep(25).then(() => false)])) return obs
    }

    let version = null

    for (let i = 0; i < 400 && !version; i++) {
      try {
        version = await (await fetch(`http://127.0.0.1:${chrome.debugPort}/json/version`)).json()
      } catch {
        await sleep(25)
      }
    }

    const cdp = await connectCdp(version.webSocketDebuggerUrl)
    const scheduled = new Set()
    const capture = async (targetId) => {
      try {
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
        const r = await cdp.send('Runtime.evaluate', { expression: PERF_EXPRESSION, returnByValue: true }, sessionId)

        obs.perf.push({ targetId, ...(r.result?.value ?? { error: r.exceptionDetails?.text }) })
        await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {})
      } catch (err) {
        obs.errors.push({ targetId, t: Date.now(), error: String(err) })
      }
    }
    // --trace: record a Chrome performance trace for TRACE_MS from the moment
    // Cypress creates the blank tab of each listed boundary (1 = the tab for
    // the second spec), saved as trace-<n>.json.gz.
    let blankTabs = 0
    let onTraceComplete = null
    const traceOne = async (n) => {
      try {
        await cdp.send('Tracing.start', { transferMode: 'ReturnAsStream', traceConfig: { recordMode: 'recordUntilFull', includedCategories: TRACE_CATEGORIES } })
        obs.traces.push({ n, startedT: Date.now() })
        await sleep(TRACE_MS)
        const complete = new Promise((resolve) => {
          onTraceComplete = resolve
        })

        await cdp.send('Tracing.end')
        const { stream } = await complete
        const chunks = []

        for (;;) {
          const r = await cdp.send('IO.read', { handle: stream, size: 4 * 1024 * 1024 })

          chunks.push(r.base64Encoded ? Buffer.from(r.data, 'base64') : Buffer.from(r.data))
          if (r.eof) break
        }
        await cdp.send('IO.close', { handle: stream })
        fs.writeFileSync(`${runDir}/trace-${n}.json.gz`, zlib.gzipSync(Buffer.concat(chunks)))
      } catch (err) {
        obs.errors.push({ trace: n, t: Date.now(), error: String(err) })
      }
    }

    cdp.on('Tracing.tracingComplete', (p) => onTraceComplete?.(p))

    const profiled = new Set()
    const profileOne = async (targetId, n) => {
      try {
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })

        await cdp.send('Profiler.enable', {}, sessionId)
        await cdp.send('Profiler.setSamplingInterval', { interval: PROFILE_INTERVAL_US }, sessionId)
        const clock = { hrtimeNs: String(process.hrtime.bigint()), epochMs: Date.now() }

        await cdp.send('Profiler.start', {}, sessionId)
        await sleep(PROFILE_MS)
        const { profile } = await cdp.send('Profiler.stop', {}, sessionId)

        fs.writeFileSync(`${runDir}/profile-${n}.json.gz`, zlib.gzipSync(JSON.stringify({ n, targetId, clock, intervalUs: PROFILE_INTERVAL_US, profile })))
        await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {})
      } catch (err) {
        obs.errors.push({ profile: n, t: Date.now(), error: String(err) })
      }
    }

    const record = (kind) => (p, t) => {
      const info = p.targetInfo ?? { targetId: p.targetId }

      obs.targets.push({ kind, t, targetId: info.targetId, type: info.type, url: info.url })

      if (kind === 'created' && info.type === 'page' && info.url === 'about:blank' && obs.targets.some((x) => x.url?.includes('/__/'))) {
        blankTabs++
        if (TRACE_AT?.has(blankTabs)) traceOne(blankTabs)
      }

      if (PROFILE_AT?.has(blankTabs) && info.type === 'page' && info.url?.includes('/__/') && !profiled.has(info.targetId)) {
        profiled.add(info.targetId)
        profileOne(info.targetId, blankTabs)
      }

      if (info.type === 'page' && info.url?.includes('/__/') && !scheduled.has(info.targetId)) {
        scheduled.add(info.targetId)
        setTimeout(() => capture(info.targetId), CAPTURE_DELAY_MS)
      }
    }

    cdp.on('Target.targetCreated', record('created'))
    cdp.on('Target.targetInfoChanged', record('changed'))
    cdp.on('Target.targetDestroyed', record('destroyed'))
    await cdp.send('Target.setDiscoverTargets', { discover: true })

    obs.exit = await exited
    cdp.close()

    return obs
  })()
}

async function main () {
  killStrays({ log: console.log })
  await sleep(2000)
  const idle = await waitForIdle({ log: console.log })

  console.log(`${label}: idle ${(idle * 100).toFixed(1)}% → ${runDir}`)
  fs.mkdirSync(runDir, { recursive: true })
  const eventsFile = `${runDir}/events.jsonl`

  fs.writeFileSync(eventsFile, '')
  for (const p of ['cypress/downloads', 'cypress/screenshots', 'cypress/videos']) fs.rmSync(`${project}/${p}`, { recursive: true, force: true })

  const backends = await startBackends({ basePort: APP_PORT, count: 1, logDir: runDir })

  try {
    // With CI set, the cypress CLI forces DEBUG_COLORS on unless NO_COLOR is
    // set, and coloured debug output carries per-namespace +Nms deltas instead
    // of the absolute ISO timestamps this analysis needs.
    const debugEnv = flag('debug') ? { DEBUG: DEBUG_NAMESPACES, DEBUG_DEPTH: '2', NO_COLOR: '1' } : {}
    const spec = opt('spec')
    const m = await runMeasured({
      id: `dev-gap-${label}`,
      dir: runDir,
      cwd: project,
      chromePath: CHROME,
      backendPids: backends.pids,
      cmd: process.execPath,
      args: [`${project}/node_modules/cypress/bin/cypress`, 'run', '--browser', CHROME, ...(spec ? ['--spec', spec] : [])],
      env: cleanEnv({ CI: 'true', BENCH_EVENTS_FILE: eventsFile, ...debugEnv }),
      controller: observeTargets,
    })

    const { controllerResult, cpuTimeline, ...rest } = m

    fs.writeFileSync(`${runDir}/measurement.json`, JSON.stringify({ label, idle, debug: flag('debug'), captureDelayMs: CAPTURE_DELAY_MS, ...rest }, null, 2))
    fs.writeFileSync(`${runDir}/observer.json`, JSON.stringify(controllerResult))
    console.log(`${label}: exit ${m.exit?.code} wall ${(m.wallMs / 1000).toFixed(1)} s, ${controllerResult?.perf?.length ?? 0} tab captures, ${controllerResult?.errors?.length ?? 0} capture errors`)
    console.log(runDir)
  } finally {
    await backends.stop()
    killStrays({ log: () => {} })
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
