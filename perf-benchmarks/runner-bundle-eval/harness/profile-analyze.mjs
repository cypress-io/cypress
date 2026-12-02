#!/usr/bin/env node
// Attributes V8 CPU-profile samples from runner tabs to webpack modules.
//   node profile-analyze.mjs --bundle cypress_runner.js --names names.json <runDir...> [--json out]
// names.json (optional) maps module id → { name, pkg } from a webpack stats build.
//
// Phases per profile:
//   evaluate   samples whose stack contains the bundle's top-level script frame
//   afterEval  samples from the end of evaluate to the end of the profile that
//              touch the bundle (initialize → app:connect → driver creation …)
import fs from 'node:fs'
import zlib from 'node:zlib'

const argv = process.argv.slice(2)
const opt = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d)
const bundlePath = opt('bundle')
const names = opt('names') ? JSON.parse(fs.readFileSync(opt('names'), 'utf8')) : {}
const dirs = argv.filter((a, i) => !a.startsWith('--') && !['--bundle', '--names', '--json', '--window'].includes(argv[i - 1]))
const BUNDLE_RE = /\/cypress_runner\.js$/

// Line → module id from the "/* <id> */" markers the unminified bundle puts
// before each module in the modules array.
const lines = fs.readFileSync(bundlePath, 'utf8').split('\n')
const starts = []

lines.forEach((l, i) => {
  const m = l.match(/^\/\* (\d+) \*\/$/)

  if (m) starts.push([i, Number(m[1])])
})
const bootstrapEnd = starts[0][0]
// webpack's runtime and startup code after the modules array ("/******/ \t]);").
const modulesEnd = lines.findIndex((l, i) => i > starts.at(-1)[0] && /^\/\*{6}\/ \t\]\);/.test(l))
const moduleSize = new Map()

for (let k = 0; k < starts.length; k++) {
  const end = k + 1 < starts.length ? starts[k + 1][0] : lines.length
  let bytes = 0

  for (let i = starts[k][0]; i < end; i++) bytes += lines[i].length + 1
  moduleSize.set(starts[k][1], bytes)
}

const moduleOfLine = (line) => {
  if (line < bootstrapEnd || (modulesEnd > 0 && line >= modulesEnd)) return 'bootstrap'
  let lo = 0
  let hi = starts.length - 1

  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1

    if (starts[mid][0] <= line) lo = mid
    else hi = mid - 1
  }
  // Trailing webpack runtime after the modules array is also "bootstrap".
  return starts[lo][1]
}

const label = (id) => (id === 'bootstrap' ? 'webpack bootstrap/runtime' : names[id]?.name ?? `module ${id}`)
const pkgOf = (id) => (id === 'bootstrap' ? '(webpack runtime)' : names[id]?.pkg ?? '(unknown)')

const agg = { evaluate: { self: new Map(), total: new Map(), pkgSelf: new Map(), pkgTotal: new Map(), special: new Map(), ms: [] }, afterEval: { self: new Map(), total: new Map(), pkgSelf: new Map(), pkgTotal: new Map(), special: new Map(), ms: [] } }
const add = (m, k, v) => m.set(k, (m.get(k) ?? 0) + v)
let profiles = 0

