/// <reference types="cypress/types/experimental-driver" />

const PAGE = 'http://localhost:3500/fixtures/experimental-driver-frames.html'

describe('experimental driver: iframes in the AUT', () => {
  beforeEach(() => {
    cy.visit(PAGE)
  })

  it('injects nothing into the iframes', () => {
    cy.get('#same').frame().find('#scripts').should('have.text', '1')
    cy.get('#cross').frame().find('#scripts').should('have.text', '1')
    cy.get('#outer').frame().find('#inner').frame().find('#scripts').should('have.text', '1')
  })

  it('types and clicks in a same-origin iframe', () => {
    cy.get('#same').frame().find('#origin').should('have.text', 'http://localhost:3500')
    // eslint-disable-next-line cypress/unsafe-to-chain-command -- checks that type yields a subject that still points into the frame
    cy.get('#same').frame().find('#card').type('4242 4242').should('have.value', '4242 4242')
    cy.get('#same').frame().find('#pay').click()
    cy.get('#same').frame().find('#result').should('have.text', 'paid with 4242 4242')
  })

  it('types and clicks in a cross-origin iframe without cy.origin', () => {
    cy.get('#cross').frame().find('#origin').should('have.text', 'http://www.foobar.com:3500')
    // eslint-disable-next-line cypress/unsafe-to-chain-command -- checks that type yields a subject that still points into the cross-origin frame
    cy.get('#cross').frame().find('#card').type('5555 4444').should('have.value', '5555 4444')
    cy.get('#cross').frame().contains('button', 'Pay').click()
    cy.get('#cross').frame().find('#result').should('have.text', 'paid with 5555 4444')
  })

  it('enters an iframe nested in a cross-origin iframe', () => {
    cy.get('#outer').frame().find('#label').should('have.text', 'outer')
    cy.get('#outer').frame().find('#inner').frame().find('#origin').should('have.text', 'http://localhost:3500')
    cy.get('#outer').frame().find('#inner').frame().find('#card').type('3782')
    cy.get('#outer').frame().find('#inner').frame().find('#pay').click()
    cy.get('#outer').frame().find('#inner').frame().find('#result').should('have.text', 'paid with 3782')
  })

  it('runs cy.evaluate in the main world of the iframe the subject is in', () => {
    cy.get('#cross').frame().evaluate(([body]: HTMLElement[]) => [window.location.origin, body.ownerDocument === document]).should('deep.equal', ['http://www.foobar.com:3500', true])
  })

  it('yields a cross-origin window that cy.evaluate returns as a value', () => {
    cy.get('#cross').evaluate(([iframe]: HTMLIFrameElement[]) => iframe.contentWindow).should('eq', '[Window]')
  })

  it('waits for an iframe that is added later', () => {
    cy.get('#add-late').click()
    cy.get('#late').frame().find('#label').should('have.text', 'late')
  })

  it('fails clearly when the subject is not an iframe', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.include('Expected `#not-a-frame` to be an iframe, but found <p>, which is not an iframe.')
      done()
    })

    cy.get('#not-a-frame').frame().find('#card', { timeout: 500 }).should('exist')
  })
})

// eslint-disable-next-line mocha/no-exports -- exports nothing: it makes TypeScript and webpack treat this spec as a module
export {}
