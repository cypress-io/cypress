// Benchmark marker for `cypress open` only. Identical in every Cypress version.
//
// In open mode the harness drives the runner over CDP and needs to know when a
// spec has finished. This pushes `spec:loaded` and `spec:done` stamps onto the
// top window, which the harness polls. It does nothing in `cypress run`, so run
// mode carries no in-test instrumentation.
if (Cypress.config('isInteractive')) {
  const top = window.top as any

  top.__bench = top.__bench || []
  top.__bench.push({ ev: 'spec:loaded', spec: Cypress.spec.relative, t: Date.now() })

  const counts = { passed: 0, failed: 0, pending: 0 }

  Cypress.on('test:after:run', (attrs: any) => {
    if (attrs.state === 'passed') counts.passed++
    else if (attrs.state === 'failed') counts.failed++
    else counts.pending++
  })

  after(() => {
    top.__bench.push({ ev: 'spec:done', spec: Cypress.spec.relative, t: Date.now(), ...counts })
  })
}

export {}
