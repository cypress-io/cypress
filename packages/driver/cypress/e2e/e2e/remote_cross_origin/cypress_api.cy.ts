import { assertLogLength } from '../../../support/utils'

// Left out, since they check what the spec bridge's own Cypress instance is given or keeps, and without
// cy.origin the spec's Cypress instance runs every command:
// - 'Keyboard' and 'Screenshot' 'does NOT sync defaults'
// - the 'properties' tests, which compare each property in the spec bridge to the primary's
// - 'throws an error when a user attempts to call Cypress.session.clearAllSavedSessions() inside of cy.origin'
describe('experimental driver: Cypress API in a cross-origin AUT', { browser: '!webkit' }, () => {
  beforeEach(() => {
    cy.visit('/fixtures/primary-origin.html')
    cy.get('a[data-cy="cross-origin-secondary-link"]').click()
    cy.location('host').should('equal', 'www.foobar.com:3500')
  })

  context('Commands', () => {
    it('adds a custom command', () => {
      // @ts-expect-error - `foo` is a test-only custom command not declared on Chainable
      Cypress.Commands.add('foo', () => 'bar')

      // @ts-expect-error - `foo` is a test-only custom command not declared on Chainable
      cy.foo().should('equal', 'bar')
    })

    it('overwrites an existing command in the spec bridge', () => {
      // @ts-expect-error - `foo` is a test-only custom command not declared on Chainable
      Cypress.Commands.overwrite('foo', () => 'baz')

      // @ts-expect-error - `foo` is a test-only custom command not declared on Chainable
      cy.foo().should('equal', 'baz')
    })
  })

  context('Keyboard', () => {
    it('allows a user to configure defaults', () => {
      const crossOriginKeyboardDefaults = Cypress.Keyboard.defaults({
        keystrokeDelay: 60,
      })

      expect(crossOriginKeyboardDefaults).to.deep.include({
        keystrokeDelay: 60,
      })

      cy.get('[data-cy="text-input"]').type('foo')
      cy.get('[data-cy="text-input"]').should('have.value', 'foo')
    })
  })

  context('Screenshot', () => {
    it('allows a user to configure defaults', () => {
      const crossOriginScreenshotDefaults = Cypress.Screenshot.defaults({
        blackout: ['foo'],
        overwrite: true,
      })

      expect(crossOriginScreenshotDefaults).to.deep.include({
        blackout: ['foo'],
        overwrite: true,
      })

      Cypress.Screenshot.defaults({ blackout: [], overwrite: false })
    })
  })

  context('dom', () => {
    it('provides a sanity check that the dom API exists on Cypress.*', () => {
      expect(Cypress.dom.isAttached).to.be.a('function')
      cy.get('[data-cy="dom-check"]').should('exist')
    })
  })

  context('methods', () => {
    it('isCy()', () => {
      expect(Cypress.isCy(cy)).to.be.true
    })

    it('isBrowser()', () => {
      expect(Cypress.isBrowser(Cypress.browser.name)).to.equal(true)
    })

    it('log()', () => {
      const logs: Cypress.Log[] = []

      cy.on('log:added', (attrs, log: Cypress.Log) => {
        logs.push(log)
      })

      cy.then(() => {
        Cypress.log({
          name: 'log',
          message: 'test log',
        })
      })
      .then(() => {
        assertLogLength(logs, 1)
        expect(logs[0].get('name')).to.equal('log')
        expect(logs[0].get('message')).to.equal('test log')
      })
    })
  })
})
