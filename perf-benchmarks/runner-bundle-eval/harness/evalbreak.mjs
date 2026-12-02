// Main-thread breakdown of the runner bundle's EvaluateScript in each trace of a run dir.
import fs from 'node:fs'
import zlib from 'node:zlib'
const D = process.argv[2]
for (const f of fs.readdirSync(D).filter((x) => /^trace-\d+\.json\.gz$/.test(x)).sort()) {
  const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(`${D}/${f}`)))
  const ev = raw.traceEvents ?? raw
  const E = ev.find((e) => e.name === 'EvaluateScript' && /cypress_runner/.test(e.args?.data?.url ?? ''))
  if (!E) continue
  const inside = ev.filter((e) => e.tid === E.tid && e.pid === E.pid && e.ts >= E.ts && e.ts <= E.ts + E.dur && e !== E && e.ph === 'X')
  const agg = {}
  for (const e of inside) { agg[e.name] ??= { n: 0, ms: 0 }; agg[e.name].n++; agg[e.name].ms += e.dur / 1000 }
  const csp = agg['V8.CollectSourcePositions'] ?? { n: 0, ms: 0 }
  console.log(`${f} wall ${(E.dur / 1000).toFixed(1)} cpu ${(E.tdur / 1000).toFixed(1)} | CollectSourcePositions n=${csp.n} ${csp.ms.toFixed(1)} | CompileCode ${(agg['V8.CompileCode']?.ms ?? 0).toFixed(1)} | GC ${(agg.MinorGC?.ms ?? 0).toFixed(1)}`)
}
