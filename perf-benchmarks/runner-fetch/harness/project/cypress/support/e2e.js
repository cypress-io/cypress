// Reads the runner tab's Resource Timing once per spec, after the runner has
// loaded. All times are relative to the runner document's navigation start.
before(() => {
  const p = window.top.performance
  const nav = p.getEntriesByType('navigation')[0]
  const res = p.getEntriesByType('resource')
  const pick = (re) => res.filter((e) => re.test(e.name)).map((e) => ({ name: e.name.replace(window.top.location.origin, ''), start: e.startTime, reqStart: e.requestStart, resStart: e.responseStart, end: e.responseEnd, transfer: e.transferSize, encoded: e.encodedBodySize, decoded: e.decodedBodySize, initiator: e.initiatorType }))
  const own = res.filter((e) => /\/(__|__cypress)\//.test(e.name))
  cy.task('perf', {
    spec: Cypress.spec.relative,
    navStart: p.timeOrigin,
    nav: { responseEnd: nav.responseEnd, domContentLoaded: nav.domContentLoadedEventEnd, load: nav.loadEventEnd, transfer: nav.transferSize },
    runner: pick(/\/runner\/cypress_runner\.js/),
    css: pick(/\/runner\/cypress_runner\.css/),
    ownCount: own.length,
    ownTransfer: own.reduce((a, e) => a + e.transferSize, 0),
    ownFromCache: own.filter((e) => e.transferSize === 0).length,
    ownLastEnd: Math.max(...own.map((e) => e.responseEnd)),
  }, { log: false })
})
