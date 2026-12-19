describe('Pin Target', () => {
  it('clicks the toggle', () => {
    cy.visit('/')
    cy.get('#toggle').click()
    cy.get('#status').should('have.text', 'clicked')
  })
})
