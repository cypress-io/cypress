describe('order 12', () => {
  beforeEach(() => cy.visit('/?n=12'))
  it('shows the order', () => {
    cy.get('#title').should('have.text', 'Order 12')
    cy.get('.item').should('have.length', 20)
  })
  it('buys', () => {
    cy.get('#buy').click()
    cy.get('#status').should('have.text', 'Purchased')
  })
})
