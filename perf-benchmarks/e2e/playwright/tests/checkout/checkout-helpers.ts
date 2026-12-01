// Helpers for the checkout specs only. The Cypress twin is
// cypress/e2e/checkout/checkout-helpers.ts.
import type { Page, Response } from '@playwright/test'
import { expect } from '../../fixtures'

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

const isApi = (method: string, path: string) => (res: Response) => res.request().method() === method && new URL(res.url()).pathname === path

export const isOrders = isApi('POST', '/api/orders')
export const isQuote = isApi('POST', '/api/cart/quote')
export const isTokenize = isApi('POST', '/api/payments/tokenize')

const SHIPPING_FIELDS = ['name', 'email', 'phone', 'address1', 'address2', 'city', 'zip'] as const

/**
 * Fills every shipping field, as a shopper does, skipping an empty (optional)
 * address2. Country is chosen before state because changing it clears the state.
 */
export async function fillShipping (page: Page, address: ShippingAddress) {
  await page.getByTestId('checkout-name').fill(address.name)
  await page.getByTestId('checkout-email').fill(address.email)
  await page.getByTestId('checkout-phone').fill(address.phone)
  await page.getByTestId('checkout-address1').fill(address.address1)

  if (address.address2) await page.getByTestId('checkout-address2').fill(address.address2)

  await page.getByTestId('checkout-city').fill(address.city)
  await page.getByTestId('checkout-country').selectOption(address.country)
  await page.getByTestId('checkout-state').selectOption(address.state)
  await page.getByTestId('checkout-zip').fill(address.zip)
}

/** Asserts that the shipping form shows exactly this address. */
export async function expectShipping (page: Page, address: ShippingAddress) {
  for (const field of SHIPPING_FIELDS) {
    await expect(page.getByTestId(`checkout-${field}`)).toHaveValue(address[field])
  }

  await expect(page.getByTestId('checkout-country')).toHaveValue(address.country)
  await expect(page.getByTestId('checkout-state')).toHaveValue(address.state)
}

/** The payment iframe. */
export const paymentFrame = (page: Page) => page.frameLocator('[data-test="checkout-payment-frame"]')

/** Fills the card form inside the payment iframe and presses Pay. */
export async function payWithCard (page: Page, card: Card) {
  const frame = paymentFrame(page)

  await frame.getByTestId('payment-card-number').fill(card.number)
  await frame.getByTestId('payment-expiry').fill(card.expiry)
  await frame.getByTestId('payment-cvc').fill(card.cvc)
  await frame.getByTestId('payment-name').fill(card.name)
  await frame.getByTestId('payment-submit').click()
}

/** Checkout progress as the app keeps it in sessionStorage.fh_checkout, with shipping and delivery done. */
export function checkoutState (shipping: ShippingAddress, shippingMethod: CheckoutState['shippingMethod'], payment: PaymentToken | null): CheckoutState {
  return { shipping, shippingDone: true, shippingMethod, deliveryDone: true, payment }
}

/**
 * Opens a checkout step with this progress already in sessionStorage (and,
 * optionally, a promo code in localStorage). The init script seeds the top
 * frame once per test, like cy.visit's onBeforeLoad seeds one page load.
 */
export async function gotoCheckout (page: Page, path: string, state: CheckoutState, promoCode?: string) {
  await page.addInitScript(({ value, promo }) => {
    try {
      if (window !== window.top || window.sessionStorage.getItem('__fh_checkout_seeded')) return

      window.sessionStorage.setItem('fh_checkout', value)
      window.sessionStorage.setItem('__fh_checkout_seeded', '1')

      if (promo) window.localStorage.setItem('fh_promo', promo)
    } catch {
      // about:blank has no storage.
    }
  }, { value: JSON.stringify(state), promo: promoCode ?? null })
  await page.goto(path)
}

/** The checkout progress the app has stored. */
export async function storedCheckout (page: Page): Promise<CheckoutState> {
  const raw = await page.evaluate(() => window.sessionStorage.getItem('fh_checkout'))

  expect(typeof raw).toBe('string')

  return JSON.parse(String(raw))
}

/** Formats an amount the way the app does in USD. */
export const usd = (amount: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount)
