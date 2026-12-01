// bench-tags: origin, typing, navigation, intercept
import { ssoOrigin } from '../../support/urls'
import users from '../../fixtures/users.json'
import accounts from '../../fixtures/auth-accounts.json'

const ava = users.customer
const DAY_S = 24 * 60 * 60

describe('FernID single sign-on', () => {
  beforeEach(() => {
    // FernID refuses locked accounts, so start from the seed.
    cy.resetDb()
    cy.intercept('POST', '/api/auth/sso').as('ssoExchange')
  })

  it('signs in with FernID and returns to the app', () => {
    cy.visit('/login?next=%2Faccount')
    cy.getByTest('login-sso').should('have.text', 'Sign in with FernID').click()

    const args = { email: ava.email, password: ava.password, redirectUri: `${Cypress.config('baseUrl')}/sso/callback` }

    cy.origin(ssoOrigin(), { args }, ({ email, password, redirectUri }) => {
      cy.location('pathname').should('eq', '/authorize')
      cy.location('search').then((search) => {
        const params = new URLSearchParams(search)

        expect(params.get('client_id'), 'client_id').to.equal('fernhill')
        expect(params.get('redirect_uri'), 'redirect_uri').to.equal(redirectUri)
        expect(params.get('state'), 'state').to.match(/^[0-9a-f]{32}$/)
      })
      cy.title().should('eq', 'Sign in · FernID')

      cy.get('[data-test="sso-email"]').type(email)
      cy.get('[data-test="sso-password"]').type(password, { log: false })
      cy.get('[data-test="sso-submit"]').click()
    })

    cy.wait('@ssoExchange').its('response.statusCode').should('eq', 200)
    cy.location('pathname').should('eq', '/account')
    cy.getByTest('toast-message').should('have.text', 'Signed in with FernID as Ava Thompson')
    cy.getByTest('account-email').should('have.text', ava.email)
    cy.window().its('sessionStorage').invoke('getItem', 'fh_sso_state').should('equal', null)
  })

  it('shows sso-error inside FernID for a wrong password', () => {
    cy.visit('/login')
    cy.getByTest('login-sso').click()

    cy.origin(ssoOrigin(), { args: { email: ava.email, password: accounts.wrongPasswords[1] } }, ({ email, password }) => {
      cy.get('[data-test="sso-email"]').type(email)
      cy.get('[data-test="sso-password"]').type(password)
      cy.get('[data-test="sso-submit"]').click()

      cy.get('[data-test="sso-error"]')
        .should('have.text', 'Incorrect email or password.')
        .and('have.attr', 'role', 'alert')
      cy.location('pathname').should('eq', '/authorize')
      cy.title().should('eq', 'Sign in · FernID')
      cy.get('[data-test="sso-email"]').should('have.value', email)
      cy.get('[data-test="sso-password"]').should('have.value', '')
      // The re-rendered form still carries the request, so the user can try again.
      cy.get('input[name="state"]').invoke('val').should('match', /^[0-9a-f]{32}$/)
    })

    // FernID failures don't count towards the Fernhill lockout.
    cy.request('/api/test/state').its('body.lockedAccounts').should('deep.equal', [])
    cy.get('@ssoExchange.all').should('have.length', 0)
  })

  it('returns with an access_denied message when FernID sign-in is cancelled', () => {
    cy.visit('/login')
    cy.getByTest('login-sso').click()

    cy.origin(ssoOrigin(), () => {
      cy.get('[data-test="sso-cancel"]').should('have.text', 'Cancel').click()
    })

    cy.location('pathname').should('eq', '/sso/callback')
    cy.location('search').should('match', /^\?error=access_denied&state=[0-9a-f]{32}$/)
    cy.getByTest('sso-callback-error')
      .should('have.attr', 'data-kind', 'cancelled')
      .and('have.text', 'Sign-in with FernID was cancelled.')
    cy.title().should('eq', 'Signing in · Fernhill Outfitters')
    cy.window().its('sessionStorage').invoke('getItem', 'fh_sso_state').should('equal', null)
    cy.getByTest('header-login').should('be.visible')
    cy.get('@ssoExchange.all').should('have.length', 0)

    cy.getByTest('sso-callback-retry').click()
    cy.location('pathname').should('eq', '/login')
    cy.getByTest('login-page').should('be.visible')
  })

  it('rejects a sign-in whose state was tampered with', () => {
    const forgedState = accounts.forgedSsoState

    cy.visit('/login')
    cy.getByTest('login-sso').click()

    cy.origin(ssoOrigin(), { args: { email: ava.email, password: ava.password, forgedState } }, ({ email, password, forgedState }) => {
      cy.get('input[name="state"]').invoke('val', forgedState)
      cy.get('[data-test="sso-email"]').type(email)
      cy.get('[data-test="sso-password"]').type(password, { log: false })
      cy.get('[data-test="sso-submit"]').click()
    })

    cy.location('pathname').should('eq', '/sso/callback')
    cy.location('search').should('match', new RegExp(`^\\?code=[^&]+&state=${forgedState}$`))
    cy.getByTest('sso-callback-error')
      .should('have.attr', 'data-kind', 'state')
      .and('have.text', 'We couldn\'t verify this sign-in request. Please try again.')
    cy.window().its('sessionStorage').invoke('getItem', 'fh_sso_state')
      .should('match', /^[0-9a-f]{32}$/)
      .and('not.equal', forgedState)

    // The code is never exchanged, so no session exists.
    cy.get('@ssoExchange.all').should('have.length', 0)
    cy.request({ url: '/api/auth/me', failOnStatusCode: false }).its('status').should('eq', 401)
    cy.getByTest('header-login').should('be.visible')
  })

  it('lets a FernID user open checkout', () => {
    cy.seedCart([{ productId: 1, variantId: '1-s-slate', qty: 1 }])
    cy.visit('/checkout')
    cy.location('pathname').should('eq', '/login')
    cy.location('search').should('eq', '?next=%2Fcheckout')
    cy.getByTest('login-sso').click()

    cy.origin(ssoOrigin(), { args: { email: ava.email, password: ava.password } }, ({ email, password }) => {
      cy.get('[data-test="sso-email"]').type(email)
      cy.get('[data-test="sso-password"]').type(password, { log: false })
      cy.get('[data-test="sso-submit"]').click()
    })

    cy.wait('@ssoExchange').its('response.statusCode').should('eq', 200)
    cy.location('pathname').should('eq', '/checkout')
    cy.title().should('eq', 'Checkout: Shipping · Fernhill Outfitters')
    cy.get('[data-test="checkout-step"][data-id="shipping"]')
      .should('have.attr', 'aria-current', 'step')
      .and('have.attr', 'data-state', 'current')
    cy.getByTest('checkout-summary-line').should('have.length', 1).and('have.attr', 'data-id', '1-s-slate')
    cy.getByTest('checkout-summary-total').should('have.text', '$189.99')
    cy.getByTest('checkout-saved-address').find('option').should('have.length', 3)

    // FernID sessions are always remembered for 30 days.
    cy.getCookie('fh_session').then((cookie) => {
      const nowS = Date.now() / 1000

      expect(cookie, 'fh_session').to.not.equal(null)
      expect(cookie!.expiry, 'expiry').to.be.within(nowS + 30 * DAY_S - 120, nowS + 30 * DAY_S + 120)
    })
  })
})
