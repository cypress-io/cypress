// bench-tags: typing, intercept, request, navigation, dom
import addresses from '../../fixtures/checkout-addresses.json'
import carts from '../../fixtures/checkout-carts.json'
import cards from '../../fixtures/payment-cards.json'
import home from '../../fixtures/shipping-address.json'
import users from '../../fixtures/users.json'
import { TOKENIZE, checkoutState, paymentFrame, payWithCard, shouldShowShipping, storedCheckout, typeShipping, visitCheckout } from './checkout-helpers'

const REQUIRED_ERRORS = {
  name: 'Enter your full name',
  email: 'Enter your email address',
  phone: 'Enter a phone number',
  address1: 'Enter a street address',
  city: 'Enter a city',
  state: 'Choose a state',
  zip: 'Enter a ZIP code',
}

const fieldErrors = () => cy.get('[data-test^="checkout-error-"]')

function startCheckout () {
  cy.login()
  cy.seedCart(carts.jacket)
  cy.visit('/checkout')
}

function continueToDelivery () {
  cy.getByTest('checkout-continue-shipping').click()
  cy.location('pathname').should('eq', '/checkout/delivery')
}

/** Submits the shipping step and expects exactly one field error, on `field`. */
function shouldRejectOnly (field: string, message: string) {
  cy.getByTest('checkout-continue-shipping').click()
  cy.getByTest(`checkout-error-${field}`).should('have.text', message)
  fieldErrors().should('have.length', 1)
  cy.focused().should('have.attr', 'data-test', `checkout-${field}`)
  cy.getByTest(`checkout-${field}`).should('have.attr', 'aria-invalid', 'true')
  cy.location('pathname').should('eq', '/checkout')
}

