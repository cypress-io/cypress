#!/usr/bin/env node
// Runner-bundle evaluation study: one `cypress run` of the benchmark e2e
// project (31 specs, Chrome for Testing 157) with an observer on a second CDP
// connection. Adapted from perf-benchmarks/harness/diag-spec-gap.mjs.
//
//   node gap.mjs --label base --binary /path/to/Cypress-dir [--runner file.js]
//                [--trace odd|all|none] [--profile] [--rcs] [--inject-cache]
//
// Every run records:
//   - plugin events (events.jsonl) for stats.endedAt/startedAt, before/after:spec
//   - `cypress:server:project socket:connected` with ISO timestamps (stderr.log)
//   - per runner tab, Resource Timing of cypress_runner.js (responseEnd)
// Optional:
//   --trace odd   light Chrome trace of odd boundaries (EvaluateScript per tab)
//   --profile     V8 CPU profile of every runner tab, from URL commit +1.6 s
//   --rcs         adds disabled-by-default-v8.runtime_stats to the trace
//   --inject-cache  harness-side prototype of the code-cache lever: produce a
//                 compilation cache for cypress_runner.js on the first runner
//                 tab and add it to each later runner tab as soon as its URL
//                 commits, before the bundle is requested.
import fs from 'node:fs'
import zlib from 'node:zlib'
import { APP_PORT, CHROME, WORK } from '../../harness/config.mjs'
import { startBackends } from '../../harness/lib/app.mjs'
import { cleanEnv, runMeasured } from '../../harness/lib/measure.mjs'
import { killStrays, sleep, waitForIdle } from '../../harness/lib/sys.mjs'