for (const dir of dirs) {
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.cpuprofile.gz'))) {
    const p = JSON.parse(zlib.gunzipSync(fs.readFileSync(`${dir}/${f}`)))
    const byId = new Map(p.nodes.map((n) => [n.id, n]))
    const parent = new Map()

    for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id)
    // Top-level script frame of the bundle: functionName '' at line 0.
    const topIds = new Set(p.nodes.filter((n) => BUNDLE_RE.test(n.callFrame.url) && n.callFrame.functionName === '' && n.callFrame.lineNumber === 0).map((n) => n.id))
    const stackOf = new Map()
    const getStack = (id) => {
      if (stackOf.has(id)) return stackOf.get(id)
      const s = []

      for (let x = id; x != null; x = parent.get(x)) s.push(byId.get(x))
      stackOf.set(id, s)

      return s
    }

    let t = p.startTime
    const samples = p.samples.map((id, i) => {
      t += p.timeDeltas[i]

      return { id, t }
    })
    // Sample i lasts until sample i+1.
    const dur = samples.map((s, i) => (i + 1 < samples.length ? samples[i + 1].t - s.t : 0) / 1000)
    const underTop = samples.map((s) => getStack(s.id).some((n) => topIds.has(n.id)))
    const isVm = (s) => /^\((program|garbage collector)\)$/.test(byId.get(s.id).callFrame.functionName)
    let firstEval = underTop.indexOf(true)
    const lastEval = underTop.lastIndexOf(true)

    // Stackless VM samples (compile, GC) right before the first and between
    // the first and last top-level samples belong to the evaluation too.
    while (firstEval > 0 && isVm(samples[firstEval - 1])) firstEval--
    const inEval = samples.map((s, i) => i >= firstEval && i <= lastEval)

    if (firstEval < 0) continue
    profiles++
    const phaseMs = { evaluate: 0, afterEval: 0 }

    samples.forEach((s, i) => {
      if (i < firstEval) return
      const phase = inEval[i] ? 'evaluate' : (i > lastEval ? 'afterEval' : null)

      if (!phase) return
      const stack = getStack(s.id)
      const leaf = stack[0]
      const a = agg[phase]
      const touchesBundle = stack.some((n) => BUNDLE_RE.test(n.callFrame.url))

      if (phase === 'afterEval' && !touchesBundle && !/^\((garbage collector|program)\)$/.test(leaf.callFrame.functionName)) {
        add(a.special, '(other scripts / idle)', dur[i])

        return
      }

      phaseMs[phase] += dur[i]

      if (BUNDLE_RE.test(leaf.callFrame.url)) {
        const mod = moduleOfLine(leaf.callFrame.lineNumber)

        add(a.self, mod, dur[i])
        add(a.pkgSelf, pkgOf(mod), dur[i])
      } else {
        // Native/builtin leaf: charge to the nearest bundle frame's module, and
        // record the leaf kind separately.
        const fn = leaf.callFrame.functionName || '(anonymous)'
        const kind = /^\(.*\)$/.test(fn) ? fn : (leaf.callFrame.url ? `other script: ${leaf.callFrame.url.replace(/^.*\//, '')}` : `native: ${fn}`)

        add(a.special, kind, dur[i])
        const nb = stack.find((n) => BUNDLE_RE.test(n.callFrame.url))

        if (nb) {
          const mod = moduleOfLine(nb.callFrame.lineNumber)

          add(a.self, mod, dur[i])
          add(a.pkgSelf, pkgOf(mod), dur[i])
        }
      }

      const mods = new Set(stack.filter((n) => BUNDLE_RE.test(n.callFrame.url)).map((n) => moduleOfLine(n.callFrame.lineNumber)))

      for (const m of mods) add(a.total, m, dur[i])
      for (const pk of new Set([...mods].map(pkgOf))) add(a.pkgTotal, pk, dur[i])
    })
    agg.evaluate.ms.push(phaseMs.evaluate)
    agg.afterEval.ms.push(phaseMs.afterEval)
  }
}

const med = (a) => {
  const s = [...a].sort((x, y) => x - y)

  return s.length ? s[s.length >> 1] : null
}
const out = { profiles, phases: {} }

for (const [phase, a] of Object.entries(agg)) {
  const per = (v) => v / profiles
  const top = (m, n, fmt) => [...m].sort((x, y) => y[1] - x[1]).slice(0, n).map(([k, v]) => fmt(k, per(v)))

  out.phases[phase] = {
    medianMsPerProfile: med(a.ms),
    meanMsPerProfile: a.ms.reduce((x, y) => x + y, 0) / profiles,
    special: top(a.special, 12, (k, v) => ({ kind: k, ms: v })),
    packagesBySelf: top(a.pkgSelf, 25, (k, v) => ({ pkg: k, selfMs: v, totalMs: per(a.pkgTotal.get(k) ?? 0) })),
    modulesBySelf: top(a.self, 40, (k, v) => ({ id: k, name: label(k), pkg: pkgOf(k), bytes: moduleSize.get(k) ?? null, selfMs: v, totalMs: per(a.total.get(k) ?? 0) })),
    modulesByTotal: top(a.total, 40, (k, v) => ({ id: k, name: label(k), pkg: pkgOf(k), totalMs: v, selfMs: per(a.self.get(k) ?? 0) })),
  }
}

if (opt('json')) fs.writeFileSync(opt('json'), JSON.stringify(out, null, 2))

for (const [phase, r] of Object.entries(out.phases)) {
  console.log(`\n### ${phase}: ${profiles} profiles, median ${r.medianMsPerProfile?.toFixed(1)} ms of samples`)
  console.log('special leaves:', r.special.map((s) => `${s.kind} ${s.ms.toFixed(1)}`).join(' | '))
  console.log('-- packages by self ms (total ms)')
  for (const x of r.packagesBySelf.slice(0, 20)) console.log(`${x.selfMs.toFixed(1).padStart(7)} (${x.totalMs.toFixed(1).padStart(6)})  ${x.pkg}`)
  console.log('-- modules by self ms (total ms)')
  for (const x of r.modulesBySelf.slice(0, 25)) console.log(`${x.selfMs.toFixed(1).padStart(7)} (${x.totalMs.toFixed(1).padStart(6)})  ${String(x.id).padStart(5)} ${x.name}  [${x.pkg}] ${x.bytes ?? ''}B`)
}
