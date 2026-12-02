describe('privileged commands inside cy.origin', () => {
  it('runs cy.task in the spec bridge', () => {
    cy.visit('/?n=7')
    cy.visit('http://127.0.0.1:4456/?n=7')
    cy.origin('http://127.0.0.1:4456', () => {
      cy.task('lookupOrder', 'ORD-20481').its('email').should('eq', 'avery.lindqvist@example.com')
    })
  })
})
