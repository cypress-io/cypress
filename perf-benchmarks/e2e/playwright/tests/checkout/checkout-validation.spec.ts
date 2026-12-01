// bench-tags: typing, intercept, request, navigation, dom
import type { Page } from '@playwright/test'
import { expect, test } from '../../fixtures'
import addresses from '../../../cypress/fixtures/checkout-addresses.json'
import carts from '../../../cypress/fixtures/checkout-carts.json'
import cards from '../../../cypress/fixtures/payment-cards.json'
import home from '../../../cypress/fixtures/shipping-address.json'
import users from '../../../cypress/fixtures/users.json'
import { checkoutState, expectShipping, fillShipping, gotoCheckout, isTokenize, paymentFrame, payWithCard, storedCheckout } from './checkout-helpers'

const REQUIRED_ERRORS = {
  name: 'Enter your full name',
  email: 'Enter your email address',
  phone: 'Enter a phone number',
  address1: 'Enter a street address',
  city: 'Enter a city',
  state: 'Choose a state',
  zip: 'Enter a ZIP code',
}

const fieldErrors = (page: Page) => page.locator('[data-test^="checkout-error-"]')
const expectPath = (page: Page, pathname: string) => expect(page).toHaveURL((url) => url.pathname === pathname)

/** Records every POST /api/payments/tokenize the page sends. */
function trackTokenizeRequests (page: Page) {
  const sent: string[] = []

  page.on('request', (req) => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/payments/tokenize') sent.push(req.url())
  })

  return sent
}

async function continueToDelivery (page: Page) {
  await page.getByTestId('checkout-continue-shipping').click()
  await expectPath(page, '/checkout/delivery')
}

/** Submits the shipping step and expects exactly one field error, on `field`. */
async function expectRejectedOnly (page: Page, field: string, message: string) {
  await page.getByTestId('checkout-continue-shipping').click()
  await expect(page.getByTestId(`checkout-error-${field}`)).toHaveText(message)
  await expect(fieldErrors(page)).toHaveCount(1)
  await expect(page.getByTestId(`checkout-${field}`)).toBeFocused()
  await expect(page.getByTestId(`checkout-${field}`)).toHaveAttribute('aria-invalid', 'true')
  await expectPath(page, '/checkout')
}

