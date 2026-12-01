// bench-tags: origin, files, timers, dom, typing
// THROWAWAY probe of the risky features; delete after verification.
import { ssoOrigin } from '../../support/urls'

const FEATURED = [1, 14, 27, 101, 233, 342, 518, 777]

describe('Risky feature probe', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.task('downloads:clear')
  })

  it('signs in through FernID with cy.origin', () => {
    cy.visit('/login?next=/account/orders')
    cy.getByTest('login-sso').click()
    cy.origin(ssoOrigin(), { args: { email: 'ava.thompson@example.com', password: 'Fernhill!2024' } }, ({ email, password }) => {
      cy.location('pathname').should('eq', '/authorize')
      cy.get('[data-test="sso-email"]').type(email)
      cy.get('[data-test="sso-password"]').type(password, { log: false })
      cy.get('[data-test="sso-submit"]').click()
    })
    cy.location('pathname').should('eq', '/account/orders')
    cy.getByTest('user-menu-name').should('have.text', 'Ava')
    cy.getByTest('account-order-row').should('have.length', 12)
    cy.getCookie('fh_session').should('exist')
  })

  it('shows FernID errors and cancels back to the app', () => {
    cy.visit('/login')
    cy.getByTest('login-sso').click()
    cy.origin(ssoOrigin(), () => {
      cy.get('[data-test="sso-email"]').type('ava.thompson@example.com')
      cy.get('[data-test="sso-password"]').type('wrong-password')
      cy.get('[data-test="sso-submit"]').click()
      cy.get('[data-test="sso-error"]').should('have.text', 'Incorrect email or password.')
      cy.get('[data-test="sso-cancel"]').click()
    })
    cy.location('pathname').should('eq', '/sso/callback')
    cy.getByTest('sso-callback-error').should('have.attr', 'data-kind', 'cancelled')
  })

  it('downloads export.json and reads it from the downloads folder', () => {
    cy.login('customer')
    cy.visit('/account/data')
    cy.getByTest('data-export-json').click()
    cy.readFile(`${Cypress.config('downloadsFolder')}/fernhill-export-1.json`).then((data) => {
      expect(data.user.email).to.eq('ava.thompson@example.com')
      expect(data.addresses).to.have.length(2)
      expect(data.orders).to.have.length(12)
    })
    cy.getByTest('data-export-orders').click()
    cy.task('csv:parse', { path: `${Cypress.config('downloadsFolder')}/fernhill-orders-1.csv` }).should('have.length', 12)
  })

  it('types card details into the same-origin payment iframe and places an order', () => {
    cy.login('customer')
    cy.seedCart([{ productId: 1, variantId: '1-s-slate', qty: 1 }])
    cy.visit('/checkout')
    cy.fixture('shipping-address').then((a) => {
      cy.getByTest('checkout-name').type(a.name)
      cy.getByTest('checkout-email').type(a.email)
      cy.getByTest('checkout-phone').type(a.phone)
      cy.getByTest('checkout-address1').type('1428 Ald')
      cy.getByTest('checkout-address-suggestion').first().click()
      cy.getByTest('checkout-city').should('have.value', 'Portland')
      cy.getByTest('checkout-state').should('have.value', 'OR')
      cy.getByTest('checkout-zip').should('have.value', '97205')
    })
    cy.getByTest('checkout-continue-shipping').click()
    cy.getByTest('checkout-shipping-method').filter('[data-id="express"]').check()
    cy.getByTest('checkout-continue-delivery').click()

    cy.intercept('POST', '/api/payments/tokenize').as('tokenize')
    cy.getByTest('checkout-payment-frame')
      .its('0.contentDocument.body')
      .should('not.be.empty')
      .then(cy.wrap)
      .within(() => {
        cy.get('[data-test="payment-card-number"]').type('4242 4242 4242 4242')
        cy.get('[data-test="payment-expiry"]').type('12/30')
        cy.get('[data-test="payment-cvc"]').type('123')
        cy.get('[data-test="payment-name"]').type('Ava Thompson')
        cy.get('[data-test="payment-submit"]').click()
      })
    cy.wait('@tokenize').its('response.body.token').should('eq', 'tok_visa')
    cy.getByTest('checkout-payment-status').should('contain.text', 'Visa ending in 4242')
    cy.getByTest('checkout-continue-payment').click()
    cy.intercept('POST', '/api/orders').as('order')
    cy.getByTest('checkout-place-order').click()
    cy.wait('@order').its('response.statusCode').should('eq', 201)
    cy.location('pathname').should('match', /^\/orders\/1501\/confirmation$/)
    cy.getByTest('confirmation-order-id').should('have.text', '1501')
    cy.getByTest('confirmation-total').should('have.text', '$204.98')
  })

  it('reorders featured products with HTML5 drag and drop', () => {
    cy.login('admin')
    cy.visit('/admin/featured')
    const dataTransfer = new DataTransfer()

    cy.getByTest('admin-featured-item').eq(0).trigger('dragstart', { dataTransfer })
    cy.getByTest('admin-featured-item').eq(2).trigger('drop', { dataTransfer })
    cy.getByTest('admin-featured-item')
      .then(($items) => Cypress._.map($items, (el) => Number(el.getAttribute('data-id'))))
      .should('deep.equal', [14, 27, 1, ...FEATURED.slice(3)])

    cy.getByTest('admin-featured-item').eq(7).focus().trigger('keydown', { key: 'ArrowUp', altKey: true })
    cy.getByTest('admin-featured-item').eq(6).should('have.attr', 'data-id', '777')

    cy.intercept('PUT', '/api/admin/featured').as('save')
    cy.getByTest('admin-featured-save').click()
    cy.wait('@save').its('request.body.ids').should('deep.equal', [14, 27, 1, 101, 233, 342, 777, 518])
  })

  it('uploads an avatar by dropping a file on the drop zone', () => {
    cy.login('customer')
    cy.visit('/account')
    cy.intercept('POST', '/api/me/avatar').as('upload')
    cy.getByTest('avatar-placeholder').should('be.visible')
    cy.getByTest('avatar-dropzone').selectFile('cypress/fixtures/avatar.png', { action: 'drag-drop' })
    cy.wait('@upload').then(({ request, response }) => {
      expect(request.headers['content-type']).to.eq('image/png')
      expect(response?.statusCode).to.eq(200)
    })
    cy.getByTest('avatar-preview').should('be.visible').and('have.attr', 'src').and('match', /^\/api\/avatars\/1\?v=/)

    cy.getByTest('avatar-dropzone').selectFile('cypress/fixtures/trail-notes.txt', { action: 'drag-drop' })
    cy.getByTest('avatar-error').should('have.text', 'Choose a PNG, JPEG, GIF or WebP image')
    cy.getByTest('avatar-input').selectFile({ contents: Cypress.Buffer.alloc(2.5 * 1024 * 1024), fileName: 'huge.png', mimeType: 'image/png' })
    cy.getByTest('avatar-error').should('have.text', 'Images must be 2 MB or smaller')
  })

  it('drives the 10 s notification poll and 4 s toasts with cy.clock', () => {
    cy.login('customer')
    cy.intercept('GET', '/api/notifications').as('poll')
    cy.clock()
    cy.visit('/')
    cy.wait('@poll')
    cy.getByTest('notifications-badge').should('have.text', '3')

    cy.request('POST', '/api/test/notifications', { to: 'ava.thompson@example.com', title: 'Your Cascade Crest tent shipped' })
    cy.tick(9999)
    cy.get('@poll.all').should('have.length', 1)
    cy.tick(1)
    cy.wait('@poll')
    cy.getByTest('notifications-badge').should('have.text', '4')

    cy.get('[data-test="home-featured-grid"] [data-test="product-card"][data-id="1"] [data-test="product-card-add"]').click()
    cy.getByTest('toast').should('have.length', 1)
    cy.tick(3999)
    cy.getByTest('toast').should('have.length', 1)
    cy.tick(1)
    cy.getByTest('toast').should('not.exist')

    cy.getByTest('user-menu-toggle').click()
    cy.getByTest('user-menu-logout').click()
    cy.getByTest('header-login').should('be.visible')
    cy.tick(30000)
    cy.get('@poll.all').should('have.length', 2)
  })
})