const argv = process.argv.slice(2)
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`)

  return i === -1 ? def : argv[i + 1]
}
const flag = (name) => argv.includes(`--${name}`)

const label = opt('label', 'run')
const binary = opt('binary', '/root/.cache/Cypress/16.5.0/Cypress')
const project = opt('project', `${WORK}/projects/e2e/cy-16.5.0`)
const outRoot = opt('out', '/home/user/bench-work/runs/rb')
const runDir = `${outRoot}/${label}-${new Date().toISOString().replace(/[:.]/g, '-')}`
const TRACE = opt('trace', 'none')
const PROFILE = flag('profile')
const INJECT = flag('inject-cache')
// --attach Profiler.enable,Runtime.enable : attach to each runner tab at URL
// commit and send these parameterless commands (a control for --profile).
const ATTACH = opt('attach') === undefined ? null : opt('attach').split(',').filter((d) => d && d !== 'none')
const TRACE_MS = 1600
const TRACE_CATEGORIES = opt('trace-categories') ? opt('trace-categories').split(',') : ['toplevel', 'devtools.timeline', 'v8.execute', 'loading', ...(flag('rcs') ? ['disabled-by-default-v8.runtime_stats'] : [])]
const SPEC = opt('spec')
const BROWSER = 'electron'
const CDP_PORT = Number(opt('cdp-port', '9333'))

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

const PERF_EXPRESSION = `(() => {
  const r = performance.getEntriesByType('resource').find((e) => e.name.endsWith('/cypress_runner.js'))
  const css = performance.getEntriesByType('resource').find((e) => e.name.endsWith('/cypress_runner.css'))
  return { url: location.href, timeOrigin: performance.timeOrigin,
    runner: r ? { start: r.startTime, resStart: r.responseStart, end: r.responseEnd, transfer: r.transferSize, encoded: r.encodedBodySize, decoded: r.decodedBodySize } : null,
    css: css ? { end: css.responseEnd } : null, stackHits: window.__stackHits ? window.__stackHits.slice(0, 60) : undefined,
    nav: (() => { const n = performance.getEntriesByType('navigation')[0]; return n ? { start: n.startTime, dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd } : null })() }
})()`

function observeTargets ({ sampler, exited }) {
  return (async () => {
    const obs = { targets: [], perf: [], errors: [], traces: [], profiles: [], inject: [] }
    // Electron: Cypress's own Electron process, debugging port opened through
    // ELECTRON_EXTRA_LAUNCH_ARGS.
    const chrome = { debugPort: CDP_PORT }

    let version = null

    for (let i = 0; i < 4000 && !version; i++) {
      try {
        version = await (await fetch(`http://127.0.0.1:${chrome.debugPort}/json/version`)).json()
      } catch {
        await sleep(25)
      }
    }

    obs.browserVersion = version?.Browser
    const cdp = await connectCdp(version.webSocketDebuggerUrl)
    const seenRunner = new Set()
    let runnerTabs = 0
    let cacheData = null
    let runnerUrl = null
    let onTraceComplete = null
    const sessions = new Map()

    const attach = async (targetId) => {
      if (sessions.has(targetId)) return sessions.get(targetId)
      const p = cdp.send('Target.attachToTarget', { targetId, flatten: true }).then((r) => r.sessionId)

      sessions.set(targetId, p)

      return p
    }

    const captureTiming = async (targetId, n) => {
      try {
        const sessionId = await attach(targetId)
        const r = await cdp.send('Runtime.evaluate', { expression: PERF_EXPRESSION, returnByValue: true }, sessionId)

        obs.perf.push({ targetId, n, ...(r.result?.value ?? { error: r.exceptionDetails?.text }) })
      } catch (err) {
        obs.errors.push({ targetId, n, t: Date.now(), what: 'perf', error: String(err) })
      }
    }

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

    const profileOne = async (targetId, n) => {
      try {
        const sessionId = await attach(targetId)

        await cdp.send('Profiler.enable', {}, sessionId)
        await cdp.send('Profiler.setSamplingInterval', { interval: 100 }, sessionId)
        await cdp.send('Profiler.start', {}, sessionId)
        const startedT = Date.now()

        await sleep(TRACE_MS)
        const { profile } = await cdp.send('Profiler.stop', {}, sessionId)

        fs.writeFileSync(`${runDir}/profile-${n}.cpuprofile.gz`, zlib.gzipSync(JSON.stringify(profile)))
        obs.profiles.push({ n, startedT, samples: profile.samples.length })
      } catch (err) {
        obs.errors.push({ profile: n, t: Date.now(), error: String(err) })
      }
    }

    cdp.on('Tracing.tracingComplete', (p) => onTraceComplete?.(p))
    cdp.on('Page.compilationCacheProduced', (p, t) => {
      if (!cacheData) {
        cacheData = p.data
        obs.inject.push({ produced: t, url: p.url, bytes: Buffer.from(p.data, 'base64').length })
      }
    })

    // A runner tab's URL commits: start whatever per-tab work this run does.
    const onRunnerCommit = async (targetId, t) => {
      const n = runnerTabs++

      obs.targets.push({ kind: 'runner', n, t, targetId })
      if (TRACE === 'all' || (TRACE === 'odd' && n % 2 === 1)) traceOne(n)
      if (PROFILE && n > 0) profileOne(targetId, n)
      if (ATTACH && n > 0) {
        attach(targetId).then(async (sessionId) => {
          for (const d of ATTACH) await cdp.send(d, {}, sessionId)
          obs.inject.push({ n, attached: Date.now(), sinceCommit: Date.now() - t })
        }).catch((err) => obs.errors.push({ attach: n, error: String(err) }))
      }

      if (INJECT) {
        try {
          const sessionId = await attach(targetId)

          if (n === 0) {
            // Produce once, from the first runner tab, after its bundle ran.
            await cdp.send('Page.enable', {}, sessionId)
            await cdp.send('Page.produceCompilationCache', { scripts: [{ url: runnerUrl, eager: true }] }, sessionId)
            obs.inject.push({ n, requested: Date.now() })
          } else if (cacheData) {
            await cdp.send('Page.enable', {}, sessionId)
            await cdp.send('Page.addCompilationCache', { url: runnerUrl, data: cacheData }, sessionId)
            obs.inject.push({ n, added: Date.now(), sinceCommit: Date.now() - t })
          }
        } catch (err) {
          obs.errors.push({ inject: n, error: String(err) })
        }
      }

      setTimeout(() => captureTiming(targetId, n), 2500)
    }

    const record = (kind) => (p, t) => {
      const info = p.targetInfo ?? { targetId: p.targetId }

      obs.targets.push({ kind, t, targetId: info.targetId, type: info.type, url: info.url })
      if (kind === 'destroyed') sessions.delete(info.targetId)

      if (info.type === 'page' && /\/__\/(#|$)/.test(info.url ?? '') && !seenRunner.has(info.targetId)) {
        seenRunner.add(info.targetId)
        runnerUrl = runnerUrl ?? `${new URL(info.url).origin}/__cypress/runner/cypress_runner.js`
        onRunnerCommit(info.targetId, t)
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
  await sleep(1500)
  const idle = flag('no-idle') ? null : await waitForIdle({ log: console.log })

  fs.mkdirSync(runDir, { recursive: true })
  console.log(`${label}: idle ${(idle * 100).toFixed(1)}% → ${runDir}`)
  const eventsFile = `${runDir}/events.jsonl`

  fs.writeFileSync(eventsFile, '')
  for (const p of ['cypress/downloads', 'cypress/screenshots', 'cypress/videos']) fs.rmSync(`${project}/${p}`, { recursive: true, force: true })

  const backends = await startBackends({ basePort: APP_PORT, count: 1, logDir: runDir })

  try {
    const m = await runMeasured({
      id: `rb-${label}`,
      dir: runDir,
      cwd: project,
      chromePath: CHROME,
      backendPids: backends.pids,
      cmd: process.execPath,
      args: [`${project}/node_modules/cypress/bin/cypress`, 'run', '--browser', BROWSER, ...(SPEC ? ['--spec', SPEC] : [])],
      env: cleanEnv({
        CI: 'true',
        BENCH_EVENTS_FILE: eventsFile,
        CYPRESS_RUN_BINARY: `${binary}/Cypress`,
        DEBUG: 'cypress:electron,cypress:server:project',
        NO_COLOR: '1',
        ELECTRON_EXTRA_LAUNCH_ARGS: `--remote-debugging-port=${CDP_PORT}`,
      }),
      controller: observeTargets,
    })

    const { controllerResult, cpuTimeline, ...rest } = m

    fs.writeFileSync(`${runDir}/measurement.json`, JSON.stringify({ label, binary, idle, trace: TRACE, profile: PROFILE, inject: INJECT, ...rest }, null, 2))
    fs.writeFileSync(`${runDir}/observer.json`, JSON.stringify(controllerResult))
    console.log(`${label}: exit ${m.exit?.code} wall ${(m.wallMs / 1000).toFixed(1)} s, ${controllerResult?.perf?.length ?? 0} tabs, errors ${JSON.stringify(controllerResult?.errors ?? []).slice(0, 300)} ${m.controllerError ?? ''}`)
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
