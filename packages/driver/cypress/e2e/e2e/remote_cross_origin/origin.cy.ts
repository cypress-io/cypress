import { ORIGIN_UNAVAILABLE } from './origin_unavailable'

// Left out, since each checks how cy.origin() creates, reuses or talks to a spec bridge, and without cy.origin there
// is none: 'successfully visits after creating 30 spec bridges', the google subdomain tests (which read
// window.Cypress in the AUT, covered by 'does not set up window.Cypress in the cross-origin page' below), 'keeps
// viewport config overrides in sync inside a reused spec bridge', 'ensure that visiting a cross origin page with a
// cy.origin command with no cy commands may cause subsequent tests to hang.', 'data argument', and the 'errors'
// tests that propagate what the callback throws or check its args.
describe('experimental driver: cy.origin', { browser: '!webkit' }, () => {
  it('fails with the experimental driver error', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal(ORIGIN_UNAVAILABLE)
      done()
    })

    cy.visit('/fixtures/primary-origin.html')
    cy.origin('http://www.foobar.com:3500', () => {
      cy.get('[data-cy="dom-check"]')
    })
  })

  // the proxy re-encodes the page, its injection included, in the page's own charset
  it('controls a cross-origin page served in a charset other than UTF-8', () => {
    cy.intercept('http://www.foobar.com:3500/fixtures/latin1.html', {
      headers: { 'content-type': 'text/html; charset=iso-8859-1' },
      body: '<html><head><title>Account</title></head><body><p data-cy="latin1-page">Signed in</p></body></html>',
    })

    cy.visit('/fixtures/primary-origin.html')
    cy.visit('http://www.foobar.com:3500/fixtures/latin1.html')
    cy.get('[data-cy="latin1-page"]').should('have.text', 'Signed in')
    cy.evaluate(() => {
      document.cookie = 'csrf=tok_91c2; Path=/'
    })

    cy.evaluate(() => document.cookie).should('contain', 'csrf=tok_91c2')
  })

  it('passes viewportWidth/Height state to the secondary origin', () => {
    cy.viewport(320, 480)

    cy.visit('/fixtures/primary-origin.html')
    cy.get('a[data-cy="cross-origin-secondary-link"]').click()
    cy.location('host').should('equal', 'www.foobar.com:3500')

    cy.evaluate(() => [window.innerWidth, window.innerHeight]).should('deep.equal', [320, 480])
  })

  describe('async attach', () => {
    it('attaches to an origin at any time', () => {
      cy.visit('/fixtures/auth/index.html')
      // Visit a cross origin page
      cy.visit('http://www.idp.com:3500/fixtures/auth/index.html')
      // execute a command that doesn't touch the AUT while the AUT is cross origin
      cy.log('This command runs in the primary origin while the AUT is cross origin.')
      cy.get('[data-cy="login-idp"]')
    })

    it('runs onLoad when visiting a cross origin page', () => {
      cy.visit('/fixtures/auth/index.html')
      cy.visit('http://www.idp.com:3500/fixtures/auth/index.html', {
        onLoad: (win) => {
          win.document.body.dataset.loaded = 'onLoad'
        },
      })

      cy.get('body').should('have.attr', 'data-loaded', 'onLoad')
    })

    it('runs onBeforeLoad when visiting a cross origin page', () => {
      cy.visit('/fixtures/primary-origin.html')
      cy.visit('http://www.foobar.com:3500/fixtures/secondary-origin.html', {
        onBeforeLoad: (win) => {
          Reflect.set(win, 'testSecondaryWindowBeforeLoad', true)
        },
      })

      cy.get('[data-cy="window-before-load"]').should('have.text', 'Window Before Load Called')
    })
  })

  context('withBeforeEach', () => {
    beforeEach(() => {
      cy.visit('/fixtures/primary-origin.html')
      cy.get('a[data-cy="cross-origin-secondary-link"]').click()
    })

    it('runs commands in secondary origin', () => {
      cy
      .get('[data-cy="dom-check"]')
      .its('textContent')
      .should('equal', 'From a secondary origin')

      cy.log('after cy.origin')
    })

    it('handles querying nested elements', () => {
      cy
      .get('form button')
      .its('textContent')
      .should('equal', 'Submit')

      cy.log('after cy.origin')
    })

    it('does not set up window.Cypress in the cross-origin page', () => {
      cy.get('[data-cy="dom-check"]').should('exist')
      cy.get('[data-cy="cypress-check"]').should('have.text', '')
      cy.evaluate(() => typeof Reflect.get(window, 'Cypress')).should('equal', 'undefined')
    })

    describe('errors', () => {
      it('receives command failures from the secondary origin', (done) => {
        const timeout = 50

        cy.on('fail', (err) => {
          expect(err.message).to.include(`Timed out retrying after ${timeout}ms: Expected to find element: \`#doesnt-exist\`, but never found it`)
          //  make sure that the cross-origin failures do NOT show up as spec failures or AUT failures
          expect(err.message).not.to.include(`The following error originated from your test code, not from Cypress`)
          expect(err.message).not.to.include(`The following error originated from your application code, not from Cypress`)
          done()
        })

        cy.get('#doesnt-exist', {
          timeout,
        })
      })

      it('receives command failures from the secondary origin with the default timeout', { defaultCommandTimeout: 50 }, (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include(`Timed out retrying after 50ms: Expected to find element: \`#doesnt-exist\`, but never found it`)
          //  make sure that the cross-origin failures do NOT show up as spec failures or AUT failures
          expect(err.message).not.to.include(`The following error originated from your test code, not from Cypress`)
          expect(err.message).not.to.include(`The following error originated from your application code, not from Cypress`)
          done()
        })

        cy.get('#doesnt-exist')
      })
    })
  })
})
