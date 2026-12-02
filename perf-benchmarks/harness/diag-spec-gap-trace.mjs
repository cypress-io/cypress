#!/usr/bin/env node
// Summarises the Chrome performance traces diag-spec-gap.mjs --trace records
// around a spec boundary: where the new runner tab's main thread spends its
// time while it loads, and how long V8 takes to compile and evaluate each
// script, cypress_runner.js above all.
//
//   node harness/diag-spec-gap-trace.mjs <runDir>
import fs from 'node:fs'
import zlib from 'node:zlib'

const dir = process.argv[2]
const files = fs.readdirSync(dir).filter((f) => /^trace-\d+\.json\.gz$/.test(f)).sort()
const out = []

for (const f of files) {
  const trace = JSON.parse(zlib.gunzipSync(fs.readFileSync(`${dir}/${f}`)).toString('utf8'))
  const events = trace.traceEvents ?? trace

  // The runner tab's renderer is the process whose main thread navigated to
  // the runner document.
  const nav = events.find((e) => e.name === 'ResourceSendRequest' && /\/__\/$|\/__\/#|\/__\/\?|\/__\/$/.test(e.args?.data?.url ?? '') && e.args?.data?.resourceType !== 'Script')
    ?? events.find((e) => e.name === 'ResourceSendRequest' && /\/__\//.test(e.args?.data?.url ?? ''))

  if (!nav) {
    out.push({ file: f, error: 'runner navigation not found in trace' })
    continue
  }

  const runnerScript = events.find((e) => e.name === 'ResourceSendRequest' && /cypress_runner\.js/.test(e.args?.data?.url ?? ''))
  const runnerRequestId = runnerScript?.args?.data?.requestId
  const runnerFinish = events.find((e) => e.name === 'ResourceFinish' && e.args?.data?.requestId === runnerRequestId)
  const renderer = runnerScript?.pid ?? nav.pid
  const mainTid = events.find((e) => e.pid === renderer && e.name === 'thread_name' && e.args?.name === 'CrRendererMain')?.tid
  const t0 = nav.ts
  const rel = (ts) => Number(((ts - t0) / 1000).toFixed(1))
  const main = events.filter((e) => e.pid === renderer && e.tid === mainTid && e.ph === 'X' && e.ts >= t0)

  const byUrl = (name, re) => main.filter((e) => e.name === name && re.test(e.args?.data?.url ?? e.args?.data?.fileName ?? ''))
  const sum = (arr) => Number((arr.reduce((s, e) => s + (e.dur || 0), 0) / 1000).toFixed(1))
  const runnerEval = byUrl('EvaluateScript', /cypress_runner\.js/)
  const runnerCompile = main.filter((e) => /^v8\.compile$|^V8\.CompileCode$|^v8\.compileModule$/.test(e.name) && /cypress_runner\.js/.test(e.args?.data?.url ?? e.args?.fileName ?? ''))
  const runTasks = main.filter((e) => e.name === 'RunTask')
  const windowEnd = runnerFinish ? runnerFinish.ts : null

  out.push({
    file: f,
    runnerTabPid: renderer,
    runnerJsRequestAtMs: runnerScript ? rel(runnerScript.ts) : null,
    runnerJsFinishAtMs: runnerFinish ? rel(runnerFinish.ts) : null,
    runnerJsEncodedBytes: runnerFinish?.args?.data?.encodedDataLength ?? null,
    runnerJsCompileMs: sum(runnerCompile),
    runnerJsCompileEvents: runnerCompile.map((e) => ({ name: e.name, atMs: rel(e.ts), ms: Number((e.dur / 1000).toFixed(1)), cache: e.args?.data?.cacheConsumeOptions ?? e.args?.data?.consumedCacheSize ?? e.args?.data?.cacheRejected ?? null })),
    runnerJsEvaluate: runnerEval.map((e) => ({ atMs: rel(e.ts), ms: Number((e.dur / 1000).toFixed(1)) })),
    mainThreadBusyBeforeRunnerJsArrivesMs: windowEnd ? sum(runTasks.filter((e) => e.ts < windowEnd)) : null,
    mainThreadBusyAfterRunnerJsArrivesMs: windowEnd ? sum(runTasks.filter((e) => e.ts >= windowEnd)) : null,
    topTasksAfterRunnerJs: windowEnd
      ? main.filter((e) => e.ts >= windowEnd && e.dur >= 5000 && e.name !== 'RunTask' && e.name !== 'ThreadControllerImpl::RunTask')
        .map((e) => ({ name: e.name, atMs: rel(e.ts), ms: Number((e.dur / 1000).toFixed(1)), url: (e.args?.data?.url ?? e.args?.data?.functionName ?? '').replace(/^https?:\/\/[^/]+/, '').slice(0, 70) }))
        .sort((a, b) => b.ms - a.ms).slice(0, 15)
      : [],
    lastMainTaskEndMs: main.length ? rel(Math.max(...main.map((e) => e.ts + (e.dur || 0)))) : null,
  })
}

console.log(JSON.stringify(out, null, 1))
