// bench-tags: request, intercept, navigation, dom, typing
import type { Page } from '@playwright/test'
import { expect, test } from '../../fixtures'
import { latestEmail } from '../../../shared/node-helpers'
import carts from '../../../cypress/fixtures/checkout-carts.json'
import cards from '../../../cypress/fixtures/payment-cards.json'
import home from '../../../cypress/fixtures/shipping-address.json'
import users from '../../../cypress/fixtures/users.json'
import { checkoutState, gotoCheckout, isOrders, payWithCard, usd } from './checkout-helpers'
import type { PaymentToken } from './checkout-helpers'

// After a reset the next order gets this id (CONTRACT.md §8).
const FIRST_NEW_ORDER_ID = 1501

const expectPath = (page: Page, pathname: string) => expect(page).toHaveURL((url) => url.pathname === pathname)

/**
 * Tokenizes a test card through the API, as the payment frame would.
 * page.request shares the browser context's cookies, as cy.request does.
 */
async function tokenize (page: Page, card: { number: string, expiry: string, cvc: string, name: string }): Promise<PaymentToken> {
  const res = await page.request.post('/api/payments/tokenize', { data: card })

  expect(res.status()).toBe(200)

  return res.json()
}

test.describe('Checkout: API-seeded', () => {
  test.beforeEach(async ({ resetDb, loginAs }) => {
    // Orders, stock and the order id sequence change with every placed order.
    await resetDb()
    await loginAs()
  })

  test('places an order straight from a seeded cart and session', async ({ page, seedCart }) => {
    await seedCart(carts.jacket)
    await gotoCheckout(page, '/checkout/review', checkoutState(home, 'express', await tokenize(page, cards.visa)))

    await expect(page).toHaveTitle('Checkout: Review · Fernhill Outfitters')
    await expect(page.locator('[data-test="checkout-step"][data-state="complete"]')).toHaveCount(3)
    await expect(page.getByTestId('checkout-review-address')).toContainText('1428 Alder Street')
    await expect(page.getByTestId('checkout-review-address')).toContainText('Portland, OR 97205')
    await expect(page.getByTestId('checkout-review-shipping-method')).toHaveText('Express')
    await expect(page.getByTestId('checkout-review-payment')).toContainText('Visa ending in 4242')
    await expect(page.getByTestId('checkout-summary-total')).toHaveText('$204.98')

    const placed = page.waitForResponse(isOrders)

    await page.getByTestId('checkout-place-order').click()

    const response = await placed

    expect(response.request().postDataJSON()).toEqual(expect.objectContaining({ lines: carts.jacket, shippingMethod: 'express', shippingAddress: home, paymentToken: 'tok_visa' }))
    expect(response.status()).toBe(201)
    expect(await response.json()).toMatchObject({ id: FIRST_NEW_ORDER_ID, status: 'pending', total: 204.98 })
    await expectPath(page, `/orders/${FIRST_NEW_ORDER_ID}/confirmation`)
    await expect(page.getByTestId('confirmation-total')).toHaveText('$204.98')
    expect(await page.evaluate(() => window.sessionStorage.getItem('fh_checkout'))).toBeNull()
  })

  test('shows the decline message when the order API is stubbed to 402', async ({ page, seedCart }) => {
    await seedCart(carts.jacket)
    await page.route((url) => url.pathname === '/api/orders', (route) => {
      if (route.request().method() !== 'POST') return route.fallback()

      return route.fulfill({ status: 402, json: { error: 'Card declined' } })
    })
    await gotoCheckout(page, '/checkout/review', checkoutState(home, 'express', await tokenize(page, cards.visa)))

    const placed = page.waitForResponse(isOrders)

    await page.getByTestId('checkout-place-order').click()
    expect((await placed).request().postDataJSON().paymentToken).toBe('tok_visa')

    const error = page.getByTestId('checkout-error')

    await expect(error).toHaveAttribute('data-status', '402')
    await expect(error).toContainText('Your card was declined.')
    await expect(page.getByTestId('checkout-error-payment-link')).toHaveAttribute('href', '/checkout/payment')
    await expect(page.getByTestId('checkout-place-order')).toBeEnabled()
    await expect(page.getByTestId('checkout-place-order')).toHaveText('Place order')
    await expectPath(page, '/checkout/review')
    await expect(page.getByTestId('header-cart-count')).toHaveText('1')

    // The stub answered, so the server never saw an order.
    expect((await (await page.request.get('/api/me/orders')).json()).items[0].id).toBe(1497)
  })

  test('retries with a good card after the real API declines the first one', async ({ page, seedCart }) => {
    await seedCart(carts.jacket)

    const declined = await tokenize(page, cards.declined)

    expect(declined).toEqual({ token: 'tok_decline', brand: 'Visa', last4: '0002' })
    await gotoCheckout(page, '/checkout/review', checkoutState(home, 'standard', declined))

    await expect(page.getByTestId('checkout-review-payment')).toContainText('Visa ending in 0002')

    const firstAttempt = page.waitForResponse(isOrders)

    await page.getByTestId('checkout-place-order').click()
    expect((await firstAttempt).status()).toBe(402)
    await expect(page.getByTestId('checkout-error')).toHaveAttribute('data-status', '402')

    await page.getByTestId('checkout-error-payment-link').click()
    await expectPath(page, '/checkout/payment')
    await payWithCard(page, cards.visa)
    await expect(page.getByTestId('checkout-payment-status')).toHaveText('Visa ending in 4242 is ready to use')
    await page.getByTestId('checkout-continue-payment').click()

    await expectPath(page, '/checkout/review')
    await expect(page.getByTestId('checkout-review-payment')).toContainText('Visa ending in 4242')
    await expect(page.getByTestId('checkout-error')).toHaveCount(0)

    const secondAttempt = page.waitForResponse(isOrders)

    await page.getByTestId('checkout-place-order').click()

    const response = await secondAttempt

    expect(response.request().postDataJSON().paymentToken).toBe('tok_visa')
    expect(response.status()).toBe(201)
    // The declined attempt did not use up an order id.
    await expectPath(page, `/orders/${FIRST_NEW_ORDER_ID}/confirmation`)
    await expect(page.getByTestId('confirmation-payment')).toHaveText('Visa ending in 4242')
  })

  test('charges the same total on the server as the review step shows', async ({ page, seedCart }) => {
    await seedCart(carts.tripKit)
    await gotoCheckout(page, '/checkout/review', checkoutState(home, 'overnight', await tokenize(page, cards.visa)), 'SAVE10')

    const lines = page.getByTestId('checkout-review-line')

    await expect(lines).toHaveCount(carts.tripKit.length)
    await expect(page.getByTestId('checkout-summary-discount')).toBeVisible()

    const quote = await (await page.request.post('/api/cart/quote', { data: { lines: carts.tripKit, promoCode: 'SAVE10', shippingMethod: 'overnight' } })).json()

    expect(quote).toMatchObject({ subtotal: 299.96, discount: 30, shipping: 29.99, total: 299.95 })

    for (let i = 0; i < carts.tripKit.length; i++) {
      await expect(lines.nth(i)).toHaveAttribute('data-id', quote.lines[i].variantId)
      await expect(lines.nth(i).getByTestId('checkout-review-line-total')).toHaveText(usd(quote.lines[i].lineTotal))
    }

    await expect(page.getByTestId('checkout-summary-subtotal')).toHaveText(usd(quote.subtotal))
    await expect(page.getByTestId('checkout-summary-discount')).toHaveText(usd(quote.discount))
    await expect(page.getByTestId('checkout-summary-shipping')).toHaveText(usd(quote.shipping))
    await expect(page.getByTestId('checkout-summary-total')).toHaveText(usd(quote.total))

    const placed = page.waitForResponse(isOrders)

    await page.getByTestId('checkout-place-order').click()

    const { id } = await (await placed).json()
    const order = await (await page.request.get(`/api/orders/${id}`)).json()

    expect(order).toMatchObject({
      promoCode: 'SAVE10',
      shippingMethod: 'overnight',
      subtotal: quote.subtotal,
      discount: quote.discount,
      shipping: quote.shipping,
      total: quote.total,
    })
    await expect(page.getByTestId('confirmation-total')).toHaveText('$299.95')
  })

  test('gets 402 from the real API for the declined test card', async ({ page, baseURL }) => {
    const { token: paymentToken } = await tokenize(page, cards.declined)
    const res = await page.request.post('/api/orders', {
      data: { lines: carts.jacket, shippingMethod: 'standard', shippingAddress: home, paymentToken },
    })

    expect(res.status()).toBe(402)
    expect(await res.json()).toEqual({ error: 'Card declined' })

    const history = await (await page.request.get('/api/me/orders')).json()

    expect(history.items).toHaveLength(12)
    expect(history.items[0].id).toBe(1497)

    const product = await (await page.request.get('/api/products/1')).json()

    expect(product.variants.find((v: { id: string }) => v.id === '1-s-slate').stock).toBe(12)
    expect(await latestEmail(baseURL!, users.customer.email)).toBeNull()
  })
})
