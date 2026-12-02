describe('order 24', () => {
  beforeEach(() => cy.visit('/?n=24'))
  it('shows the order', () => {
    cy.get('#title').should('have.text', 'Order 24')
    cy.get('.item').should('have.length', 20)
  })
  it('buys', () => {
    cy.get('#buy').click()
    cy.get('#status').should('have.text', 'Purchased')
  })
})
