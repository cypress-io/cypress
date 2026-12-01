// bench-tags: dom, intercept, navigation, typing
import type { Page, Request, Response } from '@playwright/test'
import { expect, test } from '../../fixtures'
import carts from '../../../cypress/fixtures/product-cart-carts.json'

const isPost = (path: string) => (res: Response) => res.request().method() === 'POST' && new URL(res.url()).pathname === path
const isQuote = isPost('/api/cart/quote')
const isPromo = isPost('/api/cart/promo')

const line = (page: Page, variantId: string) => page.locator(`[data-test="cart-line"][data-id="${variantId}"]`)
const storedCart = (page: Page) => page.evaluate(() => JSON.parse(String(window.localStorage.getItem('fh_cart'))))

test.describe('Cart', () => {
  test.beforeEach(async ({ resetDb }) => {
    // Quotes use live prices and stock, which admin and checkout specs change.
    await resetDb()
  })

  test('adding several items updates the header badge', async ({ page }) => {
    const badge = page.getByTestId('header-cart-count')

    await page.goto('/')
    await expect(badge).toHaveCount(0)

    await page.locator('[data-test="home-featured-grid"] [data-test="product-card"][data-id="14"]').getByTestId('product-card-add').click()
    await expect(page.getByTestId('toast-message')).toHaveText('Glacier Mesa Backpacking Tent added to your cart')
    await expect(badge).toHaveText('1')

    await page.locator('[data-test="home-featured-grid"] [data-test="product-card"][data-id="1"]').getByTestId('product-card-name').click()
    await expect(page).toHaveURL(/\/products\/1$/)
    await expect(page.getByTestId('product-title')).toHaveText('Summit Ridge Shell Jacket')
    await page.getByTestId('product-qty-increase').click()
    await page.getByTestId('product-add-to-cart').click()
    await expect(badge).toHaveText('3')

    await page.goto('/products/4')
    await expect(page.getByTestId('product-title')).toHaveText('Basalt Point Titanium Pot')
    await page.getByTestId('product-add-to-cart').click()
    await expect(badge).toHaveText('4')
    await expect(page.getByTestId('header-cart')).toHaveAttribute('aria-label', 'Cart, 4 items')
    await page.getByTestId('header-cart').click()

    await expect(page).toHaveURL(/\/cart$/)
    await expect(page.getByTestId('cart-line')).toHaveCount(3)
    await expect(page.getByTestId('cart-item-count')).toHaveText('4 items')
    await expect(line(page, '1-s-slate').getByTestId('cart-line-qty')).toHaveText('2')
    await expect(line(page, '14-1p').getByTestId('cart-line-qty')).toHaveText('1')
    await expect(line(page, '4-default').getByTestId('cart-line-qty')).toHaveText('1')
    expect(await storedCart(page)).toEqual([
      { productId: 14, variantId: '14-1p', qty: 1 },
      { productId: 1, variantId: '1-s-slate', qty: 2 },
      { productId: 4, variantId: '4-default', qty: 1 },
    ])
  })

  test('a quantity change re-quotes and updates the subtotal', async ({ page, seedCart }) => {
    await seedCart(carts.jacketAndPots)

    let quote = page.waitForResponse(isQuote)

    await page.goto('/cart')
    expect((await (await quote).json()).subtotal).toBe(279.97)
    await expect(page.getByTestId('cart-subtotal')).toHaveText('$279.97')

    const pots = line(page, '4-default')

    await expect(pots.getByTestId('cart-line-price')).toHaveText('$44.99')
    await expect(pots.getByTestId('cart-line-total')).toHaveText('$89.98')
    quote = page.waitForResponse(isQuote)
    await pots.getByTestId('cart-line-increase').click()
    await expect(pots.getByTestId('cart-line-qty')).toHaveText('3')

    const increased = await quote

    expect(increased.request().postDataJSON()).toEqual({
      lines: [
        { productId: 1, variantId: '1-s-slate', qty: 1 },
        { productId: 4, variantId: '4-default', qty: 3 },
      ],
      shippingMethod: 'standard',
    })
    expect(await increased.json()).toMatchObject({ itemCount: 4, subtotal: 324.96, shipping: 0, total: 324.96 })
    await expect(pots.getByTestId('cart-line-total')).toHaveText('$134.97')
    await expect(page.getByTestId('cart-subtotal')).toHaveText('$324.96')
    await expect(page.getByTestId('cart-item-count')).toHaveText('4 items')
    await expect(page.getByTestId('cart-total')).toHaveText('$324.96')
    await expect(page.getByTestId('header-cart-count')).toHaveText('4')

    quote = page.waitForResponse(isQuote)
    await pots.getByTestId('cart-line-decrease').click()
    expect((await quote).request().postDataJSON().lines[1].qty).toBe(2)
    await expect(page.getByTestId('cart-subtotal')).toHaveText('$279.97')
    await expect(page.getByTestId('cart-summary')).toHaveAttribute('data-state', 'ready')
  })

  test('removing an item re-quotes the cart', async ({ page, seedCart }) => {
    await seedCart(carts.jacketAndPots)

    let quote = page.waitForResponse(isQuote)

    await page.goto('/cart')
    await quote
    await expect(page.getByTestId('cart-line')).toHaveCount(2)
    await expect(page.getByTestId('header-cart-count')).toHaveText('3')

    quote = page.waitForResponse(isQuote)
    await line(page, '1-s-slate').getByTestId('cart-line-remove').click()

    const toast = page.getByTestId('toast')

    await expect(toast).toHaveAttribute('data-variant', 'info')
    await expect(toast.getByTestId('toast-message')).toHaveText('Removed Summit Ridge Shell Jacket from your cart')
    await expect(page.getByTestId('cart-line')).toHaveCount(1)
    await expect(page.getByTestId('cart-line')).toHaveAttribute('data-id', '4-default')
    await expect(page.getByTestId('header-cart-count')).toHaveText('2')
    expect((await quote).request().postDataJSON().lines).toHaveLength(1)
    await expect(page.getByTestId('cart-item-count')).toHaveText('2 items')
    await expect(page.getByTestId('cart-subtotal')).toHaveText('$89.98')
    expect(await storedCart(page)).toEqual([{ productId: 4, variantId: '4-default', qty: 2 }])
  })

  test('an empty cart shows the empty state', async ({ page }) => {
    const quoteRequests: Request[] = []

    page.on('request', (req) => {
      if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/cart/quote') quoteRequests.push(req)
    })
    await page.goto('/cart')

    await expect(page).toHaveTitle('Your cart · Fernhill Outfitters')

    const empty = page.getByTestId('cart-empty')

    await expect(empty.locator('h1')).toHaveText('Your cart is empty')
    await expect(empty.getByTestId('cart-continue-shopping')).toHaveAttribute('href', '/products')
    await expect(page.getByTestId('cart-page')).toHaveCount(0)
    await expect(page.getByTestId('header-cart-count')).toHaveCount(0)
    await expect(page.getByTestId('header-cart')).toHaveAttribute('aria-label', 'Cart, 0 items')
    expect(quoteRequests).toHaveLength(0)

    await page.getByTestId('cart-continue-shopping').click()
    await expect(page).toHaveURL(/\/products$/)
    await expect(page.getByTestId('product-card')).toHaveCount(24)
  })

  test('the cart persists across a reload', async ({ page }) => {
    await page.goto('/products/4')
    await expect(page.getByTestId('product-title')).toHaveText('Basalt Point Titanium Pot')
    await page.getByTestId('product-add-to-cart').click()

    let quote = page.waitForResponse(isQuote)

    await page.getByTestId('header-cart').click()
    await quote

    quote = page.waitForResponse(isQuote)
    await line(page, '4-default').getByTestId('cart-line-increase').click()
    expect((await (await quote).json()).subtotal).toBe(89.98)
    await expect(page.getByTestId('cart-subtotal')).toHaveText('$89.98')

    quote = page.waitForResponse(isQuote)
    await page.reload()
    expect((await quote).request().postDataJSON().lines).toEqual([{ productId: 4, variantId: '4-default', qty: 2 }])
    await expect(page).toHaveURL(/\/cart$/)
    await expect(line(page, '4-default').getByTestId('cart-line-qty')).toHaveText('2')
    await expect(page.getByTestId('cart-subtotal')).toHaveText('$89.98')
    await expect(page.getByTestId('header-cart-count')).toHaveText('2')
    expect(await storedCart(page)).toEqual([{ productId: 4, variantId: '4-default', qty: 2 }])
  })

  test('SAVE10 applies 10%', async ({ page, seedCart }) => {
    await seedCart(carts.twoJackets)

    let quote = page.waitForResponse(isQuote)

    await page.goto('/cart')
    await quote
    await expect(page.getByTestId('cart-subtotal')).toHaveText('$379.98')
    await expect(page.getByTestId('cart-discount')).toHaveCount(0)

    const promo = page.waitForResponse(isPromo)

    quote = page.waitForResponse(isQuote)
    await page.getByTestId('cart-promo-input').fill('save10')
    await page.getByTestId('cart-promo-apply').click()

    const promoResponse = await promo

    expect(promoResponse.request().postDataJSON()).toEqual({ code: 'save10' })
    expect(promoResponse.status()).toBe(200)
    expect(await promoResponse.json()).toEqual({ code: 'SAVE10', kind: 'percent', value: 10, description: '10% off your order' })
    expect((await quote).request().postDataJSON().promoCode).toBe('SAVE10')

    await expect(page.getByTestId('cart-promo-applied')).toContainText('10% off your order')
    await expect(page.getByTestId('cart-promo-code')).toHaveText('SAVE10')
    await expect(page.getByTestId('cart-discount')).toHaveText('$38.00')
    await expect(page.getByTestId('cart-shipping')).toHaveText('Free')
    await expect(page.getByTestId('cart-total')).toHaveText('$341.98')
    expect(await page.evaluate(() => window.localStorage.getItem('fh_promo'))).toBe('SAVE10')
  })

  test('EXPIRED20 and an unknown code show their errors', async ({ page, seedCart }) => {
    const quoteRequests: Request[] = []

    page.on('request', (req) => {
      if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/cart/quote') quoteRequests.push(req)
    })
    await seedCart(carts.twoJackets)

    const quote = page.waitForResponse(isQuote)

    await page.goto('/cart')
    await quote

    const input = page.getByTestId('cart-promo-input')
    let promo = page.waitForResponse(isPromo)

    await input.fill('EXPIRED20')
    await page.getByTestId('cart-promo-apply').click()
    expect((await promo).status()).toBe(400)
    await expect(page.getByTestId('cart-promo-error')).toHaveText('This code has expired')
    await expect(input).toHaveAttribute('aria-invalid', 'true')

    promo = page.waitForResponse(isPromo)
    await input.fill(carts.unknownPromoCode)
    await page.getByTestId('cart-promo-apply').click()

    const notFound = await promo

    expect(notFound.request().postDataJSON()).toEqual({ code: carts.unknownPromoCode })
    expect(notFound.status()).toBe(404)
    expect(await notFound.json()).toEqual({ error: 'Code not found' })
    await expect(page.getByTestId('cart-promo-error')).toHaveText('Code not found')

    await expect(page.getByTestId('cart-promo-applied')).toHaveCount(0)
    await expect(page.getByTestId('cart-discount')).toHaveCount(0)
    await expect(page.getByTestId('cart-total')).toHaveText('$379.98')
    expect(quoteRequests).toHaveLength(1)
    expect(await page.evaluate(() => window.localStorage.getItem('fh_promo'))).toBeNull()
  })

  test('FREESHIP zeroes shipping', async ({ page, seedCart }) => {
    await seedCart(carts.onePot)

    let quote = page.waitForResponse(isQuote)

    await page.goto('/cart')
    await quote
    await expect(page.getByTestId('cart-shipping')).toHaveText('$5.99')
    await expect(page.getByTestId('cart-total')).toHaveText('$50.98')
    await expect(page.getByTestId('cart-free-shipping-hint')).toHaveText('Free standard shipping on orders over $100.00.')

    quote = page.waitForResponse(isQuote)
    await page.getByTestId('cart-shipping-method').selectOption('express')
    expect((await quote).request().postDataJSON().shippingMethod).toBe('express')
    await expect(page.getByTestId('cart-shipping')).toHaveText('$14.99')
    await expect(page.getByTestId('cart-total')).toHaveText('$59.98')
    await expect(page.getByTestId('cart-free-shipping-hint')).toHaveCount(0)

    quote = page.waitForResponse(isQuote)
    await page.getByTestId('cart-promo-input').fill('FREESHIP')
    await page.getByTestId('cart-promo-apply').click()

    const freeShipping = await quote

    expect(freeShipping.request().postDataJSON()).toMatchObject({ promoCode: 'FREESHIP', shippingMethod: 'express' })
    expect(await freeShipping.json()).toMatchObject({ subtotal: 44.99, discount: 0, shipping: 0, total: 44.99 })
    await expect(page.getByTestId('cart-promo-code')).toHaveText('FREESHIP')
    await expect(page.getByTestId('cart-shipping')).toHaveText('Free')
    await expect(page.getByTestId('cart-discount')).toHaveCount(0)
    await expect(page.getByTestId('cart-total')).toHaveText('$44.99')
  })
})
