import { ORIGIN_UNAVAILABLE } from '../origin_unavailable'

// The cy.origin unsupported commands spec checks the commands that fail in the cy.origin() callback. Without
// cy.origin, cy.origin() fails wherever it's called, and cy.intercept() and cy.session() run while the AUT is
// cross-origin as they do on any other page.
context('experimental driver: cy.origin unsupported commands', { browser: '!webkit' }, () => {
  beforeEach(() => {
    cy.visit('/fixtures/primary-origin.html')
    cy.get('a[data-cy="cross-origin-secondary-link"]').click()
  })

  it('cy.origin() is not yet supported', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal(ORIGIN_UNAVAILABLE)
      done()
    })

    cy.origin('barbaz.com', () => {})
  })

  it('cy.intercept() intercepts requests from the cross-origin page', () => {
    cy.intercept('http://www.foobar.com:3500/foo', { body: 'bar' }).as('foo')
    cy.evaluate(() => {
      void fetch('/foo')
    })

    cy.wait('@foo').its('response.body').should('equal', 'bar')
  })

  it('cy.session() runs while the AUT is cross-origin', () => {
    cy.session('cross-origin-session', () => {
      cy.visit('http://www.foobar.com:3500/fixtures/secondary-origin.html')
      cy.get('[data-cy="dom-check"]').should('have.text', 'From a secondary origin')
      cy.setCookie('session', 'cross-origin', { domain: 'www.foobar.com' })
    })

    cy.getCookie('session', { domain: 'www.foobar.com' }).should('have.property', 'value', 'cross-origin')
  })
})