test.describe('Checkout: validation', () => {
  test.beforeEach(async ({ resetDb }) => {
    // Prices, stock and Ava's saved addresses must match the seed.
    await resetDb()
  })

  test.describe(() => {
    test.beforeEach(async ({ loginAs }) => {
      await loginAs()
    })

    test('requires every shipping field except the second address line', async ({ page, seedCart }) => {
      await seedCart(carts.jacket)
      await page.goto('/checkout')
      await page.getByTestId('checkout-continue-shipping').click()

      await expect(fieldErrors(page)).toHaveCount(Object.keys(REQUIRED_ERRORS).length)

      for (const [field, message] of Object.entries(REQUIRED_ERRORS)) {
        await expect(page.getByTestId(`checkout-error-${field}`)).toHaveText(message)
        await expect(page.getByTestId(`checkout-${field}`)).toHaveAttribute('aria-invalid', 'true')
      }

      await expect(page.getByTestId('checkout-name')).toBeFocused()
      await expectPath(page, '/checkout')
      await expect(page.locator('[data-test="checkout-step"][data-id="shipping"]')).toHaveAttribute('data-state', 'current')

      await fillShipping(page, { ...home, address2: '' })
      await continueToDelivery(page)
    })

    test('rejects a malformed email address', async ({ page, seedCart }) => {
      await seedCart(carts.jacket)
      await page.goto('/checkout')
      await fillShipping(page, { ...home, email: addresses.invalid.email })
      await expectRejectedOnly(page, 'email', 'Enter a valid email address')

      await page.getByTestId('checkout-email').fill(home.email)
      await continueToDelivery(page)
    })

    test('rejects a malformed ZIP code', async ({ page, seedCart }) => {
      await seedCart(carts.jacket)
      await page.goto('/checkout')
      await fillShipping(page, { ...home, zip: addresses.invalid.zip })
      await expectRejectedOnly(page, 'zip', 'Enter a valid ZIP code')

      await page.getByTestId('checkout-zip').fill(addresses.invalid.zipPlusFour)
      await expectRejectedOnly(page, 'zip', 'Enter a valid ZIP code')

      await page.getByTestId('checkout-zip').fill(addresses.cabinZipPlusFour)
      await continueToDelivery(page)
    })

    test('rejects a phone number with too few digits', async ({ page, seedCart }) => {
      await seedCart(carts.jacket)
      await page.goto('/checkout')
      await fillShipping(page, { ...home, phone: addresses.invalid.phone })
      await expectRejectedOnly(page, 'phone', 'Enter a phone number with at least 10 digits')

      await page.getByTestId('checkout-phone').fill(home.phone)
      await continueToDelivery(page)
    })

    test('shows the Luhn error for a bad card number inside the payment iframe', async ({ page, seedCart }) => {
      const tokenizeRequests = trackTokenizeRequests(page)
      const frame = paymentFrame(page)

      await seedCart(carts.jacket)
      await gotoCheckout(page, '/checkout/payment', checkoutState(home, 'standard', null))

      await expect(page).toHaveTitle('Checkout: Payment · Fernhill Outfitters')
      await payWithCard(page, cards.invalidLuhn)
      await expect(frame.getByTestId('payment-error-number')).toBeVisible()
      await expect(frame.getByTestId('payment-error-number')).toHaveText('Your card number is invalid')
      await expect(frame.getByTestId('payment-card-number')).toHaveAttribute('aria-invalid', 'true')
      await expect(frame.getByTestId('payment-error-expiry')).toBeHidden()
      await expect(frame.getByTestId('payment-success')).toBeHidden()
      // Validation runs in the frame, so a bad number never reaches the API.
      expect(tokenizeRequests).toHaveLength(0)
      await expect(page.getByTestId('checkout-payment-status')).toHaveCount(0)

      await page.getByTestId('checkout-continue-payment').click()
      await expect(page.getByTestId('checkout-error-payment')).toHaveText('Enter your card details and press Pay to continue')
      await expectPath(page, '/checkout/payment')

      const tokenized = page.waitForResponse(isTokenize)

      await frame.getByTestId('payment-card-number').fill(cards.visa.number)
      await frame.getByTestId('payment-submit').click()
      expect((await tokenized).status()).toBe(200)
      await expect(page.getByTestId('checkout-payment-status')).toHaveText('Visa ending in 4242 is ready to use')
      await expect(page.getByTestId('checkout-error-payment')).toHaveCount(0)
    })

    test('rejects a card whose expiry date has passed', async ({ page, seedCart }) => {
      const tokenizeRequests = trackTokenizeRequests(page)
      const frame = paymentFrame(page)

      await seedCart(carts.jacket)
      await gotoCheckout(page, '/checkout/payment', checkoutState(home, 'standard', null))

      await payWithCard(page, cards.expired)
      await expect(frame.getByTestId('payment-error-expiry')).toBeVisible()
      await expect(frame.getByTestId('payment-error-expiry')).toHaveText('Your card has expired')
      await expect(frame.getByTestId('payment-expiry')).toHaveAttribute('aria-invalid', 'true')
      await expect(frame.getByTestId('payment-error-number')).toBeHidden()
      expect(tokenizeRequests).toHaveLength(0)

      // The tokenize API applies the same rule when the frame is bypassed.
      const res = await page.request.post('/api/payments/tokenize', { data: cards.expired })

      expect(res.status()).toBe(422)
      expect((await res.json()).fields).toEqual({ expiry: 'Your card has expired' })
    })

    test('keeps what was entered when going back', async ({ page, seedCart }) => {
      await seedCart(carts.jacket)
      await page.goto('/checkout')
      await fillShipping(page, home)
      await continueToDelivery(page)
      await page.locator('[data-test="checkout-shipping-method"][data-id="express"]').check()

      await page.getByTestId('checkout-back').click()
      await expectPath(page, '/checkout')
      await expectShipping(page, home)

      await continueToDelivery(page)
      await expect(page.locator('[data-test="checkout-shipping-method"][data-id="express"]')).toBeChecked()

      await page.goBack()
      await expectPath(page, '/checkout')
      await expectShipping(page, home)

      await page.reload()
      await expectShipping(page, home)

      const state = await storedCheckout(page)

      expect(state.shipping).toEqual(home)
      expect(state.shippingMethod).toBe('express')
    })
  })

  test('sends a signed-out shopper to sign in with ?next=/checkout', async ({ page, seedCart }) => {
    await seedCart(carts.jacket)
    await page.goto('/checkout')

    await expect(page).toHaveURL((url) => url.pathname === '/login' && url.search === '?next=%2Fcheckout')
    await expect(page).toHaveTitle('Sign in · Fernhill Outfitters')
    await expect(page.getByTestId('checkout-page')).toHaveCount(0)

    await page.getByTestId('login-email').fill(users.customer.email)
    await page.getByTestId('login-password').fill(users.customer.password)
    await page.getByTestId('login-submit').click()

    await expect(page.getByTestId('toast-message')).toHaveText('Welcome back, Ava!')
    await expectPath(page, '/checkout')
    await expect(page.getByTestId('checkout-page')).toBeVisible()
    await expect(page.getByTestId('checkout-summary-line')).toHaveAttribute('data-id', '1-s-slate')
  })
})
