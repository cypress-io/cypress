// Helpers for the checkout specs only. The Playwright twin is
// playwright/tests/checkout/checkout-helpers.ts.

export interface ShippingAddress {
  name: string
  email: string
  phone: string
  address1: string
  address2: string
  city: string
  state: string
  zip: string
  country: string
}

export interface Card {
  number: string
  expiry: string
  cvc: string
  name: string
}

export interface PaymentToken {
  token: string
  brand: string
  last4: string
}

export interface CheckoutState {
  shipping: ShippingAddress
  shippingDone: boolean
  shippingMethod: 'standard' | 'express' | 'overnight'
  deliveryDone: boolean
  payment: PaymentToken | null
}

export const ORDERS = { method: 'POST', pathname: '/api/orders' } as const
export const QUOTE = { method: 'POST', pathname: '/api/cart/quote' } as const
export const TOKENIZE = { method: 'POST', pathname: '/api/payments/tokenize' } as const

const SHIPPING_FIELDS = ['name', 'email', 'phone', 'address1', 'address2', 'city', 'zip'] as const

/**
 * Types every shipping field, as a shopper does, skipping an empty (optional)
 * address2. Country is chosen before state because changing it clears the state.
 */
export function typeShipping (address: ShippingAddress) {
  cy.getByTest('checkout-name').type(address.name)
  cy.getByTest('checkout-email').type(address.email)
  cy.getByTest('checkout-phone').type(address.phone)
  cy.getByTest('checkout-address1').type(address.address1)

  if (address.address2) cy.getByTest('checkout-address2').type(address.address2)

  cy.getByTest('checkout-city').type(address.city)
  cy.getByTest('checkout-country').select(address.country)
  cy.getByTest('checkout-state').select(address.state)
  cy.getByTest('checkout-zip').type(address.zip)
}

/** Asserts that the shipping form shows exactly this address. */
export function shouldShowShipping (address: ShippingAddress) {
  SHIPPING_FIELDS.forEach((field) => {
    cy.getByTest(`checkout-${field}`).should('have.value', address[field])
  })
  cy.getByTest('checkout-country').should('have.value', address.country)
  cy.getByTest('checkout-state').should('have.value', address.state)
}

/** The payment iframe's body, once the frame has built its form. */
export function paymentFrame () {
  return cy.getByTest('checkout-payment-frame')
    .its('0.contentDocument.body')
    .should('not.be.empty')
    .then(cy.wrap) as unknown as Cypress.Chainable<JQuery<HTMLElement>>
}

/** Fills the card form inside the payment iframe and presses Pay. */
export function payWithCard (card: Card) {
  paymentFrame().within(() => {
    cy.getByTest('payment-card-number').type(card.number)
    cy.getByTest('payment-expiry').type(card.expiry)
    cy.getByTest('payment-cvc').type(card.cvc)
    cy.getByTest('payment-name').type(card.name)
    cy.getByTest('payment-submit').click()
  })
}

/** Checkout progress as the app keeps it in sessionStorage.fh_checkout, with shipping and delivery done. */
export function checkoutState (shipping: ShippingAddress, shippingMethod: CheckoutState['shippingMethod'], payment: PaymentToken | null): CheckoutState {
  return { shipping, shippingDone: true, shippingMethod, deliveryDone: true, payment }
}

/** Opens a checkout step with this progress already in sessionStorage (and, optionally, a promo code in localStorage). */
export function visitCheckout (path: string, state: CheckoutState, promoCode?: string) {
  cy.visit(path, {
    onBeforeLoad (win) {
      win.sessionStorage.setItem('fh_checkout', JSON.stringify(state))

      if (promoCode) win.localStorage.setItem('fh_promo', promoCode)
    },
  })
}

/** The checkout progress the app has stored. */
export function storedCheckout () {
  return cy.window()
    .its('sessionStorage')
    .invoke('getItem', 'fh_checkout')
    .should('be.a', 'string')
    .then((raw) => JSON.parse(String(raw)) as CheckoutState)
}

/** Formats an amount the way the app does in USD. */
export const usd = (amount: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount)
