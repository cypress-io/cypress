import { ORIGIN_UNAVAILABLE } from './origin_unavailable'

// The cy.origin dependencies spec checks `Cypress.require()` in the cy.origin() callback, the only place it works.
// Without cy.origin, cy.origin() fails, and `Cypress.require()` fails wherever it's called.
describe('experimental driver: cy.origin dependencies', { browser: '!webkit' }, () => {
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
      const lodash = Cypress.require('lodash')

      expect(lodash.get({ foo: 'foo' }, 'foo')).to.equal('foo')
    })
  })

  it('fails Cypress.require() outside the cy.origin() callback', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal('`Cypress.require()` can only be used inside the `cy.origin()` callback and requires enabling the `experimentalOriginDependencies` flag.')
      done()
    })

    cy.then(() => {
      Cypress.require('lodash')
    })
  })
})
