#!/usr/bin/env node
// Decides whether Cypress 16.5.0 works on Chrome Headless Shell 157 well enough
// to measure: compares the dev-cy-shell-smoke run on the shell with the same
// run on Chrome for Testing 157. Writes results/dev-cy-shell-smoke/gate.json
// and, only if every check passes, GATE-PASS (which the cy-shell-* batches
// require). Exits 1 on any failed check.
//
// Checks: both runs pass validation (all tests, all spec files, Cypress's
// reported browser, the intended binary seen running); one non-empty video per
// spec file in each, every spec recorded at one size, with a non-blank middle
// frame; the same screenshots in each, with matching dimensions and non-blank
// pixels.
//
// Video height legitimately differs between the two binaries. Cypress sizes the
// page only through --window-size=1280,720. New headless Chrome lays out its
// (invisible) toolbar and tab strip inside that window, leaving a 1280x633 page
// (Cypress's own retries_spec snapshot records 1280x633 for Chrome); the shell
// has no browser frame, so its page is the full 1280x720. ffmpeg crops to even
// sizes. So the gate requires one size per binary and equal widths, not equal
// heights. Screenshots crop to the app's viewport, so they must still match.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'
import { SHELL_157, tools } from './config.mjs'
import { e2eProjectDir } from './materialize.mjs'
import { e2eSpecs } from './plan.mjs'

const RESULTS = fileURLToPath(new URL('../results/dev-cy-shell-smoke/', import.meta.url))
const project = e2eProjectDir(tools.cypress('16.5.0'))
const VARIANTS = ['cft157', 'shell157']
const specCount = e2eSpecs().length
const checks = []
const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail })

function records () {
  const plain = `${RESULTS}/runs.jsonl`
  const gz = `${RESULTS}/runs.jsonl.gz`
  const text = [fs.existsSync(gz) ? zlib.gunzipSync(fs.readFileSync(gz)).toString() : '', fs.existsSync(plain) ? fs.readFileSync(plain, 'utf8') : ''].join('\n')

  return text.split('\n').filter(Boolean).map((l) => JSON.parse(l))
}

function walk (dir, ext) {
  if (!fs.existsSync(dir)) return []
  const out = []

  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)

    if (e.isDirectory()) out.push(...walk(p, ext))
    else if (e.name.endsWith(ext)) out.push(p)
  }

  return out.sort()
}

function probe (file) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames:format=duration', '-of', 'json', file]).toString())
  const s = j.streams?.[0] ?? {}

  return { width: s.width, height: s.height, frames: Number(s.nb_read_frames), durationS: Number(j.format?.duration) }
}

// Luma range of one decoded frame: a blank (single-colour) frame has max ≈ min.
function lumaRange (file, atS) {
  const args = ['-v', 'error', ...(atS != null ? ['-ss', String(atS)] : []), '-i', file, '-frames:v', '1', '-vf', 'signalstats,metadata=print:file=-', '-f', 'null', '-']
  const out = execFileSync('ffmpeg', args).toString()
  const get = (k) => Number(out.match(new RegExp(`lavfi\\.signalstats\\.${k}=([\\d.]+)`))?.[1])

  return { ymin: get('YMIN'), ymax: get('YMAX'), yavg: get('YAVG') }
}

// Seconds at the end of a video in which no frame changes. ffmpeg writes mp4 at
// a constant frame rate and repeats the last frame to fill time, so a screencast
// that stalls mid-spec still yields a long, non-blank video: only its tail is
// frozen. freezedetect prints freeze_start without a matching freeze_end for a
// freeze that lasts to the end.
function frozenTailS (file, durationS) {
  const out = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-an', '-vf', 'freezedetect=n=-60dB:d=1,metadata=print:file=-', '-f', 'null', '-']).toString()
  const starts = [...out.matchAll(/lavfi\.freezedetect\.freeze_start=([\d.]+)/g)].map((m) => Number(m[1]))
  const ends = [...out.matchAll(/lavfi\.freezedetect\.freeze_end=([\d.]+)/g)].map((m) => Number(m[1]))

  return starts.length > ends.length ? Number((durationS - starts.at(-1)).toFixed(2)) : 0
}

function pngSize (file) {
  const b = fs.readFileSync(file)

  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
}

// run.mjs nests the plan entry (key, warmup, …) under `run`.
const recs = records().filter((r) => !r.run?.warmup && !r.discarded)
const byVariant = {}

for (const v of VARIANTS) {
  const r = recs.findLast((x) => x.run?.key === `cy-16.5.0-${v}-video`)

  byVariant[v] = r
  check(`${v}: run recorded`, r, r?.id)
  if (!r) continue
  check(`${v}: run passed validation`, !r.problems?.length && !r.error, r.problems?.join('; ') || r.error || 'ok')
  check(`${v}: all tests passed`, r.metrics?.totals?.passed != null && r.metrics.totals.failed === 0, r.metrics?.totals)
  check(`${v}: Cypress reports Chrome for Testing 157`, r.metrics?.browser?.version === '157.0.8103.78', r.metrics?.browser)
  // The sampler counts only browser processes whose executable is this
  // variant's binary, so a wrong binary shows as 0 and a relaunch as 2.
  check(`${v}: the intended binary ran exactly once, with a debugging port`, r.metrics?.browser?.chromeProcesses === 1 && r.metrics?.browser?.launches === 1, { chromeProcesses: r.metrics?.browser?.chromeProcesses, launches: r.metrics?.browser?.launches, binary: v === 'shell157' ? SHELL_157 : 'chrome for testing' })
}

const media = {}

