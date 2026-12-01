// bench-tags: request, intercept, navigation, dom, typing
import carts from '../../fixtures/checkout-carts.json'
import cards from '../../fixtures/payment-cards.json'
import home from '../../fixtures/shipping-address.json'
import users from '../../fixtures/users.json'
import { ORDERS, checkoutState, payWithCard, usd, visitCheckout } from './checkout-helpers'
import type { PaymentToken } from './checkout-helpers'

// After a reset the next order gets this id (CONTRACT.md §8).
const FIRST_NEW_ORDER_ID = 1501

/** Tokenizes a test card through the API, as the payment frame would. */
const tokenize = (card: { number: string, expiry: string, cvc: string, name: string }) => {
  return cy.request<PaymentToken>('POST', '/api/payments/tokenize', card).its('body')
}

describe('Checkout: API-seeded', () => {
  beforeEach(() => {
    // Orders, stock and the order id sequence change with every placed order.
    cy.resetDb()
    cy.login()
  })

  it('places an order straight from a seeded cart and session', () => {
    cy.seedCart(carts.jacket)
    cy.intercept(ORDERS).as('placeOrder')
    tokenize(cards.visa).then((payment) => {
      visitCheckout('/checkout/review', checkoutState(home, 'express', payment))
    })

    cy.title().should('eq', 'Checkout: Review · Fernhill Outfitters')
    cy.get('[data-test="checkout-step"][data-state="complete"]').should('have.length', 3)
    cy.getByTest('checkout-review-address').should('contain.text', '1428 Alder Street').and('contain.text', 'Portland, OR 97205')
    cy.getByTest('checkout-review-shipping-method').should('have.text', 'Express')
    cy.getByTest('checkout-review-payment').should('contain.text', 'Visa ending in 4242')
    cy.getByTest('checkout-summary-total').should('have.text', '$204.98')
    cy.getByTest('checkout-place-order').click()

    cy.wait('@placeOrder').then(({ request, response }) => {
      expect(request.body).to.deep.include({ lines: carts.jacket, shippingMethod: 'express', shippingAddress: home, paymentToken: 'tok_visa' })
      expect(response?.statusCode).to.eq(201)
      expect(response?.body).to.include({ id: FIRST_NEW_ORDER_ID, status: 'pending', total: 204.98 })
    })
    cy.location('pathname').should('eq', `/orders/${FIRST_NEW_ORDER_ID}/confirmation`)
    cy.getByTest('confirmation-total').should('have.text', '$204.98')
    cy.window().its('sessionStorage').invoke('getItem', 'fh_checkout').should('be.null')
  })

  it('shows the decline message when the order API is stubbed to 402', () => {
    cy.seedCart(carts.jacket)
    cy.intercept(ORDERS, { statusCode: 402, body: { error: 'Card declined' } }).as('placeOrder')
    tokenize(cards.visa).then((payment) => {
      visitCheckout('/checkout/review', checkoutState(home, 'express', payment))
    })

    cy.getByTest('checkout-place-order').click()
    cy.wait('@placeOrder').its('request.body.paymentToken').should('eq', 'tok_visa')

    cy.getByTest('checkout-error')
      .should('have.attr', 'data-status', '402')
      .and('contain.text', 'Your card was declined.')
    cy.getByTest('checkout-error-payment-link').should('have.attr', 'href', '/checkout/payment')
    cy.getByTest('checkout-place-order').should('be.enabled').and('have.text', 'Place order')
    cy.location('pathname').should('eq', '/checkout/review')
    cy.getByTest('header-cart-count').should('have.text', '1')

    // The stub answered, so the server never saw an order.
    cy.request('/api/me/orders').its('body.items.0.id').should('eq', 1497)
  })

  it('retries with a good card after the real API declines the first one', () => {
    cy.seedCart(carts.jacket)
    cy.intercept(ORDERS).as('placeOrder')
    tokenize(cards.declined).then((payment) => {
      expect(payment).to.deep.equal({ token: 'tok_decline', brand: 'Visa', last4: '0002' })
      visitCheckout('/checkout/review', checkoutState(home, 'standard', payment))
    })

    cy.getByTest('checkout-review-payment').should('contain.text', 'Visa ending in 0002')
    cy.getByTest('checkout-place-order').click()
    cy.wait('@placeOrder').its('response.statusCode').should('eq', 402)
    cy.getByTest('checkout-error').should('have.attr', 'data-status', '402')

    cy.getByTest('checkout-error-payment-link').click()
    cy.location('pathname').should('eq', '/checkout/payment')
    payWithCard(cards.visa)
    cy.getByTest('checkout-payment-status').should('have.text', 'Visa ending in 4242 is ready to use')
    cy.getByTest('checkout-continue-payment').click()

    cy.location('pathname').should('eq', '/checkout/review')
    cy.getByTest('checkout-review-payment').should('contain.text', 'Visa ending in 4242')
    cy.getByTest('checkout-error').should('not.exist')
    cy.getByTest('checkout-place-order').click()

    cy.wait('@placeOrder').then(({ request, response }) => {
      expect(request.body.paymentToken).to.eq('tok_visa')
      expect(response?.statusCode).to.eq(201)
    })
    // The declined attempt did not use up an order id.
    cy.location('pathname').should('eq', `/orders/${FIRST_NEW_ORDER_ID}/confirmation`)
    cy.getByTest('confirmation-payment').should('have.text', 'Visa ending in 4242')
  })

  it('charges the same total on the server as the review step shows', () => {
    cy.seedCart(carts.tripKit)
    cy.intercept(ORDERS).as('placeOrder')
    tokenize(cards.visa).then((payment) => {
      visitCheckout('/checkout/review', checkoutState(home, 'overnight', payment), 'SAVE10')
    })

    cy.getByTest('checkout-review-line').should('have.length', carts.tripKit.length)
    cy.getByTest('checkout-summary-discount').should('be.visible')

    cy.request('POST', '/api/cart/quote', { lines: carts.tripKit, promoCode: 'SAVE10', shippingMethod: 'overnight' }).its('body').then((quote) => {
      expect(quote).to.include({ subtotal: 299.96, discount: 30, shipping: 29.99, total: 299.95 })

      cy.getByTest('checkout-review-line').each(($line, i) => {
        expect($line.attr('data-id')).to.eq(quote.lines[i].variantId)
        cy.wrap($line).getByTest('checkout-review-line-total').should('have.text', usd(quote.lines[i].lineTotal))
      })
      cy.getByTest('checkout-summary-subtotal').should('have.text', usd(quote.subtotal))
      cy.getByTest('checkout-summary-discount').should('have.text', usd(quote.discount))
      cy.getByTest('checkout-summary-shipping').should('have.text', usd(quote.shipping))
      cy.getByTest('checkout-summary-total').should('have.text', usd(quote.total))

      cy.getByTest('checkout-place-order').click()
      cy.wait('@placeOrder').its('response.body.id').then((id) => {
        cy.request(`/api/orders/${id}`).its('body').should('include', {
          promoCode: 'SAVE10',
          shippingMethod: 'overnight',
          subtotal: quote.subtotal,
          discount: quote.discount,
          shipping: quote.shipping,
          total: quote.total,
        })
      })
    })
    cy.getByTest('confirmation-total').should('have.text', '$299.95')
  })

  it('gets 402 from the real API for the declined test card', () => {
    tokenize(cards.declined).its('token').then((paymentToken) => {
      cy.request({
        method: 'POST',
        url: '/api/orders',
        body: { lines: carts.jacket, shippingMethod: 'standard', shippingAddress: home, paymentToken },
        failOnStatusCode: false,
      }).then(({ status, body }) => {
        expect(status).to.eq(402)
        expect(body).to.deep.equal({ error: 'Card declined' })
      })
    })

    cy.request('/api/me/orders').its('body.items').should('have.length', 12).its('0.id').should('eq', 1497)
    cy.request('/api/products/1').its('body.variants').then((variants: Array<{ id: string, stock: number }>) => {
      expect(variants.find((v) => v.id === '1-s-slate')?.stock).to.eq(12)
    })
    cy.task('outbox:latest', { to: users.customer.email }).should('be.null')
  })
})
