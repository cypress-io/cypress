// bench-tags: request, intercept, navigation, dom
import users from '../../fixtures/users.json'
import accounts from '../../fixtures/auth-accounts.json'

const ava = users.customer
const liam = users.secondCustomer
const morgan = users.admin
const DAY_S = 24 * 60 * 60

// fh_session is `<base64url JSON payload>.<base64url HMAC>`.
const decodePayload = (value: string) => JSON.parse(atob(value.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')))
const encodePayload = (data: object) => btoa(JSON.stringify(data)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')

describe('Session and auth API', () => {
  beforeEach(() => {
    cy.resetDb()
  })

  it('caches the login session and restores it without signing in again', () => {
    cy.login('secondCustomer')
    cy.visit('/account')
    cy.getByTest('account-email').should('have.text', liam.email)

    // Five failed attempts lock Liam's password sign-in, so a fresh login would get 423.
    accounts.wrongPasswords.forEach((password, attempt) => {
      cy.request({ method: 'POST', url: '/api/auth/login', body: { email: liam.email, password }, failOnStatusCode: false })
        .its('status')
        .should('eq', attempt < 4 ? 401 : 423)
    })
    cy.request({ method: 'POST', url: '/api/auth/login', body: { email: liam.email, password: liam.password }, failOnStatusCode: false })
      .its('status')
      .should('eq', 423)

    cy.clearCookies()
    cy.getCookie('fh_session').should('equal', null)

    cy.login('secondCustomer')
    cy.visit('/account')
    cy.getByTest('account-email').should('have.text', liam.email)
    cy.getByTest('user-menu-name').should('have.text', 'Liam')

    // Unlock Liam again so later specs on this backend can sign in.
    cy.resetDb()
  })

  it('renders the account page from the /api/auth/me response', () => {
    cy.login()
    cy.intercept('GET', '/api/auth/me').as('me')
    cy.visit('/account')

    cy.wait('@me').then(({ response }) => {
      expect(response?.statusCode).to.equal(200)
      expect(response?.headers['cache-control']).to.equal('no-store')

      const user = response?.body.user

      expect(user).to.include({ id: ava.id, name: ava.name, email: ava.email, role: 'customer' })
      expect(user).not.to.have.property('password')

      cy.getByTest('account-email').should('have.text', user.email)
      cy.getByTest('profile-name').should('have.value', user.name)
      cy.getByTest('profile-email').should('have.value', user.email).and('have.attr', 'readonly')
      cy.getByTest('profile-phone').should('have.value', user.phone)
      cy.getByTest('profile-bio').should('have.value', user.bio)
      cy.getByTest('profile-bio-count').should('have.text', `${user.bio.length}/280`)
      cy.getByTest('profile-newsletter').should(user.newsletter ? 'be.checked' : 'not.be.checked')
      cy.getByTest('avatar-placeholder').should('have.text', 'AT')
      cy.getByTest('user-menu-name').should('have.text', user.name.split(' ')[0])
    })
  })

  it('shows the back-office link to an admin but not to a customer', () => {
    cy.login('admin')
    cy.visit('/')
    cy.getByTest('user-menu-name').should('have.text', 'Morgan')
    cy.getByTest('user-menu-toggle').click()
    cy.getByTest('user-menu').within(() => {
      cy.getByTest('user-menu-email').should('have.text', morgan.email)
      cy.getByTest('user-menu-admin').should('have.attr', 'href', '/admin').click()
    })
    cy.location('pathname').should('eq', '/admin')
    cy.getByTest('admin-dashboard').should('be.visible')

    cy.login('customer')
    cy.visit('/')
    cy.getByTest('user-menu-toggle').click()
    cy.getByTest('user-menu').within(() => {
      cy.getByTest('user-menu-email').should('have.text', ava.email)
      cy.getByTest('user-menu-account').should('be.visible')
      cy.getByTest('user-menu-admin').should('not.exist')
    })

    cy.visit('/admin')
    cy.getByTest('forbidden').should('contain.text', 'You don\'t have access to this page')
    cy.title().should('eq', 'Access denied · Fernhill Outfitters')
  })

  it('redirects a protected route to /login?next= without a session', () => {
    cy.visit('/admin/orders')
    cy.location('pathname').should('eq', '/login')
    cy.location('search').should('eq', '?next=%2Fadmin%2Forders')

    cy.visit('/account/orders/1497')
    cy.location('pathname').should('eq', '/login')
    cy.location('search').should('eq', '?next=%2Faccount%2Forders%2F1497')
    cy.getByTest('login-page').should('be.visible')
    cy.title().should('eq', 'Sign in · Fernhill Outfitters')

    cy.getByTest('login-email').type(ava.email)
    cy.getByTest('login-password').type(ava.password, { log: false })
    cy.getByTest('login-submit').click()

    cy.location('pathname').should('eq', '/account/orders/1497')
    cy.getByTest('order-detail-id').should('have.text', '1497')
    cy.getByTest('order-detail-total').should('have.text', '$1,031.94')
  })

  it('sets the fh_session cookie as HttpOnly, SameSite=Lax and valid for 30 days', () => {
    cy.login()
    cy.visit('/')
    cy.getByTest('user-menu-name').should('have.text', 'Ava')

    cy.getCookie('fh_session').then((cookie) => {
      const nowS = Date.now() / 1000

      expect(cookie, 'fh_session').to.not.equal(null)
      expect(cookie!.httpOnly, 'httpOnly').to.equal(true)
      expect(cookie!.secure, 'secure').to.equal(false)
      expect(cookie!.sameSite, 'sameSite').to.equal('lax')
      expect(cookie!.path, 'path').to.equal('/')
      expect(cookie!.domain, 'domain').to.equal('localhost')
      // cy.login caches the session, so the cookie may have been issued earlier in the run.
      expect(cookie!.expiry, 'expiry').to.be.within(nowS + 29 * DAY_S, nowS + 30 * DAY_S + 60)
      expect(decodePayload(cookie!.value), 'payload').to.deep.equal({ uid: ava.id, role: 'customer' })
    })

    // HttpOnly keeps it away from page scripts.
    cy.document().its('cookie').should('not.contain', 'fh_session')
  })

  it('signs the user out when the cookies are cleared', () => {
    cy.login()
    cy.visit('/account')
    cy.getByTest('account-email').should('have.text', ava.email)

    cy.clearCookies()
    cy.getCookie('fh_session').should('equal', null)
    cy.reload()

    cy.location('pathname').should('eq', '/login')
    cy.location('search').should('eq', '?next=%2Faccount')
    cy.getByTest('header-login').should('be.visible')
    cy.getByTest('user-menu-toggle').should('not.exist')
  })

  it('answers GET /api/auth/me with 200 for a session cookie and 401 without one', () => {
    cy.request({ url: '/api/auth/me', failOnStatusCode: false }).then((res) => {
      expect(res.status).to.equal(401)
      expect(res.body).to.deep.equal({ error: 'Not signed in' })
    })

    cy.login()
    cy.request('/api/auth/me').then((res) => {
      expect(res.status).to.equal(200)
      expect(res.headers['cache-control']).to.equal('no-store')
      expect(res.body.user).to.include({ id: ava.id, email: ava.email, role: 'customer' })
    })

    // A payload edited to claim the admin role no longer matches its signature.
    cy.getCookie('fh_session').then((cookie) => {
      const signature = cookie!.value.split('.')[1]

      cy.setCookie('fh_session', `${encodePayload({ uid: ava.id, role: 'admin' })}.${signature}`, { httpOnly: true, sameSite: 'lax' })
    })
    cy.request({ url: '/api/auth/me', failOnStatusCode: false }).its('status').should('eq', 401)
    cy.request({ url: '/api/admin/stats?range=7d', failOnStatusCode: false }).its('status').should('eq', 401)
  })
})
