describe('experimental driver: connectors in a cross-origin AUT', () => {
  beforeEach(() => {
    cy.visit('/fixtures/primary-origin.html')
    cy.get('a[data-cy="dom-link"]').click()
  })

  it('.each()', () => {
    cy.get('#by-name>[name="colors"]').each((checkbox) => {
      cy.wrap(checkbox).should('have.attr', 'type', 'checkbox')
    })
  })

  it('.its()', () => {
    cy.get('#by-id>input').its('length').should('eq', 3)
  })

  it('.invoke()', () => {
    cy.get('#button').invoke('getAttribute', 'id').should('eq', 'button')
  })

  it('.spread()', () => {
    const arr = ['foo', 'bar', 'baz']

    cy.wrap(arr).spread((foo, bar, baz) => {
      expect(foo).to.equal('foo')
      expect(bar).to.equal('bar')
      expect(baz).to.equal('baz')
    })
  })

  it('.then()', () => {
    cy.get('#by-id>input').then((inputs) => {
      cy.wrap(inputs).should('have.length', 3)
    })
  })
})
