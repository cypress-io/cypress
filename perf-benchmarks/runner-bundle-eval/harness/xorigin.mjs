// EvaluateScript of cypress_cross_origin_runner.js (cy.origin spec bridges) in
// every trace of the given run dirs, with the V8.CollectSourcePositions time
// nested inside each, on whichever renderer thread evaluated it.
//   node xorigin.mjs <runDir...>
import fs from 'node:fs'
import zlib from 'node:zlib'

for (const D of process.argv.slice(2)) {
  for (const f of fs.readdirSync(D).filter((x) => /^trace-\d+\.json\.gz$/.test(x))) {
    const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(`${D}/${f}`)))
    const ev = raw.traceEvents ?? raw

    for (const E of ev.filter((e) => e.name === 'EvaluateScript' && /cypress_cross_origin_runner\.js/.test(e.args?.data?.url ?? ''))) {
      const csp = ev.filter((e) => e.name === 'V8.CollectSourcePositions' && e.pid === E.pid && e.tid === E.tid && e.ts >= E.ts && e.ts <= E.ts + E.dur)

      console.log(`${D.split('/').pop().replace(/-2026.*/, '')} ${f} pid ${E.pid} EvaluateScript ${(E.dur / 1000).toFixed(1)} ms, CollectSourcePositions n=${csp.length} ${(csp.reduce((a, e) => a + e.dur, 0) / 1000).toFixed(1)} ms`)
    }
  }
}
