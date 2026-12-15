describe('app on a hosts-mapped baseUrl', () => {
  it('visits the app', () => {
    cy.visit('/')
    cy.get('h1').should('have.text', 'Order history')
  })
})
