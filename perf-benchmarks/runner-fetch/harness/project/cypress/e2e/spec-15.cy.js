describe('order 15', () => {
  beforeEach(() => cy.visit('/?n=15'))
  it('shows the order', () => {
    cy.get('#title').should('have.text', 'Order 15')
  })
  it('works across origins', () => {
    cy.visit('http://127.0.0.1:4456/?n=115')
    cy.origin('http://127.0.0.1:4456', () => {
      cy.get('#title').should('have.text', 'Order 115')
      cy.get('#buy').click()
      cy.get('#status').should('have.text', 'Purchased')
    })
  })
})
