// https://github.com/cypress-io/cypress/issues/28527
describe('test retries with testIsolation disabled', { testIsolation: false, retries: 2 }, () => {
  before(() => {
    cy.visit('/fixtures/empty.html')
  })

  beforeEach(() => {
    // ensure we run the tests in run mode
    // @ts-expect-error - `isInteractive` is not a test config override
    Cypress.config('isInteractive', false)
    // @ts-expect-error - `exit` is not a test config override
    Cypress.config('exit', true)
  })

  // there can only be one test in this file to ensure we are testing the scenario
  // where a test fails and the runner does not navigate to about:blank between retries
  it('does not navigate to about:blank between retries', () => {
    cy.then(() => {
      const attempt = Cypress.currentRetry ?? 0

      // fail the first attempt to ensure we don't go to about:blank before the second attempt
      if (attempt < 2) {
        throw new Error(`attempt ${attempt + 1} error`)
      }
    })

    cy.get('title').should('have.text', 'Empty HTML Fixture')
    cy.url().should('include', '/fixtures/empty.html')
    cy.url().should('not.include', 'about:blank')
    cy.then(() => {
      expect(Cypress.currentRetry).to.equal(2)
    })
  })
})
