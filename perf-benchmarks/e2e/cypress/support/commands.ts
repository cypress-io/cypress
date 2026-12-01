import users from '../fixtures/users.json'

const CART_KEY = 'fh_cart'

Cypress.Commands.add('login', (role: FernhillRole = 'customer') => {
  const user = users[role]

  if (!user) throw new Error(`Unknown role "${role}". Use one of: ${Object.keys(users).join(', ')}`)

  cy.session(['fernhill-login', role, Cypress.config('baseUrl')], () => {
    cy.request('POST', '/api/auth/login', { email: user.email, password: user.password, remember: true })
      .its('status')
      .should('eq', 200)
  }, {
    cacheAcrossSpecs: true,
    validate () {
      cy.request('/api/auth/me').its('body.user.email').should('eq', user.email)
    },
  })

  return cy.wrap(null, { log: false })
})

Cypress.Commands.add('resetDb', () => {
  return cy.task('db:reset', null, { log: false })
})

// The spec iframe is served from the app origin (baseUrl), so its localStorage
// is the app's. cy.visit afterwards loads the app with these lines in the cart.
Cypress.Commands.add('seedCart', (lines: FernhillCartLine[]) => {
  Cypress.log({ name: 'seedCart', message: `${lines.length} line${lines.length === 1 ? '' : 's'}`, consoleProps: () => ({ lines }) })

  return cy.wrap(null, { log: false }).then(() => {
    window.localStorage.setItem(CART_KEY, JSON.stringify(lines))

    return null
  })
})

Cypress.Commands.add('getByTest', { prevSubject: ['optional', 'element'] }, (subject, id, options = {}) => {
  const selector = `[data-test="${id}"]`

  return subject ? cy.wrap(subject, { log: false }).find(selector, options) : cy.get(selector, options)
})

export {}
