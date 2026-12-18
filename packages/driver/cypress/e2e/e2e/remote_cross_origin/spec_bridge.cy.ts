import { ORIGIN_UNAVAILABLE } from './origin_unavailable'

// The cy.origin spec bridge spec checks where the spec bridge iframe sits and how cy.origin() reports a failed
// verification. Without cy.origin there's no spec bridge, so cy.origin() fails, and commands run in place.
describe('experimental driver: spec bridge', { browser: '!webkit' }, () => {
  beforeEach(() => {
    cy.visit('/fixtures/primary-origin.html')
    cy.get('[data-cy="cross-origin-secondary-link"]').click()
  })

  it('fails cy.origin() with the experimental driver error', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal(ORIGIN_UNAVAILABLE)
      done()
    })

    cy.origin('http://www.foobar.com:3500', () => {
      cy.get('[data-cy="text-input"]').type('foobar')
    })
  })

  it('visits foobar.com and types foobar inside an input', () => {
    cy.get('[data-cy="text-input"]').type('foobar')
    cy.get('[data-cy="text-input"]').should('have.value', 'foobar')
  })
})
