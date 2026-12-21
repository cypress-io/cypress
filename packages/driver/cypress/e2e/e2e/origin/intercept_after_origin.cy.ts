import { describeLegacyDriverOnly } from '../../../support/driver'

// https://github.com/cypress-io/cypress/issues/35812
// cy.origin is legacy-only; e2e/remote_cross_origin/intercept_after_origin.cy.ts covers this under the experimental driver
// The first test registers a spec bridge, which stays registered for the rest of
// the spec, so the tests run in order without test isolation.
describeLegacyDriverOnly('cy.intercept() in a test after cy.origin()', { browser: '!webkit', testIsolation: false, retries: 0 }, () => {
  const interceptAndFetch = () => {
    cy.intercept('/fixtures/example.json').as('example')

    cy.window().then((win) => {
      return cy.wrap(win.fetch('/fixtures/example.json', { cache: 'no-store' }))
    })

    cy.wait('@example').its('response.statusCode').should('equal', 200)
  }

  it('creates the spec bridge', () => {
    cy.visit('/fixtures/primary-origin.html')
    cy.origin('http://www.foobar.com:3500', () => {})
  })

  it('keeps a route registered by the first command of the next test', () => {
    interceptAndFetch()
  })

  it('keeps a route registered by the first command of a later test', () => {
    interceptAndFetch()
  })
})
