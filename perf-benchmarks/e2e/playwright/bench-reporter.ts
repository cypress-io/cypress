// Benchmark reporter for Playwright. Appends one JSON line per lifecycle event
// to BENCH_EVENTS_FILE, stamped with Date.now(), mirroring the Cypress logger in
// cypress/bench/events.ts. With the variable unset it writes nothing.
import fs from 'fs'
import path from 'path'
import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestResult, TestStep } from '@playwright/test/reporter'

const file = process.env.BENCH_EVENTS_FILE

function write (ev: string, data: Record<string, unknown> = {}) {
  if (!file) return

  fs.appendFileSync(file, `${JSON.stringify({ ev, t: Date.now(), ...data })}\n`)
}

// Fixture setup steps (`browser`, `context`, `page`) report how long each took,
// which gives the browser launch time without timing it ourselves.
function fixtureSteps (steps: TestStep[], out: Array<Record<string, unknown>> = []) {
  for (const step of steps) {
    if (step.category === 'fixture') {
      out.push({ title: step.title, startTime: step.startTime.getTime(), duration: step.duration })
    }

    fixtureSteps(step.steps, out)
  }

  return out
}

class BenchReporter implements Reporter {
  private rootDir = ''

  onBegin (config: FullConfig, suite: Suite) {
    this.rootDir = config.rootDir
    write('begin', { workers: config.workers, tests: suite.allTests().length, version: config.version })
  }

  private rel (test: TestCase) {
    return path.relative(this.rootDir, test.location.file)
  }

  onTestBegin (test: TestCase, result: TestResult) {
    write('test:begin', {
      file: this.rel(test),
      title: test.titlePath().slice(2).join(' > '),
      workerIndex: result.workerIndex,
      parallelIndex: result.parallelIndex,
      startTime: result.startTime.getTime(),
    })
  }

  onTestEnd (test: TestCase, result: TestResult) {
    write('test:end', {
      file: this.rel(test),
      title: test.titlePath().slice(2).join(' > '),
      status: result.status,
      expected: test.expectedStatus,
      duration: result.duration,
      startTime: result.startTime.getTime(),
      workerIndex: result.workerIndex,
      parallelIndex: result.parallelIndex,
      fixtures: fixtureSteps(result.steps),
      attachments: result.attachments.map((a) => a.name),
      error: result.error?.message?.slice(0, 500) ?? null,
    })
  }

  onEnd (result: FullResult) {
    write('end', { status: result.status, startTime: result.startTime.getTime(), duration: result.duration })
  }

  printsToStdio () {
    return false
  }
}

export default BenchReporter
