import { ORIGIN_UNAVAILABLE } from './origin_unavailable'

// The cy.origin yields spec checks what cy.origin() yields from its callback. Without cy.origin, cy.origin()
// fails, and commands run in place yield their own subjects.
describe('experimental driver: cy.origin yields', { browser: '!webkit' }, () => {
  beforeEach(() => {
    cy.visit('/fixtures/primary-origin.html')
    cy.get('a[data-cy="cross-origin-secondary-link"]').click()
  })

  it('fails cy.origin() with the experimental driver error', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal(ORIGIN_UNAVAILABLE)
      done()
    })

    cy.origin('http://www.foobar.com:3500', () => {
      cy.get('[data-cy="dom-check"]').its('textContent')
    }).should('equal', 'From a secondary origin')
  })
})
