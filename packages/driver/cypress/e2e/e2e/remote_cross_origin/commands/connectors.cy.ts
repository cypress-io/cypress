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

  describe('a .should() after a command that doesn\'t retry its assertions', () => {
    it('asserts on what .then() yields', () => {
      cy.get('#by-id>input').then(() => {}).should('have.length', 3)
    })

    it('asserts on what .each() yields', () => {
      // eslint-disable-next-line cypress/unsafe-to-chain-command -- the assertion is on what .each() yields
      cy.get('#by-name>[name="colors"]').each(() => {}).should('have.length', 3)
    })

    it('asserts on what .within() yields', () => {
      // eslint-disable-next-line cypress/unsafe-to-chain-command -- the assertion is on what .within() yields
      cy.get('#by-id').within(() => {}).should('have.id', 'by-id')
    })

    it('reads a computed style the snapshot didn\'t have', () => {
      cy.get('#by-id').then(() => {}).should('have.css', 'display', 'block')
    })

    it('yields the locator to the next command', () => {
      cy.get('#by-id>input').then(() => {}).should('have.length', 3).first().should('have.id', 'input')
    })
  })
})
