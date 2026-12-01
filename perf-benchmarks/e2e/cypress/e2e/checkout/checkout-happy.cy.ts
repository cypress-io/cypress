// bench-tags: typing, intercept, request, timers, navigation, dom
import addresses from '../../fixtures/checkout-addresses.json'
import carts from '../../fixtures/checkout-carts.json'
import cards from '../../fixtures/payment-cards.json'
import users from '../../fixtures/users.json'
import { ORDERS, QUOTE, TOKENIZE, paymentFrame, payWithCard, storedCheckout, typeShipping } from './checkout-helpers'

// After a reset the next order gets this id (CONTRACT.md §8).
const FIRST_NEW_ORDER_ID = 1501
const SEED_NOW = Date.UTC(2026, 10, 1, 12, 0, 0)

const step = (id: string) => cy.get(`[data-test="checkout-step"][data-id="${id}"]`)
const shippingMethod = (id: string) => cy.get(`[data-test="checkout-shipping-method"][data-id="${id}"]`)
const shippingPrice = (id: string) => cy.get(`[data-test="checkout-shipping-price"][data-id="${id}"]`)

/** Fills the shipping step from Ava's saved home address, which leaves only the email to type. */
function shipToSavedHome () {
  cy.getByTest('checkout-saved-address').select('1')
  cy.getByTest('checkout-address1').should('have.value', '1428 Alder Street')
  cy.getByTest('checkout-email').type(users.customer.email)
  cy.getByTest('checkout-continue-shipping').click()
  cy.location('pathname').should('eq', '/checkout/delivery')
}

