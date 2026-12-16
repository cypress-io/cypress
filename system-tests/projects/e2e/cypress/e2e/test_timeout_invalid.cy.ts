// @ts-expect-error -- a limit written as a string has to fail config validation
describe('a limit that fails config validation', { testTimeout: '500' }, () => {
  it('fails with the validation error', () => {
    cy.wait(100)
  })
})

// @ts-expect-error -- a limit written as a string has to fail config validation
describe('a limit that fails config validation in a describe block with a before hook', { testTimeout: '500' }, () => {
  before(() => {
    cy.wait(100)
  })

  it('fails in the before hook with the validation error', () => {})
})