for (const v of VARIANTS) {
  const dir = path.join(project, `cypress/smoke-${v}`)
  const videos = walk(path.join(dir, 'videos'), '.mp4').map((f) => {
    const p = probe(f)
    const mid = lumaRange(f, p.durationS / 2)

    return { file: path.relative(dir, f), bytes: fs.statSync(f).size, ...p, mid, frozenTailS: frozenTailS(f, p.durationS) }
  })
  const shots = walk(path.join(dir, 'screenshots'), '.png').map((f) => ({ file: path.relative(path.join(dir, 'screenshots'), f), ...pngSize(f), luma: lumaRange(f) }))

  media[v] = { videos, shots }
  check(`${v}: one video per spec file`, videos.length === specCount, `${videos.length} videos, ${specCount} spec files`)
  check(`${v}: every video is non-empty`, videos.length && videos.every((x) => x.bytes > 0 && x.frames > 0 && x.durationS > 0), videos.filter((x) => !(x.bytes > 0 && x.frames > 0)).map((x) => x.file))
  check(`${v}: every video's middle frame is non-blank`, videos.length && videos.every((x) => x.mid.ymax - x.mid.ymin > 30), videos.filter((x) => !(x.mid.ymax - x.mid.ymin > 30)).map((x) => `${x.file} ${JSON.stringify(x.mid)}`))
  check(`${v}: screenshots taken`, shots.length > 0, `${shots.length} screenshots`)
  check(`${v}: every screenshot is non-blank`, shots.length && shots.every((x) => x.luma.ymax - x.luma.ymin > 30), shots.filter((x) => !(x.luma.ymax - x.luma.ymin > 30)).map((x) => x.file))
}

const [a, b] = VARIANTS.map((v) => media[v])
const dims = (list) => [...new Set(list.map((x) => `${x.width}x${x.height}`))]

for (const v of VARIANTS) check(`${v}: every spec's video has the same dimensions`, media[v].videos.length > 0 && dims(media[v].videos).length === 1, dims(media[v].videos))
check('video widths match the Chrome for Testing control', a.videos.length > 0 && b.videos.length > 0 && a.videos[0].width === b.videos[0].width, { cft157: dims(a.videos), shell157: dims(b.videos) })
// A spec's ending can legitimately sit still (the last paint, Cypress waiting
// for final frames), on both binaries alike. A screencast that stops delivering
// frames after the per-spec tab swap would freeze most of nearly every video, so
// the gate fails when more than a tenth of the shell's videos freeze much earlier
// than their Chrome for Testing twins (in seconds and as a share of the video);
// one odd spec ending doesn't fail it.
const stalled = b.videos.filter((y) => {
  const x = a.videos.find((c) => c.file === y.file)

  return x && y.frozenTailS - x.frozenTailS > 1.5 && y.frozenTailS / y.durationS - x.frozenTailS / x.durationS > 0.4
}).map((y) => {
  const x = a.videos.find((c) => c.file === y.file)

  return `${y.file}: frozen for the last ${y.frozenTailS} s of ${y.durationS} s (Chrome for Testing: ${x.frozenTailS} s of ${x.durationS} s)`
})

check('shell videos keep moving like their Chrome for Testing twins', b.videos.length > 0 && stalled.length <= Math.floor(b.videos.length / 10), stalled)
check('the same screenshots were taken', a.shots.length > 0 && JSON.stringify(a.shots.map((x) => x.file)) === JSON.stringify(b.shots.map((x) => x.file)), { cft157: a.shots.map((x) => x.file), shell157: b.shots.map((x) => x.file) })

const shotMismatch = a.shots.filter((x) => {
  const y = b.shots.find((s) => s.file === x.file)

  return !y || y.width !== x.width || y.height !== x.height
}).map((x) => {
  const y = b.shots.find((s) => s.file === x.file)

  return `${x.file}: ${x.width}x${x.height} vs ${y ? `${y.width}x${y.height}` : 'missing'}`
})

check('screenshot dimensions match the Chrome for Testing control', a.shots.length > 0 && shotMismatch.length === 0, shotMismatch)

const pass = checks.every((c) => c.ok)
const summary = {
  pass,
  project,
  runs: Object.fromEntries(VARIANTS.map((v) => [v, byVariant[v] && { id: byVariant[v].id, wallMs: byVariant[v].metrics?.wallMs, browser: byVariant[v].metrics?.browser, totals: byVariant[v].metrics?.totals, problems: byVariant[v].problems }])),
  checks,
  media,
}

fs.mkdirSync(RESULTS, { recursive: true })
fs.writeFileSync(`${RESULTS}/gate.json`, `${JSON.stringify(summary, null, 1)}\n`)

// results/dev-* is never committed, but the published cy-shell-* numbers rest on
// this verdict, so a copy goes where git keeps it. GATE-PASS stays untracked:
// every machine has to pass the gate itself.
const EVIDENCE = fileURLToPath(new URL('../results/observations/cy-shell-gate/', import.meta.url))

fs.mkdirSync(EVIDENCE, { recursive: true })
fs.writeFileSync(`${EVIDENCE}/gate.json`, `${JSON.stringify({ ...summary, at: new Date().toISOString() }, null, 1)}\n`)
for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.name}${c.ok ? '' : ` — ${JSON.stringify(c.detail)}`}`)

if (pass) {
  fs.writeFileSync(`${RESULTS}/GATE-PASS`, `${new Date().toISOString()}\n`)
  console.log('gate passed')
} else {
  fs.rmSync(`${RESULTS}/GATE-PASS`, { force: true })
  console.log('gate FAILED')
  process.exit(1)
}