describe('Checkout: happy path', () => {
  beforeEach(() => {
    // Orders, stock and the order id sequence change with every placed order.
    cy.resetDb()
    cy.login()
  })

  it('completes checkout by typing every field', () => {
    cy.seedCart(carts.jacket)
    cy.intercept(ORDERS).as('placeOrder')
    cy.visit('/checkout')

    cy.title().should('eq', 'Checkout: Shipping · Fernhill Outfitters')
    step('shipping').should('have.attr', 'aria-current', 'step')
    cy.getByTest('checkout-summary-line').should('have.length', 1).and('have.attr', 'data-id', '1-s-slate')
    cy.getByTest('checkout-name').should('have.value', '')

    typeShipping(addresses.cabin)
    cy.getByTest('checkout-continue-shipping').click()

    cy.location('pathname').should('eq', '/checkout/delivery')
    step('shipping').should('have.attr', 'data-state', 'complete')
    shippingMethod('standard').should('be.checked')
    shippingPrice('standard').should('have.text', 'Free')
    cy.getByTest('checkout-continue-delivery').click()

    cy.location('pathname').should('eq', '/checkout/payment')
    payWithCard(cards.visa)
    cy.getByTest('checkout-payment-status').should('have.text', 'Visa ending in 4242 is ready to use')
    cy.getByTest('checkout-continue-payment').click()

    cy.location('pathname').should('eq', '/checkout/review')
    cy.getByTest('checkout-review-address')
      .should('contain.text', '61520 Skyliner Road')
      .and('contain.text', 'Cabin 4')
      .and('contain.text', 'Bend, OR 97703')
      .and('contain.text', '(541) 555-0178')
    cy.getByTest('checkout-review-shipping-method').should('have.text', 'Standard')
    cy.getByTest('checkout-review-payment').should('contain.text', 'Visa ending in 4242')
    cy.getByTest('checkout-summary-total').should('have.text', '$189.99')
    cy.getByTest('checkout-place-order').click()

    cy.wait('@placeOrder').its('response.statusCode').should('eq', 201)
    cy.location('pathname').should('eq', `/orders/${FIRST_NEW_ORDER_ID}/confirmation`)
    cy.getByTest('confirmation-title').should('have.text', 'Thank you, Ava!')
    cy.getByTest('confirmation-address').should('contain.text', '61520 Skyliner Road').and('contain.text', 'Cabin 4')
    cy.getByTest('confirmation-shipping').should('have.text', 'Free')
    cy.getByTest('confirmation-total').should('have.text', '$189.99')
  })

  it('fills the address from an autocomplete suggestion', () => {
    cy.seedCart(carts.jacket)
    cy.intercept({ method: 'GET', pathname: '/api/address/suggest' }).as('suggest')
    cy.clock(SEED_NOW)
    cy.visit('/checkout')

    cy.getByTest('checkout-name').type('Ava Thompson')
    cy.getByTest('checkout-email').type(users.customer.email)
    cy.getByTest('checkout-phone').type('(604) 555-0131')
    cy.getByTest('checkout-address1').type('granville')

    // The 250 ms debounce holds the search back until the clock moves.
    cy.get('@suggest.all').should('have.length', 0)
    cy.tick(250)
    cy.wait('@suggest').its('request.url').should('match', /\?q=granville$/)

    cy.getByTest('checkout-address-suggestion')
      .should('have.length', 1)
      .and('have.attr', 'data-id', 'addr-77-granville')
      .and('contain.text', 'Vancouver, BC V6C 1T2')
    cy.getByTest('checkout-address1').type('{downarrow}')
    cy.getByTest('checkout-address-suggestion').should('have.attr', 'aria-selected', 'true')
    cy.getByTest('checkout-address1').type('{enter}')

    cy.getByTest('checkout-address-suggestions').should('not.exist')
    cy.getByTest('checkout-address1').should('have.value', '77 Granville Street')
    cy.getByTest('checkout-city').should('have.value', 'Vancouver')
    cy.getByTest('checkout-country').should('have.value', 'CA')
    cy.getByTest('checkout-state').should('have.value', 'BC')
    cy.getByTest('checkout-zip').should('have.value', 'V6C 1T2')

    // Filling from a suggestion does not search again.
    cy.tick(250)
    cy.get('@suggest.all').should('have.length', 1)

    cy.getByTest('checkout-continue-shipping').click()
    cy.location('pathname').should('eq', '/checkout/delivery')
    cy.getByTest('checkout-shipping-methods').should('be.visible')
    // Counted again once the delivery rates have come back from the server, so
    // a search that the tick had started would have been recorded by now.
    cy.get('@suggest.all').should('have.length', 1)
  })

  it('updates the total when the delivery method changes', () => {
    cy.seedCart(carts.titaniumPot)
    cy.intercept(QUOTE).as('quote')
    cy.visit('/checkout')

    cy.wait('@quote').its('response.body').should('include', { subtotal: 44.99, shipping: 5.99, total: 50.98 })
    shipToSavedHome()

    shippingMethod('standard').should('be.checked')
    shippingPrice('standard').should('have.text', '$5.99')
    shippingPrice('express').should('have.text', '$14.99')
    shippingPrice('overnight').should('have.text', '$29.99')
    cy.getByTest('checkout-summary-shipping').should('have.text', '$5.99')
    cy.getByTest('checkout-summary-total').should('have.text', '$50.98')

    shippingMethod('express').check()
    cy.wait('@quote').its('request.body.shippingMethod').should('eq', 'express')
    cy.getByTest('checkout-summary-shipping').should('have.text', '$14.99')
    cy.getByTest('checkout-summary-total').should('have.text', '$59.98')

    shippingMethod('overnight').check()
    cy.wait('@quote').its('request.body.shippingMethod').should('eq', 'overnight')
    cy.getByTest('checkout-summary-shipping').should('have.text', '$29.99')
    cy.getByTest('checkout-summary-total').should('have.text', '$74.98')
    cy.getByTest('checkout-summary-subtotal').should('have.text', '$44.99')

    cy.getByTest('checkout-continue-delivery').click()
    cy.location('pathname').should('eq', '/checkout/payment')
    step('delivery').should('have.attr', 'data-state', 'complete')
    cy.getByTest('checkout-summary-total').should('have.text', '$74.98')
  })

  it('pays with a card inside the payment iframe', () => {
    cy.seedCart(carts.jacket)
    cy.intercept(TOKENIZE).as('tokenize')
    cy.visit('/checkout')

    shipToSavedHome()
    cy.getByTest('checkout-continue-delivery').click()

    cy.location('pathname').should('eq', '/checkout/payment')
    cy.title().should('eq', 'Checkout: Payment · Fernhill Outfitters')
    cy.getByTest('checkout-payment-frame').should('have.attr', 'src', '/payment-frame.html')
    paymentFrame().should('have.attr', 'data-ready', 'true')

    payWithCard(cards.visa)
    cy.wait('@tokenize').then(({ request, response }) => {
      expect(request.body).to.deep.equal({ number: '4242 4242 4242 4242', expiry: '12/30', cvc: '123', name: 'Ava Thompson' })
      expect(response?.body).to.deep.equal({ token: 'tok_visa', brand: 'Visa', last4: '4242' })
    })
    paymentFrame().within(() => {
      cy.getByTest('payment-success').should('be.visible').and('have.text', 'Visa ending in 4242 verified')
      cy.getByTest('payment-error').should('not.be.visible')
    })
    cy.getByTest('checkout-payment-status').should('have.text', 'Visa ending in 4242 is ready to use')
    storedCheckout().its('payment').should('deep.equal', { token: 'tok_visa', brand: 'Visa', last4: '4242' })

    cy.getByTest('checkout-continue-payment').click()
    cy.location('pathname').should('eq', '/checkout/review')
    cy.getByTest('checkout-review-payment').should('contain.text', 'Visa ending in 4242')
  })

  it('shows the confirmation and the order through the API', () => {
    cy.seedCart(carts.jacket)
    cy.intercept(ORDERS).as('placeOrder')
    cy.visit('/checkout')

    shipToSavedHome()
    shippingMethod('express').check()
    cy.getByTest('checkout-summary-total').should('have.text', '$204.98')
    cy.getByTest('checkout-continue-delivery').click()
    payWithCard(cards.visa)
    cy.getByTest('checkout-payment-status').should('be.visible')
    cy.getByTest('checkout-continue-payment').click()
    cy.getByTest('checkout-place-order').click()

    cy.wait('@placeOrder').its('response.body.id').should('eq', FIRST_NEW_ORDER_ID)
    cy.location('pathname').should('eq', `/orders/${FIRST_NEW_ORDER_ID}/confirmation`)
    cy.title().should('eq', `Order #${FIRST_NEW_ORDER_ID} confirmed · Fernhill Outfitters`)
    cy.getByTest('confirmation-title').should('have.text', 'Thank you, Ava!')
    cy.getByTest('confirmation-order-id').should('have.text', String(FIRST_NEW_ORDER_ID))
    cy.getByTest('confirmation-email').should('have.text', users.customer.email)
    cy.getByTest('confirmation-status').should('have.text', 'pending')
    cy.getByTest('confirmation-line').should('have.length', 1).and('have.attr', 'data-id', '1-s-slate')
    cy.getByTest('confirmation-shipping-method').should('have.text', 'Express')
    cy.getByTest('confirmation-payment').should('have.text', 'Visa ending in 4242')
    cy.getByTest('confirmation-subtotal').should('have.text', '$189.99')
    cy.getByTest('confirmation-shipping').should('have.text', '$14.99')
    cy.getByTest('confirmation-total').should('have.text', '$204.98')
    cy.getByTest('header-cart-count').should('not.exist')

    cy.request(`/api/orders/${FIRST_NEW_ORDER_ID}`).then(({ status, body }) => {
      expect(status).to.eq(200)
      expect(body).to.include({ id: FIRST_NEW_ORDER_ID, userId: users.customer.id, status: 'pending', shippingMethod: 'express', subtotal: 189.99, shipping: 14.99, total: 204.98 })
      expect(body.payment).to.deep.equal({ brand: 'Visa', last4: '4242' })
      expect(body.items).to.have.length(1)
      expect(body.items[0]).to.include({ variantId: '1-s-slate', sku: 'FH-0001-S-SLT', qty: 1, price: 189.99 })
      expect(body.shippingAddress).to.include({ name: 'Ava Thompson', line1: '1428 Alder Street', line2: 'Apt 3B', city: 'Portland', state: 'OR', zip: '97205' })
    })
    cy.request('/api/me/orders').its('body.items.0').should('include', { id: FIRST_NEW_ORDER_ID, status: 'pending', total: 204.98 })
    cy.task('outbox:latest', { to: users.customer.email }).should('include', { subject: `Your Fernhill order #${FIRST_NEW_ORDER_ID} is confirmed` })
  })
})
