// bench-tags: typing, intercept, navigation, dom
import users from '../../fixtures/users.json'
import accounts from '../../fixtures/auth-accounts.json'

const ava = users.customer
const zara = accounts.lockout
const THIRTY_DAYS_S = 30 * 24 * 60 * 60
const LOCKED_MESSAGE = 'Too many failed sign-in attempts. This account is locked. Reset your password to unlock it.'

describe('Sign in page', () => {
  beforeEach(() => {
    // Failed sign-ins count towards the lockout, so every test starts from the seed.
    cy.resetDb()
    cy.intercept('POST', '/api/auth/login').as('login')
  })

  it('signs in with valid credentials and lands on the account page', () => {
    cy.visit('/login')
    cy.title().should('eq', 'Sign in · Fernhill Outfitters')

    cy.getByTest('login-email').type(ava.email)
    cy.getByTest('login-password').type(ava.password, { log: false })
    cy.getByTest('login-submit').click()

    cy.wait('@login').its('response.statusCode').should('eq', 200)
    cy.location('pathname').should('eq', '/account')
    cy.getByTest('toast-message').should('have.text', 'Welcome back, Ava!')
    cy.getByTest('account-email').should('have.text', ava.email)
    cy.getByTest('user-menu-name').should('have.text', 'Ava')
    cy.getByTest('header-login').should('not.exist')
  })

  it('shows an inline error for a wrong password', () => {
    cy.visit('/login')
    cy.getByTest('login-email').type(ava.email)
    cy.getByTest('login-password').type(accounts.wrongPasswords[0])
    cy.getByTest('login-submit').click()

    cy.wait('@login').its('response.statusCode').should('eq', 401)
    cy.getByTest('login-error')
      .should('have.attr', 'data-status', '401')
      .and('have.attr', 'role', 'alert')
      .and('have.text', 'Incorrect email or password.')
    cy.location('pathname').should('eq', '/login')
    cy.getByTest('login-email').should('have.value', ava.email)
    cy.getByTest('login-submit').should('be.enabled').and('have.text', 'Sign in')
    cy.getByTest('header-login').should('be.visible')
  })

  it('validates empty and malformed fields without sending a request', () => {
    cy.visit('/login')
    cy.getByTest('login-submit').click()

    cy.getByTest('login-error-email').should('have.text', 'Enter your email address')
    cy.getByTest('login-error-password').should('have.text', 'Enter your password')
    cy.getByTest('login-email').should('have.attr', 'aria-invalid', 'true')
    cy.getByTest('login-password').should('have.attr', 'aria-invalid', 'true')

    cy.getByTest('login-email').type('ava.thompson@example')
    cy.getByTest('login-submit').click()
    cy.getByTest('login-error-email').should('have.text', 'Enter a valid email address')

    cy.getByTest('login-email').type('.com')
    cy.getByTest('login-submit').click()
    cy.getByTest('login-error-email').should('not.exist')
    cy.getByTest('login-email').should('not.have.attr', 'aria-invalid')
    cy.getByTest('login-error-password').should('have.text', 'Enter your password')

    cy.get('@login.all').should('have.length', 0)
    cy.getByTest('login-error').should('not.exist')
  })

  it('remember me sets a persistent fh_session cookie, otherwise a session cookie', () => {
    cy.visit('/login')
    cy.getByTest('login-email').type(ava.email)
    cy.getByTest('login-password').type(ava.password, { log: false })
    cy.getByTest('login-remember').should('not.be.checked')
    cy.getByTest('login-submit').click()

    cy.wait('@login').its('request.body.remember').should('equal', false)
    cy.location('pathname').should('eq', '/account')
    cy.getCookie('fh_session').then((cookie) => {
      expect(cookie, 'fh_session').to.not.equal(null)
      expect(cookie!.httpOnly, 'httpOnly').to.equal(true)
      expect(cookie!.expiry, 'expiry of a session cookie').to.equal(undefined)
    })

    cy.clearCookies()
    cy.visit('/login')
    cy.getByTest('login-email').type(ava.email)
    cy.getByTest('login-password').type(ava.password, { log: false })
    cy.getByTest('login-remember').check().should('be.checked')
    cy.getByTest('login-submit').click()

    cy.wait('@login').its('request.body.remember').should('equal', true)
    cy.location('pathname').should('eq', '/account')
    cy.getCookie('fh_session').then((cookie) => {
      const nowS = Date.now() / 1000

      expect(cookie, 'fh_session').to.not.equal(null)
      expect(cookie!.expiry, 'expiry of a remembered cookie').to.be.within(nowS + THIRTY_DAYS_S - 120, nowS + THIRTY_DAYS_S + 120)
    })
  })

  it('shows and hides the password', () => {
    cy.visit('/login')
    cy.getByTest('login-password').type(ava.password, { log: false }).should('have.attr', 'type', 'password')

    cy.getByTest('login-toggle-password')
      .should('have.text', 'Show')
      .and('have.attr', 'aria-pressed', 'false')
      .click()
    cy.getByTest('login-password').should('have.attr', 'type', 'text').and('have.value', ava.password)
    cy.getByTest('login-toggle-password').should('have.text', 'Hide').and('have.attr', 'aria-pressed', 'true')

    cy.getByTest('login-toggle-password').click()
    cy.getByTest('login-password').should('have.attr', 'type', 'password').and('have.value', ava.password)
    cy.getByTest('login-toggle-password').should('have.text', 'Show').and('have.attr', 'aria-pressed', 'false')
  })

  it('returns to the ?next route after signing in', () => {
    cy.visit('/products/1')
    cy.getByTest('product-title').should('have.text', 'Summit Ridge Shell Jacket')
    cy.getByTest('review-login-prompt').should('be.visible')
    cy.getByTest('header-login').click()

    cy.location('pathname').should('eq', '/login')
    cy.location('search').should('eq', '?next=%2Fproducts%2F1')
    cy.getByTest('login-email').type(ava.email)
    cy.getByTest('login-password').type(ava.password, { log: false })
    cy.getByTest('login-submit').click()

    cy.wait('@login').its('response.statusCode').should('eq', 200)
    cy.location('pathname').should('eq', '/products/1')
    cy.getByTest('product-title').should('have.text', 'Summit Ridge Shell Jacket')
    cy.getByTest('review-form').should('be.visible')
    cy.getByTest('review-login-prompt').should('not.exist')
  })

  it('locks the account after 5 failed attempts', () => {
    cy.visit('/login')
    cy.getByTest('login-email').type(zara.email)

    accounts.wrongPasswords.slice(0, 4).forEach((password, attempt) => {
      cy.getByTest('login-password').clear().type(password)
      cy.getByTest('login-submit').click()
      cy.wait('@login').its('response.statusCode').should('eq', 401)
      cy.getByTest('login-error')
        .should('have.attr', 'data-status', '401')
        .and('have.text', 'Incorrect email or password.')
      cy.getByTest('login-locked-reset').should('not.exist')
      cy.log(`Failed attempt ${attempt + 1} of 5`)
    })

    cy.getByTest('login-password').clear().type(accounts.wrongPasswords[4])
    cy.getByTest('login-submit').click()
    cy.wait('@login').its('response.statusCode').should('eq', 423)
    cy.getByTest('login-error')
      .should('have.attr', 'data-status', '423')
      .and('contain.text', LOCKED_MESSAGE)
    cy.getByTest('login-locked-reset').should('have.attr', 'href', '/forgot-password')

    // Even the right password is refused once the account is locked.
    cy.getByTest('login-password').clear().type(zara.password, { log: false })
    cy.getByTest('login-submit').click()
    cy.wait('@login').its('response.statusCode').should('eq', 423)
    cy.location('pathname').should('eq', '/login')
    cy.request('/api/test/state').its('body.lockedAccounts').should('deep.equal', [zara.email])
  })

  it('signing out clears the session and the header', () => {
    cy.login()
    cy.intercept('POST', '/api/auth/logout').as('logout')
    cy.visit('/account')
    cy.getByTest('user-menu-name').should('have.text', 'Ava')
    cy.getByTest('notifications-bell').should('be.visible')

    cy.getByTest('user-menu-toggle').click()
    cy.getByTest('user-menu-logout').click()

    cy.wait('@logout').its('response.statusCode').should('eq', 204)
    cy.location('pathname').should('eq', '/')
    cy.getByTest('toast-message').should('have.text', 'You have been signed out')
    cy.getByTest('header-login').should('be.visible')
    cy.getByTest('user-menu-toggle').should('not.exist')
    cy.getByTest('notifications-bell').should('not.exist')
    cy.getCookie('fh_session').should('equal', null)

    cy.visit('/account')
    cy.location('pathname').should('eq', '/login')
    cy.location('search').should('eq', '?next=%2Faccount')
  })
})