describe('Checkout: validation', () => {
  beforeEach(() => {
    // Prices, stock and Ava's saved addresses must match the seed.
    cy.resetDb()
  })

  it('requires every shipping field except the second address line', () => {
    startCheckout()
    cy.getByTest('checkout-continue-shipping').click()

    fieldErrors().should('have.length', Object.keys(REQUIRED_ERRORS).length)
    Object.entries(REQUIRED_ERRORS).forEach(([field, message]) => {
      cy.getByTest(`checkout-error-${field}`).should('have.text', message)
      cy.getByTest(`checkout-${field}`).should('have.attr', 'aria-invalid', 'true')
    })
    cy.focused().should('have.attr', 'data-test', 'checkout-name')
    cy.location('pathname').should('eq', '/checkout')
    cy.get('[data-test="checkout-step"][data-id="shipping"]').should('have.attr', 'data-state', 'current')

    typeShipping({ ...home, address2: '' })
    continueToDelivery()
  })

  it('rejects a malformed email address', () => {
    startCheckout()
    typeShipping({ ...home, email: addresses.invalid.email })
    shouldRejectOnly('email', 'Enter a valid email address')

    cy.getByTest('checkout-email').clear().type(home.email)
    continueToDelivery()
  })

  it('rejects a malformed ZIP code', () => {
    startCheckout()
    typeShipping({ ...home, zip: addresses.invalid.zip })
    shouldRejectOnly('zip', 'Enter a valid ZIP code')

    cy.getByTest('checkout-zip').clear().type(addresses.invalid.zipPlusFour)
    shouldRejectOnly('zip', 'Enter a valid ZIP code')

    cy.getByTest('checkout-zip').clear().type(addresses.cabinZipPlusFour)
    continueToDelivery()
  })

  it('rejects a phone number with too few digits', () => {
    startCheckout()
    typeShipping({ ...home, phone: addresses.invalid.phone })
    shouldRejectOnly('phone', 'Enter a phone number with at least 10 digits')

    cy.getByTest('checkout-phone').clear().type(home.phone)
    continueToDelivery()
  })

  it('shows the Luhn error for a bad card number inside the payment iframe', () => {
    cy.login()
    cy.seedCart(carts.jacket)
    cy.intercept(TOKENIZE).as('tokenize')
    visitCheckout('/checkout/payment', checkoutState(home, 'standard', null))

    cy.title().should('eq', 'Checkout: Payment · Fernhill Outfitters')
    payWithCard(cards.invalidLuhn)
    paymentFrame().within(() => {
      cy.getByTest('payment-error-number').should('be.visible').and('have.text', 'Your card number is invalid')
      cy.getByTest('payment-card-number').should('have.attr', 'aria-invalid', 'true')
      cy.getByTest('payment-error-expiry').should('not.be.visible')
      cy.getByTest('payment-success').should('not.be.visible')
    })
    // Validation runs in the frame, so a bad number never reaches the API.
    cy.get('@tokenize.all').should('have.length', 0)
    cy.getByTest('checkout-payment-status').should('not.exist')

    cy.getByTest('checkout-continue-payment').click()
    cy.getByTest('checkout-error-payment').should('have.text', 'Enter your card details and press Pay to continue')
    cy.location('pathname').should('eq', '/checkout/payment')

    paymentFrame().within(() => {
      cy.getByTest('payment-card-number').clear().type(cards.visa.number)
      cy.getByTest('payment-submit').click()
    })
    cy.wait('@tokenize').its('response.statusCode').should('eq', 200)
    cy.getByTest('checkout-payment-status').should('have.text', 'Visa ending in 4242 is ready to use')
    cy.getByTest('checkout-error-payment').should('not.exist')
  })

  it('rejects a card whose expiry date has passed', () => {
    cy.login()
    cy.seedCart(carts.jacket)
    cy.intercept(TOKENIZE).as('tokenize')
    visitCheckout('/checkout/payment', checkoutState(home, 'standard', null))

    payWithCard(cards.expired)
    paymentFrame().within(() => {
      cy.getByTest('payment-error-expiry').should('be.visible').and('have.text', 'Your card has expired')
      cy.getByTest('payment-expiry').should('have.attr', 'aria-invalid', 'true')
      cy.getByTest('payment-error-number').should('not.be.visible')
    })
    cy.get('@tokenize.all').should('have.length', 0)

    // The tokenize API applies the same rule when the frame is bypassed.
    cy.request({ method: 'POST', url: '/api/payments/tokenize', body: cards.expired, failOnStatusCode: false }).then(({ status, body }) => {
      expect(status).to.eq(422)
      expect(body.fields).to.deep.equal({ expiry: 'Your card has expired' })
    })
  })

  it('keeps what was entered when going back', () => {
    startCheckout()
    typeShipping(home)
    continueToDelivery()
    cy.get('[data-test="checkout-shipping-method"][data-id="express"]').check()

    cy.getByTest('checkout-back').click()
    cy.location('pathname').should('eq', '/checkout')
    shouldShowShipping(home)

    continueToDelivery()
    cy.get('[data-test="checkout-shipping-method"][data-id="express"]').should('be.checked')

    cy.go('back')
    cy.location('pathname').should('eq', '/checkout')
    shouldShowShipping(home)

    cy.reload()
    shouldShowShipping(home)
    storedCheckout().then((state) => {
      expect(state.shipping).to.deep.equal(home)
      expect(state.shippingMethod).to.eq('express')
    })
  })

  it('sends a signed-out shopper to sign in with ?next=/checkout', () => {
    cy.seedCart(carts.jacket)
    cy.visit('/checkout')

    cy.location('pathname').should('eq', '/login')
    cy.location('search').should('eq', '?next=%2Fcheckout')
    cy.title().should('eq', 'Sign in · Fernhill Outfitters')
    cy.getByTest('checkout-page').should('not.exist')

    cy.getByTest('login-email').type(users.customer.email)
    cy.getByTest('login-password').type(users.customer.password, { log: false })
    cy.getByTest('login-submit').click()

    cy.getByTest('toast-message').should('have.text', 'Welcome back, Ava!')
    cy.location('pathname').should('eq', '/checkout')
    cy.getByTest('checkout-page').should('be.visible')
    cy.getByTest('checkout-summary-line').should('have.attr', 'data-id', '1-s-slate')
  })
})
