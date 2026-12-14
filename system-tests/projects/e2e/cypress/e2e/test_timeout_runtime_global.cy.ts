// Set while the spec loads, before any test starts, the same point a support
// file sets it
Cypress.config('testTimeout', 500)

describe('a before hook next to a test with its own limit', () => {
  before(() => {
    cy.wait(2000)
  })

  it('fails in the before hook at the global limit', { testTimeout: 5000 }, () => {})
})

describe('an after hook next to a test with its own limit', () => {
  after(() => {
    cy.wait(2000)
  })

  it('passes before the after hook fails at the global limit', { testTimeout: 5000 }, () => {})
})

describe('a before hook in a describe block with a limit', { testTimeout: 3000 }, () => {
  before(() => {
    cy.wait(1000)
  })

  it('passes when the describe limit is longer than the global and test limits', { testTimeout: 200 }, () => {})
})
