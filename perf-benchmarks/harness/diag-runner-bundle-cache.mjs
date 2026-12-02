#!/usr/bin/env node
// Dev-only micro-benchmark, not part of the published benchmark: how long the
// pinned Chrome for Testing takes to download, compile and run Cypress 16.5.0's
// cypress_runner.js when the browser cache is wiped before every load (as
// Cypress's reset between specs does) versus when its HTTP and V8 code caches
// are allowed to warm up.
//
//   node harness/diag-runner-bundle-cache.mjs [--loads 10]
//
// The bundle is served from memory by a local server, uncompressed, so the
// numbers isolate the browser's side. A page times the parser-blocking script
// from just before its tag to just after it.
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import { createRequire } from 'node:module'
import { CHROME } from './config.mjs'

// The container's preinstalled Playwright resolves through require's global
// paths, which ESM imports don't search.
const { chromium } = createRequire(import.meta.url)('playwright')

const LOADS = Number(process.argv.includes('--loads') ? process.argv[process.argv.indexOf('--loads') + 1] : 10)
const BUNDLE = fs.readFileSync(`${os.homedir()}/.cache/Cypress/16.5.0/Cypress/resources/app/packages/runner/dist/cypress_runner.js`)
const PAGE = `<!doctype html><meta charset="utf-8"><title>bundle</title>
<script>window.__t0 = performance.now(); window.__errors = []; addEventListener('error', (e) => window.__errors.push(String(e.message)))</script>
<script src="/cypress_runner.js"></script>
<script>window.__t1 = performance.now()</script>`

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/cypress_runner.js')) {
    res.writeHead(200, { 'Content-Type': 'application/javascript', 'Content-Length': BUNDLE.length, 'Cache-Control': 'public, max-age=3600' })

    return res.end(BUNDLE)
  }

  res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' })
  res.end(PAGE)
})

await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] })
const median = (a) => {
  const s = [...a].sort((x, y) => x - y)
  const m = s.length >> 1

  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

async function scenario (name, { clearEachTime, warmLoads }) {
  const context = await browser.newContext()
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  const rows = []

  for (let i = 0; i < warmLoads + LOADS; i++) {
    if (clearEachTime) await cdp.send('Network.clearBrowserCache')
    await page.goto(url, { waitUntil: 'load' })
    const r = await page.evaluate(() => {
      const e = performance.getEntriesByName(new URL('/cypress_runner.js', location.href).href)[0]

      return { t0: window.__t0, t1: window.__t1, resStart: e.startTime, resEnd: e.responseEnd, transfer: e.transferSize, errors: window.__errors, defined: typeof window.UnifiedRunner }
    })

    if (i >= warmLoads) rows.push({ totalMs: r.t1 - r.t0, afterResponseMs: r.t1 - Math.max(r.t0, r.resEnd), fetchMs: r.resEnd - r.resStart, transfer: r.transfer, errors: r.errors.length, firstError: r.errors[0] ?? null, defined: r.defined })
  }
  await context.close()

  return {
    name,
    loads: rows.length,
    medianTotalMs: Number(median(rows.map((r) => r.totalMs)).toFixed(1)),
    medianCompileAndRunMs: Number(median(rows.map((r) => r.afterResponseMs)).toFixed(1)),
    medianFetchMs: Number(median(rows.map((r) => r.fetchMs)).toFixed(1)),
    fromCache: rows.filter((r) => r.transfer === 0).length,
    pageErrors: rows.reduce((s, r) => s + r.errors, 0),
    unifiedRunnerDefined: rows.every((r) => r.defined === 'object'),
    rows: rows.map((r) => ({ ...r, totalMs: Number(r.totalMs.toFixed(1)), afterResponseMs: Number(r.afterResponseMs.toFixed(1)), fetchMs: Number(r.fetchMs.toFixed(1)) })),
  }
}

const results = []

for (let round = 0; round < 2; round++) {
  results.push(await scenario('cache wiped before every load', { clearEachTime: true, warmLoads: 1 }))
  results.push(await scenario('cache kept (HTTP + V8 code cache warm)', { clearEachTime: false, warmLoads: 3 }))
}

await browser.close()
server.close()
console.log(JSON.stringify({ chrome: CHROME, bundleBytes: BUNDLE.length, results: results.map(({ rows, ...r }) => r) }, null, 1))
fs.writeFileSync(process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : '/dev/null', JSON.stringify({ chrome: CHROME, bundleBytes: BUNDLE.length, results }, null, 1))
