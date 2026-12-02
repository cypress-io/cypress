describe('order 13', () => {
  beforeEach(() => cy.visit('/?n=13'))
  it('shows the order', () => {
    cy.get('#title').should('have.text', 'Order 13')
    cy.get('.item').should('have.length', 20)
  })
  it('buys', () => {
    cy.get('#buy').click()
    cy.get('#status').should('have.text', 'Purchased')
  })
})
