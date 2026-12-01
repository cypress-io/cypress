// Benchmark marker for `cypress open` only. Identical in every Cypress version.
//
// In open mode the harness drives the runner over CDP and needs to know when a
// spec has finished. This pushes `spec:loaded` and `spec:done` stamps onto the
// top window, which the harness polls. It does nothing in `cypress run`, so run
// mode carries no in-test instrumentation.
//
// `spec:done` is pushed on `run:end`, which Cypress emits when mocha ends: after
// every hook, including root-level `after()` hooks, and after the last test's
// `test:after:run`. (A root `after()` here would run before that last
// `test:after:run`, because Cypress holds it back until afterAll hooks finish,
// so its counts would always miss one test.) The spec name is captured at load
// time, so a stale listener can never mark a different spec as done.
if (Cypress.config('isInteractive')) {
  const top = window.top as any
  const spec = Cypress.spec.relative
  const counts = { passed: 0, failed: 0, pending: 0 }

  top.__bench = top.__bench || []
  top.__bench.push({ ev: 'spec:loaded', spec, t: Date.now() })

  Cypress.on('test:after:run', (attrs: any) => {
    if (attrs.state === 'passed') counts.passed++
    else if (attrs.state === 'failed') counts.failed++
    else counts.pending++
  })

  Cypress.on('run:end' as any, () => {
    top.__bench.push({ ev: 'spec:done', spec, t: Date.now(), ...counts })
  })
}

export {}
