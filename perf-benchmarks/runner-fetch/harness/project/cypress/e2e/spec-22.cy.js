describe('order 22', () => {
  beforeEach(() => cy.visit('/?n=22'))
  it('shows the order', () => {
    cy.get('#title').should('have.text', 'Order 22')
    cy.get('.item').should('have.length', 20)
  })
  it('buys', () => {
    cy.get('#buy').click()
    cy.get('#status').should('have.text', 'Purchased')
  })
})
