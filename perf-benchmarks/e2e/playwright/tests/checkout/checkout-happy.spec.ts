// bench-tags: typing, intercept, request, timers, navigation, dom
import type { Page, Response } from '@playwright/test'
import { expect, test } from '../../fixtures'
import { latestEmail } from '../../../shared/node-helpers'
import addresses from '../../../cypress/fixtures/checkout-addresses.json'
import carts from '../../../cypress/fixtures/checkout-carts.json'
import cards from '../../../cypress/fixtures/payment-cards.json'
import users from '../../../cypress/fixtures/users.json'
import { fillShipping, isOrders, isQuote, isTokenize, paymentFrame, payWithCard, storedCheckout } from './checkout-helpers'

// After a reset the next order gets this id (CONTRACT.md §8).
const FIRST_NEW_ORDER_ID = 1501
const SEED_NOW = new Date('2026-11-01T12:00:00Z')

const isSuggest = (res: Response) => res.request().method() === 'GET' && new URL(res.url()).pathname === '/api/address/suggest'

const step = (page: Page, id: string) => page.locator(`[data-test="checkout-step"][data-id="${id}"]`)
const shippingMethod = (page: Page, id: string) => page.locator(`[data-test="checkout-shipping-method"][data-id="${id}"]`)
const shippingPrice = (page: Page, id: string) => page.locator(`[data-test="checkout-shipping-price"][data-id="${id}"]`)
const expectPath = (page: Page, pathname: string) => expect(page).toHaveURL((url) => url.pathname === pathname)

/** Fills the shipping step from Ava's saved home address, which leaves only the email to type. */
async function shipToSavedHome (page: Page) {
  await page.getByTestId('checkout-saved-address').selectOption('1')
  await expect(page.getByTestId('checkout-address1')).toHaveValue('1428 Alder Street')
  await page.getByTestId('checkout-email').fill(users.customer.email)
  await page.getByTestId('checkout-continue-shipping').click()
  await expectPath(page, '/checkout/delivery')
}

