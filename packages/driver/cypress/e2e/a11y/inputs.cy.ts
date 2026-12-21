describe('a11y - inputs', () => {
  beforeEach(() => {
    cy.visit('/fixtures/a11y/inputs.html')
  })

  context('checkbox - handles activation', () => {
    it('semantic', () => {
      cy.get('#test-a11y-semantic-checkbox').click()
      cy.get('#test-a11y-semantic-checkbox').should('have.value', 'on')
    })

    it('styled div', () => {
      cy.get('#test-a11y-styled-checkbox').click()
      cy.get('#test-a11y-styled-checkbox').should('have.class', 'checked')
    })

    it('role', () => {
      cy.get('#test-a11y-role-checkbox').click()
      cy.get('#test-a11y-role-checkbox').should('have.attr', 'aria-checked').and('equal', 'true')

      cy.get('#test-a11y-role-checkbox').type(' ')
      cy.get('#test-a11y-role-checkbox').should('have.attr', 'aria-checked').and('equal', 'false')
    })
  })

  context('text - handles text entry', () => {
    it('semantic', () => {
      cy.get('#test-a11y-semantic-text').type('test value')
      cy.get('#test-a11y-semantic-text').should('have.value', 'test value')
    })

    it('styled div', () => {
      cy.get('#test-a11y-styled-text').type('test value')
      cy.get('#test-a11y-styled-text').should('have.text', 'test value')
    })

    it('role', () => {
      cy.get('#test-a11y-role-text').type('test value')
      cy.get('#test-a11y-role-text').should('have.text', 'test value')
    })
  })
})
