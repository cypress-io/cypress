// https://github.com/cypress-io/cypress/issues/35812
// The first test visits a cross-origin AUT, the experimental driver's counterpart of creating a spec
// bridge, so the tests run in order without test isolation.
describe('experimental driver: cy.intercept() in a test after visiting a cross-origin AUT', { testIsolation: false, retries: 0 }, () => {
  const interceptAndFetch = () => {
    cy.intercept('/fixtures/example.json').as('example')

    cy.evaluate(() => {
      void fetch('/fixtures/example.json', { cache: 'no-store' })
    })

    cy.wait('@example').its('response.statusCode').should('equal', 200)
  }

  it('visits a cross-origin AUT', () => {
    cy.visit('http://www.foobar.com:3500/fixtures/secondary-origin.html')
    cy.location('origin').should('eq', 'http://www.foobar.com:3500')
  })

  it('keeps a route registered by the first command of the next test', () => {
    interceptAndFetch()
  })

  it('keeps a route registered by the first command of a later test', () => {
    interceptAndFetch()
  })
})
