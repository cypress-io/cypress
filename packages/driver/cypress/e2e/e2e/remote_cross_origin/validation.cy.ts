import { ORIGIN_UNAVAILABLE } from './origin_unavailable'

// The cy.origin validation spec checks how cy.origin() validates its arguments and which spec bridge it creates.
// Without cy.origin there's nothing to validate or create: every call fails the same way, even one with
// arguments cy.origin() would reject.
describe('experimental driver: cy.origin validation', { browser: '!webkit' }, () => {
  beforeEach(() => {
    cy.visit('')
  })

  it('fails with the experimental driver error before validating its arguments', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal(ORIGIN_UNAVAILABLE)
      done()
    })

    cy.origin('http://www.foobar.com?foo=bar', () => undefined)
  })
})