test.describe('Checkout: happy path', () => {
  test.beforeEach(async ({ resetDb, loginAs }) => {
    // Orders, stock and the order id sequence change with every placed order.
    await resetDb()
    await loginAs()
  })

  test('completes checkout by typing every field', async ({ page, seedCart }) => {
    await seedCart(carts.jacket)
    await page.goto('/checkout')

    await expect(page).toHaveTitle('Checkout: Shipping · Fernhill Outfitters')
    await expect(step(page, 'shipping')).toHaveAttribute('aria-current', 'step')
    await expect(page.getByTestId('checkout-summary-line')).toHaveCount(1)
    await expect(page.getByTestId('checkout-summary-line')).toHaveAttribute('data-id', '1-s-slate')
    await expect(page.getByTestId('checkout-name')).toHaveValue('')

    await fillShipping(page, addresses.cabin)
    await page.getByTestId('checkout-continue-shipping').click()

    await expectPath(page, '/checkout/delivery')
    await expect(step(page, 'shipping')).toHaveAttribute('data-state', 'complete')
    await expect(shippingMethod(page, 'standard')).toBeChecked()
    await expect(shippingPrice(page, 'standard')).toHaveText('Free')
    await page.getByTestId('checkout-continue-delivery').click()

    await expectPath(page, '/checkout/payment')
    await payWithCard(page, cards.visa)
    await expect(page.getByTestId('checkout-payment-status')).toHaveText('Visa ending in 4242 is ready to use')
    await page.getByTestId('checkout-continue-payment').click()

    await expectPath(page, '/checkout/review')
    const reviewAddress = page.getByTestId('checkout-review-address')

    await expect(reviewAddress).toContainText('61520 Skyliner Road')
    await expect(reviewAddress).toContainText('Cabin 4')
    await expect(reviewAddress).toContainText('Bend, OR 97703')
    await expect(reviewAddress).toContainText('(541) 555-0178')
    await expect(page.getByTestId('checkout-review-shipping-method')).toHaveText('Standard')
    await expect(page.getByTestId('checkout-review-payment')).toContainText('Visa ending in 4242')
    await expect(page.getByTestId('checkout-summary-total')).toHaveText('$189.99')

    const placed = page.waitForResponse(isOrders)

    await page.getByTestId('checkout-place-order').click()
    expect((await placed).status()).toBe(201)
    await expectPath(page, `/orders/${FIRST_NEW_ORDER_ID}/confirmation`)
    await expect(page.getByTestId('confirmation-title')).toHaveText('Thank you, Ava!')
    await expect(page.getByTestId('confirmation-address')).toContainText('61520 Skyliner Road')
    await expect(page.getByTestId('confirmation-address')).toContainText('Cabin 4')
    await expect(page.getByTestId('confirmation-shipping')).toHaveText('Free')
    await expect(page.getByTestId('confirmation-total')).toHaveText('$189.99')
  })

  test('fills the address from an autocomplete suggestion', async ({ page, seedCart }) => {
    const suggestRequests: string[] = []

    await seedCart(carts.jacket)
    page.on('request', (req) => {
      if (req.method() === 'GET' && new URL(req.url()).pathname === '/api/address/suggest') suggestRequests.push(req.url())
    })
    await page.clock.install({ time: SEED_NOW })
    await page.clock.pauseAt(new Date(SEED_NOW.getTime() + 1000))
    await page.goto('/checkout')

    await page.getByTestId('checkout-name').fill('Ava Thompson')
    await page.getByTestId('checkout-email').fill(users.customer.email)
    await page.getByTestId('checkout-phone').fill('(604) 555-0131')

    const address1 = page.getByTestId('checkout-address1')

    // Typed key by key: the autocomplete reacts to every keystroke.
    await address1.pressSequentially('granville')

    // The 250 ms debounce holds the search back until the clock moves.
    expect(suggestRequests).toHaveLength(0)
    const suggest = page.waitForResponse(isSuggest)

    await page.clock.runFor(250)
    expect((await suggest).url()).toMatch(/\?q=granville$/)

    const suggestion = page.getByTestId('checkout-address-suggestion')

    await expect(suggestion).toHaveCount(1)
    await expect(suggestion).toHaveAttribute('data-id', 'addr-77-granville')
    await expect(suggestion).toContainText('Vancouver, BC V6C 1T2')
    await address1.press('ArrowDown')
    await expect(suggestion).toHaveAttribute('aria-selected', 'true')
    await address1.press('Enter')

    await expect(page.getByTestId('checkout-address-suggestions')).toHaveCount(0)
    await expect(address1).toHaveValue('77 Granville Street')
    await expect(page.getByTestId('checkout-city')).toHaveValue('Vancouver')
    await expect(page.getByTestId('checkout-country')).toHaveValue('CA')
    await expect(page.getByTestId('checkout-state')).toHaveValue('BC')
    await expect(page.getByTestId('checkout-zip')).toHaveValue('V6C 1T2')

    // Filling from a suggestion does not search again.
    await page.clock.runFor(250)
    expect(suggestRequests).toHaveLength(1)

    await page.getByTestId('checkout-continue-shipping').click()
    await expectPath(page, '/checkout/delivery')
    await expect(page.getByTestId('checkout-shipping-methods')).toBeVisible()
    // Counted again once the delivery rates have come back from the server, so
    // a search that the tick had started would have been recorded by now.
    expect(suggestRequests).toHaveLength(1)
  })

  test('updates the total when the delivery method changes', async ({ page, seedCart }) => {
    await seedCart(carts.titaniumPot)

    const firstQuote = page.waitForResponse(isQuote)

    await page.goto('/checkout')
    expect(await (await firstQuote).json()).toMatchObject({ subtotal: 44.99, shipping: 5.99, total: 50.98 })
    await shipToSavedHome(page)

    await expect(shippingMethod(page, 'standard')).toBeChecked()
    await expect(shippingPrice(page, 'standard')).toHaveText('$5.99')
    await expect(shippingPrice(page, 'express')).toHaveText('$14.99')
    await expect(shippingPrice(page, 'overnight')).toHaveText('$29.99')
    await expect(page.getByTestId('checkout-summary-shipping')).toHaveText('$5.99')
    await expect(page.getByTestId('checkout-summary-total')).toHaveText('$50.98')

    const expressQuote = page.waitForResponse(isQuote)

    await shippingMethod(page, 'express').check()
    expect((await expressQuote).request().postDataJSON().shippingMethod).toBe('express')
    await expect(page.getByTestId('checkout-summary-shipping')).toHaveText('$14.99')
    await expect(page.getByTestId('checkout-summary-total')).toHaveText('$59.98')

    const overnightQuote = page.waitForResponse(isQuote)

    await shippingMethod(page, 'overnight').check()
    expect((await overnightQuote).request().postDataJSON().shippingMethod).toBe('overnight')
    await expect(page.getByTestId('checkout-summary-shipping')).toHaveText('$29.99')
    await expect(page.getByTestId('checkout-summary-total')).toHaveText('$74.98')
    await expect(page.getByTestId('checkout-summary-subtotal')).toHaveText('$44.99')

    await page.getByTestId('checkout-continue-delivery').click()
    await expectPath(page, '/checkout/payment')
    await expect(step(page, 'delivery')).toHaveAttribute('data-state', 'complete')
    await expect(page.getByTestId('checkout-summary-total')).toHaveText('$74.98')
  })

  test('pays with a card inside the payment iframe', async ({ page, seedCart }) => {
    await seedCart(carts.jacket)
    await page.goto('/checkout')

    await shipToSavedHome(page)
    await page.getByTestId('checkout-continue-delivery').click()

    await expectPath(page, '/checkout/payment')
    await expect(page).toHaveTitle('Checkout: Payment · Fernhill Outfitters')
    await expect(page.getByTestId('checkout-payment-frame')).toHaveAttribute('src', '/payment-frame.html')
    await expect(paymentFrame(page).locator('body')).toHaveAttribute('data-ready', 'true')

    const tokenized = page.waitForResponse(isTokenize)

    await payWithCard(page, cards.visa)

    const response = await tokenized

    expect(response.request().postDataJSON()).toEqual({ number: '4242 4242 4242 4242', expiry: '12/30', cvc: '123', name: 'Ava Thompson' })
    expect(await response.json()).toEqual({ token: 'tok_visa', brand: 'Visa', last4: '4242' })
    await expect(paymentFrame(page).getByTestId('payment-success')).toBeVisible()
    await expect(paymentFrame(page).getByTestId('payment-success')).toHaveText('Visa ending in 4242 verified')
    await expect(paymentFrame(page).getByTestId('payment-error')).toBeHidden()
    await expect(page.getByTestId('checkout-payment-status')).toHaveText('Visa ending in 4242 is ready to use')
    expect((await storedCheckout(page)).payment).toEqual({ token: 'tok_visa', brand: 'Visa', last4: '4242' })

    await page.getByTestId('checkout-continue-payment').click()
    await expectPath(page, '/checkout/review')
    await expect(page.getByTestId('checkout-review-payment')).toContainText('Visa ending in 4242')
  })

  test('shows the confirmation and the order through the API', async ({ page, seedCart, baseURL }) => {
    await seedCart(carts.jacket)
    await page.goto('/checkout')

    await shipToSavedHome(page)
    await shippingMethod(page, 'express').check()
    await expect(page.getByTestId('checkout-summary-total')).toHaveText('$204.98')
    await page.getByTestId('checkout-continue-delivery').click()
    await payWithCard(page, cards.visa)
    await expect(page.getByTestId('checkout-payment-status')).toBeVisible()
    await page.getByTestId('checkout-continue-payment').click()

    const placed = page.waitForResponse(isOrders)

    await page.getByTestId('checkout-place-order').click()
    expect((await (await placed).json()).id).toBe(FIRST_NEW_ORDER_ID)
    await expectPath(page, `/orders/${FIRST_NEW_ORDER_ID}/confirmation`)
    await expect(page).toHaveTitle(`Order #${FIRST_NEW_ORDER_ID} confirmed · Fernhill Outfitters`)
    await expect(page.getByTestId('confirmation-title')).toHaveText('Thank you, Ava!')
    await expect(page.getByTestId('confirmation-order-id')).toHaveText(String(FIRST_NEW_ORDER_ID))
    await expect(page.getByTestId('confirmation-email')).toHaveText(users.customer.email)
    await expect(page.getByTestId('confirmation-status')).toHaveText('pending')
    await expect(page.getByTestId('confirmation-line')).toHaveCount(1)
    await expect(page.getByTestId('confirmation-line')).toHaveAttribute('data-id', '1-s-slate')
    await expect(page.getByTestId('confirmation-shipping-method')).toHaveText('Express')
    await expect(page.getByTestId('confirmation-payment')).toHaveText('Visa ending in 4242')
    await expect(page.getByTestId('confirmation-subtotal')).toHaveText('$189.99')
    await expect(page.getByTestId('confirmation-shipping')).toHaveText('$14.99')
    await expect(page.getByTestId('confirmation-total')).toHaveText('$204.98')
    await expect(page.getByTestId('header-cart-count')).toHaveCount(0)

    // page.request shares the browser context's cookies, as cy.request does.
    const orderResponse = await page.request.get(`/api/orders/${FIRST_NEW_ORDER_ID}`)

    expect(orderResponse.status()).toBe(200)

    const order = await orderResponse.json()

    expect(order).toMatchObject({ id: FIRST_NEW_ORDER_ID, userId: users.customer.id, status: 'pending', shippingMethod: 'express', subtotal: 189.99, shipping: 14.99, total: 204.98 })
    expect(order.payment).toEqual({ brand: 'Visa', last4: '4242' })
    expect(order.items).toHaveLength(1)
    expect(order.items[0]).toMatchObject({ variantId: '1-s-slate', sku: 'FH-0001-S-SLT', qty: 1, price: 189.99 })
    expect(order.shippingAddress).toMatchObject({ name: 'Ava Thompson', line1: '1428 Alder Street', line2: 'Apt 3B', city: 'Portland', state: 'OR', zip: '97205' })

    const history = await (await page.request.get('/api/me/orders')).json()

    expect(history.items[0]).toMatchObject({ id: FIRST_NEW_ORDER_ID, status: 'pending', total: 204.98 })
    expect(await latestEmail(baseURL!, users.customer.email)).toMatchObject({ subject: `Your Fernhill order #${FIRST_NEW_ORDER_ID} is confirmed` })
  })
})
