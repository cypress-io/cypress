// bench-tags: typing, request, intercept, navigation
import accounts from '../../fixtures/auth-accounts.json'
import type { OutboxEmail } from '../../../shared/node-helpers'

// Sofia's password changes in this spec. She is not one of the cy.login roles,
// so other specs' sign-ins are unaffected, and every test starts from the seed.
const sofia = accounts.passwordReset

// Asks for a reset through the API and yields the link from the email it sends.
function requestResetLink (email: string): Cypress.Chainable<string> {
  cy.request('POST', '/api/auth/forgot', { email }).its('status').should('eq', 202)

  return cy.task<OutboxEmail | null>('outbox:latest', { to: email }).then((message) => {
    expect(message, `reset email to ${email}`).to.not.equal(null)

    return message!.links[0]
  })
}

describe('Password reset', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.intercept('POST', '/api/auth/forgot').as('forgot')
    cy.intercept('POST', '/api/auth/reset').as('reset')
  })

  it('confirms a reset request without revealing whether the account exists', () => {
    cy.visit('/login')
    cy.getByTest('login-forgot').click()
    cy.location('pathname').should('eq', '/forgot-password')
    cy.title().should('eq', 'Forgot password · Fernhill Outfitters')

    cy.getByTest('forgot-email').type(sofia.email)
    cy.getByTest('forgot-submit').click()
    cy.wait('@forgot').then(({ request, response }) => {
      expect(request.body).to.deep.equal({ email: sofia.email })
      expect(response?.statusCode).to.equal(202)
    })
    cy.getByTest('forgot-success').should('have.text', `If an account exists for ${sofia.email}, we've sent a link to reset your password. It expires in 1 hour.`)
    cy.getByTest('forgot-form').should('not.exist')

    // An unknown address gets the same answer, and no email is sent.
    cy.reload()
    cy.getByTest('forgot-email').type(accounts.unknownEmail)
    cy.getByTest('forgot-submit').click()
    cy.wait('@forgot').its('response.statusCode').should('eq', 202)
    cy.getByTest('forgot-success').should('have.text', `If an account exists for ${accounts.unknownEmail}, we've sent a link to reset your password. It expires in 1 hour.`)
    cy.task('outbox:latest', { to: accounts.unknownEmail }).should('equal', null)

    cy.getByTest('forgot-back').click()
    cy.location('pathname').should('eq', '/login')
  })

  it('emails a reset link for a registered address', () => {
    cy.visit('/forgot-password')
    cy.getByTest('forgot-email').type(sofia.email)
    cy.getByTest('forgot-submit').click()
    cy.wait('@forgot')
    cy.getByTest('forgot-success').should('be.visible')

    cy.task<OutboxEmail | null>('outbox:latest', { to: sofia.email }).then((message) => {
      expect(message, 'reset email').to.not.equal(null)
      expect(message!.to).to.equal(sofia.email)
      expect(message!.subject).to.equal('Reset your Fernhill password')
      expect(message!.links).to.have.length(1)
      expect(message!.links[0]).to.match(new RegExp(`^${Cypress.config('baseUrl')}/reset-password\\?token=[0-9a-f]{40}$`))
      expect(message!.text).to.include('Hi Sofia,')
      expect(message!.text).to.include(message!.links[0])
      expect(message!.text).to.include('This link expires in 1 hour.')
    })
  })

  it('follows the emailed link, sets a new password and signs in with it', () => {
    requestResetLink(sofia.email).then((link) => cy.visit(link))

    cy.title().should('eq', 'Choose a new password · Fernhill Outfitters')
    cy.getByTest('reset-password').type(sofia.newPassword)
    cy.getByTest('reset-confirm').type(sofia.newPassword)
    cy.getByTest('reset-submit').click()

    cy.wait('@reset').then(({ request, response }) => {
      expect(response?.statusCode).to.equal(200)
      expect(request.body.password).to.equal(sofia.newPassword)
      expect(request.body.token).to.match(/^[0-9a-f]{40}$/)
    })
    cy.getByTest('reset-success').should('contain.text', 'Your password has been changed.')

    // The old password stops working at once.
    cy.request({ method: 'POST', url: '/api/auth/login', body: { email: sofia.email, password: sofia.password }, failOnStatusCode: false })
      .its('status')
      .should('eq', 401)

    cy.intercept('POST', '/api/auth/login').as('login')
    cy.getByTest('reset-login').click()
    cy.location('pathname').should('eq', '/login')
    cy.getByTest('login-email').type(sofia.email)
    cy.getByTest('login-password').type(sofia.newPassword)
    cy.getByTest('login-submit').click()

    cy.wait('@login').its('response.statusCode').should('eq', 200)
    cy.location('pathname').should('eq', '/account')
    cy.getByTest('toast-message').should('have.text', 'Welcome back, Sofia!')
    cy.getByTest('account-email').should('have.text', sofia.email)
  })

  it('rejects a reset link that has already been used', () => {
    requestResetLink(sofia.email).then((link) => {
      const token = new URL(link).searchParams.get('token')

      cy.request('POST', '/api/auth/reset', { token, password: sofia.newPassword }).its('body').should('deep.equal', { ok: true })
      cy.visit(link)
    })

    cy.getByTest('reset-form').should('be.visible')
    cy.getByTest('reset-error').should('not.exist')
    cy.getByTest('reset-password').type(sofia.laterPassword)
    cy.getByTest('reset-confirm').type(sofia.laterPassword)
    cy.getByTest('reset-submit').click()

    cy.wait('@reset').its('response.statusCode').should('eq', 400)
    cy.getByTest('reset-error').should('contain.text', 'This reset link is invalid or has already been used.')
    cy.getByTest('reset-success').should('not.exist')

    cy.getByTest('reset-request-new').click()
    cy.location('pathname').should('eq', '/forgot-password')
    cy.getByTest('forgot-form').should('be.visible')
  })

  it('requires matching passwords before sending the reset', () => {
    requestResetLink(sofia.email).then((link) => cy.visit(link))

    cy.getByTest('reset-submit').click()
    cy.getByTest('reset-error-password').should('have.text', 'Use at least 8 characters')
    cy.getByTest('reset-error-confirm').should('have.text', 'Re-enter your new password')

    cy.getByTest('reset-password').type(sofia.newPassword)
    cy.getByTest('reset-confirm').type(sofia.mismatchedConfirm)
    cy.getByTest('reset-submit').click()
    cy.getByTest('reset-error-password').should('not.exist')
    cy.getByTest('reset-error-confirm').should('have.text', 'Passwords don\'t match')
    cy.getByTest('reset-confirm').should('have.attr', 'aria-invalid', 'true')
    cy.get('@reset.all').should('have.length', 0)

    cy.getByTest('reset-confirm').clear().type(sofia.newPassword)
    cy.getByTest('reset-submit').click()
    cy.wait('@reset').its('response.statusCode').should('eq', 200)
    cy.getByTest('reset-success').should('be.visible')
    cy.getByTest('reset-error-confirm').should('not.exist')
  })
})
