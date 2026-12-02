#!/usr/bin/env node
// Summarises the V8 CPU profiles diag-spec-gap.mjs --profile records: for each
// profiled boundary, where the runner tab's main thread spends a window of the
// boundary, by function (self and inclusive time) and by webpack module of
// cypress_runner.js.
//
//   node harness/diag-spec-gap-profile.mjs <runDir> [--from beforeSpec --to browser.specFrameNavStart] [--top 25]
//
// Window markers are keys of analysis.json perBoundary[].t (run
// diag-spec-gap-analyze.mjs --json <runDir>/analysis.json first). Profile
// timestamps are Chrome TimeTicks (CLOCK_MONOTONIC on Linux); the profile file
// carries a Node hrtime/epoch pair taken just before Profiler.start, which puts
// samples on the epoch clock the markers use.
import fs from 'node:fs'
import os from 'node:os'
import zlib from 'node:zlib'

const argv = process.argv.slice(2)
const dir = argv[0]
const opt = (k, d) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : d)
const FROM = opt('from', 'beforeSpec')
const TO = opt('to', 'browser.specFrameNavStart')
const TOP = Number(opt('top', '25'))
const analysis = JSON.parse(fs.readFileSync(`${dir}/analysis.json`, 'utf8'))

// Line → webpack module id for the unminified runner bundle ("/* <id> */" lines).
const bundle = fs.readFileSync(`${os.homedir()}/.cache/Cypress/16.5.0/Cypress/resources/app/packages/runner/dist/cypress_runner.js`, 'utf8').split('\n')
const moduleStarts = []

bundle.forEach((l, i) => {
  const m = l.match(/^\/\* (\d+) \*\/$/)

  if (m) moduleStarts.push([i, Number(m[1])])
})
const moduleOf = (line) => {
  let lo = 0, hi = moduleStarts.length - 1, ans = null

  while (lo <= hi) {
    const mid = (lo + hi) >> 1

    if (moduleStarts[mid][0] <= line) {
      ans = moduleStarts[mid][1]
      lo = mid + 1
    } else hi = mid - 1
  }

  return ans
}
// A readable hint for a module: the first export or a package banner.
const moduleHint = new Map()
const hintFor = (id) => {
  if (moduleHint.has(id)) return moduleHint.get(id)
  const i = moduleStarts.findIndex(([, m]) => m === id)
  const body = bundle.slice(moduleStarts[i][0], moduleStarts[i + 1]?.[0] ?? bundle.length).join('\n').slice(0, 4000)
  const h = body.match(/\/\*!?\s*([@\w./-]+ v?\d[\w.]*)/)?.[1] ?? body.match(/harmony export \*\/\s+(\w+):/)?.[1] ?? body.match(/(?:function|class)\s+(\w{4,})/)?.[1] ?? ''

  moduleHint.set(id, h)

  return h
}

const short = (u) => (u || '').replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '').replace(/^\/__cypress\/runner\//, '').replace(/^\/__\/assets\//, 'app:')
const out = []

for (const f of fs.readdirSync(dir).filter((x) => /^profile-\d+\.json\.gz$/.test(x)).sort((a, b) => parseInt(a.slice(8)) - parseInt(b.slice(8)))) {
  const { n, clock, intervalUs, profile } = JSON.parse(zlib.gunzipSync(fs.readFileSync(`${dir}/${f}`)))
  const b = analysis.perBoundary[n - 1]

  if (!b || b.t[FROM] == null || b.t[TO] == null) {
    out.push({ file: f, error: `boundary ${n} lacks ${FROM} or ${TO}` })
    continue
  }

  // TimeTicks µs → epoch ms.
  const hrMs = Number(BigInt(clock.hrtimeNs) / 1000n) / 1000
  const toEpoch = (us) => clock.epochMs + (us / 1000 - hrMs)
  const nodes = new Map(profile.nodes.map((x) => [x.id, x]))
  const parent = new Map()

  for (const x of profile.nodes) for (const c of x.children || []) parent.set(c, x.id)

  const key = (x) => {
    const cf = x.callFrame
    const url = short(cf.url)
    const mod = /cypress_runner\.js/.test(cf.url) ? moduleOf(cf.lineNumber) : null

    return { fn: `${cf.functionName || '(anonymous)'} ${url}${url ? `:${cf.lineNumber + 1}` : ''}`, mod, url }
  }
  const self = new Map(), incl = new Map(), byMod = new Map(), byUrl = new Map()
  let t = profile.startTime, inWin = 0
  const from = b.t[FROM], to = b.t[TO]
  const first = { cypressRunnerSampleEpoch: null }

  for (let i = 0; i < profile.samples.length; i++) {
    t += profile.timeDeltas[i]
    const e = toEpoch(t)
    const leaf = nodes.get(profile.samples[i])

    if (first.cypressRunnerSampleEpoch == null && /cypress_runner\.js/.test(leaf.callFrame.url)) first.cypressRunnerSampleEpoch = e
    if (e < from || e > to) continue
    inWin++
    const w = profile.timeDeltas[i + 1] ?? intervalUs
    const lk = key(leaf)

    self.set(lk.fn, (self.get(lk.fn) || 0) + w)
    byUrl.set(lk.url || leaf.callFrame.functionName, (byUrl.get(lk.url || leaf.callFrame.functionName) || 0) + w)
    const seen = new Set(), seenMod = new Set()

    for (let id = leaf.id; id != null; id = parent.get(id)) {
      const k = key(nodes.get(id))

      if (k.fn.startsWith('(root)')) continue
      if (!seen.has(k.fn)) {
        seen.add(k.fn)
        incl.set(k.fn, (incl.get(k.fn) || 0) + w)
      }
      if (k.mod != null && !seenMod.has(k.mod)) {
        seenMod.add(k.mod)
        byMod.set(k.mod, (byMod.get(k.mod) || 0) + w)
      }
    }
  }

  const ms = (us) => Number((us / 1000).toFixed(1))
  const top = (m, k) => [...m].sort((a, b) => b[1] - a[1]).slice(0, k)

  out.push({
    file: f,
    boundary: `${b.from} → ${b.to}`,
    window: `${FROM} → ${TO}`,
    windowMs: Number((to - from).toFixed(1)),
    sampledMs: ms([...self.values()].reduce((a, c) => a + c, 0)),
    samplesInWindow: inWin,
    clockCheck: {
      firstCypressRunnerSampleAfterRunnerJsEndMs: first.cypressRunnerSampleEpoch != null && b.t['browser.runnerJsEnd'] != null ? Number((first.cypressRunnerSampleEpoch - b.t['browser.runnerJsEnd']).toFixed(1)) : null,
    },
    byUrlSelf: top(byUrl, 12).map(([k, v]) => [k, ms(v)]),
    topSelf: top(self, TOP).map(([k, v]) => [k, ms(v)]),
    topInclusive: top(incl, TOP).map(([k, v]) => [k, ms(v)]),
    topRunnerModulesInclusive: top(byMod, 15).map(([k, v]) => [k, hintFor(k), ms(v)]),
  })
}

console.log(JSON.stringify(out, null, 1))
