describe('experimental driver: cy.env() in a cross-origin AUT', () => {
  it('reads environment variables after navigating to another origin', () => {
    cy.visit('/fixtures/primary-origin.html')
    cy.get('[data-cy="cookie-login-alias"]').click()
    cy.url().should('include', 'www.foobar.com')

    cy.env(['CY_ENV_FOO']).then(({ CY_ENV_FOO }) => {
      expect(CY_ENV_FOO).to.equal('foo')
    })
  })
})

// Ports of e2e/origin/config_env_expose.cy.ts. Without cy.origin the spec's Cypress instance runs the commands on the
// cross-origin page, so there's no spec bridge to sync values to or from. Left out, since each checks that sync:
// the tests that a serializable value is synced again after the spec bridge exists, or outwards synchronously or
// when undefined; that changes persist in, are overwritten in, or are not synced from the spec bridge after its
// callback ends; and the unserializable tests other than 'does not overwrite unserializable values in the primary
// when none exist in the secondary'.
const FN_NAMES = ['config', 'expose']

FN_NAMES.forEach((fnName) => {
  describe(`experimental driver: Cypress.${fnName}() in a cross-origin AUT`, { browser: '!webkit' }, () => {
    const USED_KEYS = {
      foo: 'cy-origin-foo',
      bar: 'cy-origin-bar',
      unserializable: 'cy-origin-unserializable',
      error: 'cy-origin-error',
    }

    beforeEach(() => {
      cy.visit('/fixtures/primary-origin.html')
      cy.get('a[data-cy="cross-origin-secondary-link"]').click()
      cy.location('host').should('equal', 'www.foobar.com:3500')
    })

    afterEach(() => {
      window.top!.__cySkipValidateConfig = true
    })

    if (fnName === 'config') {
      // eslint-disable-next-line mocha/no-conditional-tests -- read-only values exist only for Cypress.config(), not Cypress.expose()
      it(`throws if mutating read-only config values with Cypress.config()`, (done) => {
        window.top!.__cySkipValidateConfig = false
        cy.on('fail', (err) => {
          expect(err.message).to.include('`Cypress.config()` can never override `chromeWebSecurity` because it is a read-only configuration option.')
          done()
        })

        cy.then(() => {
          // @ts-expect-error - deliberately sets read-only config to assert it throws
          Cypress.config('chromeWebSecurity', false)
        })
      })
    }

    context('serializable', () => {
      it(`syncs initial Cypress.${fnName}() from the primary origin to the secondary (synchronously)`, () => {
        Cypress[fnName](USED_KEYS.foo, 'bar')
        cy.get('[data-cy="dom-check"]').then(() => {
          expect(Cypress[fnName](USED_KEYS.foo)).to.equal('bar')
        })
      })

      it(`syncs serializable Cypress.${fnName}() values outwards from secondary (commands/async)`, () => {
        cy.get('[data-cy="dom-check"]').then(() => {
          Cypress[fnName](USED_KEYS.bar, 'quux')
        })

        cy.then(() => {
          expect(Cypress[fnName](USED_KEYS.bar)).to.equal('quux')
        })
      })
    })

    context('unserializable', () => {
      const unserializableFunc = () => undefined

      it('does not overwrite unserializable values in the primary when none exist in the secondary', () => {
        Cypress[fnName](USED_KEYS.unserializable, unserializableFunc)
        cy.get('[data-cy="dom-check"]').then(() => {
          expect(Cypress[fnName](USED_KEYS.unserializable)).to.equal(unserializableFunc)
        })
      })
    })

    context('structuredClone()', () => {
      it('uses ponyfilled or native structuredClone that can serialize Error objects in config', () => {
        const error = new Error('error')

        Cypress[fnName](USED_KEYS.error, error)
        cy.get('[data-cy="dom-check"]').then(() => {
          expect(Cypress[fnName](USED_KEYS.error)).to.equal(error)
        })
      })
    })
  })
})
