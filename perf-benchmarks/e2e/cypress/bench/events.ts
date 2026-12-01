// Benchmark event logger. Identical in every Cypress version under test.
//
// Appends one JSON line per Node-side lifecycle event to the file named by
// BENCH_EVENTS_FILE, stamped with Date.now(). The harness turns these stamps
// into startup, browser-launch, per-spec and gap timings. When the variable is
// unset (authoring runs), nothing is registered, so the project behaves like an
// ordinary Cypress project.
//
// Only events that exist unchanged in Cypress 13.17 through 16.5 are used, and
// the handlers do no work beyond one small synchronous append.
import fs from 'fs'

type Handler = (...args: any[]) => any
type On = (event: string, handler: Handler) => void

export function registerBenchEvents (on: On): void {
  const file = process.env.BENCH_EVENTS_FILE

  if (!file) {
    return
  }

  const write = (ev: string, data: Record<string, unknown> = {}) => {
    fs.appendFileSync(file, `${JSON.stringify({ ev, t: Date.now(), ...data })}\n`)
  }

  write('plugins:loaded', { pid: process.pid, node: process.version })

  on('before:run', (details: any) => {
    write('before:run', {
      cypressVersion: details?.cypressVersion,
      browser: details?.browser?.name,
      browserVersion: details?.browser?.version,
      browserPath: details?.browser?.path,
      headless: details?.browser?.isHeadless,
      specs: Array.isArray(details?.specs) ? details.specs.length : null,
      group: details?.group ?? null,
    })
  })

  on('before:spec', (spec: any) => {
    write('before:spec', { spec: spec?.relative })
  })

  on('before:browser:launch', (browser: any, launchOptions: any) => {
    write('before:browser:launch', {
      browser: browser?.name,
      version: browser?.version,
      isHeadless: browser?.isHeadless,
    })

    return launchOptions
  })

  on('after:spec', (spec: any, results: any) => {
    const tests = Array.isArray(results?.tests) ? results.tests : []

    write('after:spec', {
      spec: spec?.relative,
      stats: results?.stats ?? null,
      tests: tests.length,
      states: tests.reduce((acc: Record<string, number>, t: any) => {
        acc[t.state] = (acc[t.state] || 0) + 1

        return acc
      }, {}),
      video: results?.video ?? null,
      screenshots: Array.isArray(results?.screenshots) ? results.screenshots.length : 0,
      error: results?.error ?? null,
      // Which tests failed and why, so a failed run can be traced to its cause.
      failedTests: tests.filter((t: any) => t.state === 'failed').map((t: any) => ({
        title: Array.isArray(t.title) ? t.title.join(' > ') : String(t.title),
        error: String(t.displayError ?? '').slice(0, 800),
      })),
    })
  })

  on('after:run', (results: any) => {
    write('after:run', {
      status: results?.status ?? null,
      totalDuration: results?.totalDuration ?? null,
      totalTests: results?.totalTests ?? null,
      totalPassed: results?.totalPassed ?? null,
      totalFailed: results?.totalFailed ?? null,
      totalPending: results?.totalPending ?? null,
      totalSkipped: results?.totalSkipped ?? null,
      startedTestsAt: results?.startedTestsAt ?? null,
      endedTestsAt: results?.endedTestsAt ?? null,
      runUrl: results?.runUrl ?? null,
      cypressVersion: results?.cypressVersion ?? null,
    })
  })
}
