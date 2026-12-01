// bench-tags: intercept, request, dom, navigation
import type { Page } from '@playwright/test'
import { expect, test } from '../../fixtures'
import categories from '../../../cypress/fixtures/catalog-categories.json'
import emptyResponse from '../../../cypress/fixtures/catalog-empty.json'
import stubProducts from '../../../cypress/fixtures/catalog-stub-products.json'

const LOAD_ERROR = 'We couldn\'t load products. Check your connection and try again.'

const isProducts = (url: string | URL) => new URL(url).pathname === '/api/products'
const expectSearch = (page: Page, search: string) => expect.poll(() => new URL(page.url()).search).toBe(search)
const cardIds = (page: Page) => page.getByTestId('product-card').evaluateAll((cards) => cards.map((card) => Number(card.getAttribute('data-id'))))
const card = (page: Page, id: number) => page.locator(`[data-test="product-card"][data-id="${id}"]`)
// A 25% markdown, rounded to cents.
const salePrice = (price: number) => Math.round(price * 75) / 100

test.describe('Catalog with stubbed responses', () => {
  test.beforeEach(async ({ resetDb }) => {
    // The live responses below are checked against seed prices and counts.
    await resetDb()
  })

  test('renders exactly the products from a fixture stub', async ({ page }) => {
    await page.route(isProducts, (route) => route.fulfill({ json: stubProducts }))
    const stubbed = page.waitForResponse((res) => isProducts(res.url()))

    await page.goto('/products')
    await stubbed

    await expect(page.getByTestId('product-card')).toHaveCount(3)
    expect(await cardIds(page)).toEqual([1201, 1202, 1203])
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–3 of 3 products')
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 1 of 1')
    await expect(page.getByTestId('catalog-page-next')).toBeDisabled()

    const tent = card(page, 1201)

    await expect(tent.getByTestId('product-card-name')).toHaveText('Ptarmigan Ridge 2P Tent')
    await expect(tent.getByTestId('product-card-name')).toHaveAttribute('href', '/products/1201')
    await expect(tent.getByTestId('product-card-category')).toHaveText('Tents')
    await expect(tent.getByTestId('product-card-price')).toHaveText('$279.00')
    await expect(tent.getByTestId('product-card-price').locator('..')).toHaveText('From $279.00')
    await expect(tent.getByTestId('product-card-rating')).toHaveAttribute('data-rating', '4.6')
    await expect(tent.getByTestId('product-card-rating')).toContainText('4.6 (31)')
    await expect(tent.getByTestId('product-card-add')).toBeEnabled()
    await expect(tent.getByTestId('product-card-add')).toHaveText('Add to cart')

    const pack = card(page, 1202)

    await expect(pack.getByTestId('product-card-price')).toHaveText('$149.50')
    await expect(pack.getByTestId('product-card-price').locator('..')).toHaveText('$149.50')
    await expect(pack.getByTestId('product-card-rating')).toHaveAttribute('data-rating', '')
    await expect(pack.getByTestId('product-card-rating')).toHaveText('No reviews yet')

    const hoodie = card(page, 1203)

    await expect(hoodie.getByTestId('product-card-name')).toHaveText('Kestrel Point Merino Hoodie')
    await expect(hoodie.getByTestId('product-card-add')).toBeDisabled()
    await expect(hoodie.getByTestId('product-card-add')).toHaveText('Out of stock')

    await expect(page.locator('[data-test="catalog-category-count"][data-id="Tents"]')).toHaveText('1')
    await expect(page.locator('[data-test="catalog-category-count"][data-id="Kitchen"]')).toHaveText('0')
  })

  test('shows the empty state for an empty stubbed response', async ({ page }) => {
    let emptySearches = 0

    await page.route((url) => isProducts(url) && url.searchParams.get('q') === 'tent', (route) => {
      emptySearches++

      return route.fulfill({ json: emptyResponse })
    })
    const stubbed = page.waitForResponse((res) => isProducts(res.url()))

    await page.goto('/products?q=tent')
    await stubbed

    await expect(page.getByTestId('catalog-empty')).toBeVisible()
    await expect(page.getByTestId('catalog-empty')).toContainText('No products match your filters')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('')
    await expect(page.getByTestId('catalog-grid')).toHaveCount(0)

    const counts = page.getByTestId('catalog-category-count')

    await expect(counts).toHaveCount(8)
    for (const count of await counts.allTextContents()) expect(count).toBe('0')

    // Only the search is stubbed: clearing it loads the live catalog.
    await page.getByTestId('catalog-empty-clear').click()
    await expectSearch(page, '')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 1,000 products')
    expect(emptySearches).toBe(1)
  })

  test('recovers from a server error when Retry is clicked', async ({ page }) => {
    let failures = 0

    await page.route(isProducts, (route) => {
      failures++

      return route.fulfill({ status: 500, json: { error: 'Search is temporarily unavailable' } })
    }, { times: 1 })
    const failed = page.waitForResponse((res) => isProducts(res.url()))

    await page.goto('/products')
    expect((await failed).status()).toBe(500)

    await expect(page.getByTestId('catalog-error')).toBeVisible()
    await expect(page.getByTestId('catalog-error')).toContainText(LOAD_ERROR)
    await expect(page.getByTestId('catalog-grid')).toHaveCount(0)
    await expect(page.getByTestId('catalog-result-count')).toHaveText('')

    await page.getByTestId('catalog-retry').click()

    await expect(page.getByTestId('catalog-error')).toHaveCount(0)
    await expect(page.getByTestId('product-card')).toHaveCount(24)
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 1,000 products')
    expect(failures).toBe(1)
  })

  test('shows the loading skeleton until a slow response arrives', async ({ page }) => {
    await page.route(isProducts, async (route) => {
      // The twin of a StaticResponse `delay`: the network is slow, the test does not wait.
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.fulfill({ json: stubProducts })
    })
    const slow = page.waitForResponse((res) => isProducts(res.url()))

    await page.goto('/products')

    const skeleton = page.getByTestId('catalog-skeleton')

    await expect(skeleton).toBeVisible()
    await expect(skeleton.locator('.card-skeleton')).toHaveCount(12)
    await expect(skeleton.locator('..')).toHaveAttribute('aria-busy', 'true')
    await expect(page.getByTestId('catalog-grid')).toHaveCount(0)
    await expect(page.getByTestId('catalog-result-count')).toHaveText('')

    await slow

    await expect(skeleton).toHaveCount(0)
    await expect(page.getByTestId('catalog-grid').locator('..')).toHaveAttribute('aria-busy', 'false')
    await expect(page.getByTestId('product-card')).toHaveCount(3)
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–3 of 3 products')
  })

  test('shows the error state when the network request fails', async ({ page }) => {
    await page.goto('/products')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 1,000 products')
    await page.route((url) => isProducts(url) && url.searchParams.get('category') === 'Tents', (route) => route.abort('failed'))
    const offline = page.waitForEvent('requestfailed', (req) => isProducts(req.url()))

    await page.locator('[data-test="catalog-category"][data-id="Tents"]').check()

    expect((await offline).failure()).not.toBeNull()
    await expectSearch(page, '?category=Tents')
    await expect(page.getByTestId('catalog-error')).toBeVisible()
    await expect(page.getByTestId('catalog-error')).toContainText(LOAD_ERROR)
    await expect(page.getByTestId('catalog-grid')).toHaveCount(0)
    await expect(page.getByTestId('catalog-pagination')).toHaveCount(0)

    // Only Tents requests fail, so the other filters still work.
    await page.locator('[data-test="catalog-category"][data-id="Tents"]').uncheck()
    await expectSearch(page, '')
    await expect(page.getByTestId('catalog-error')).toHaveCount(0)
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 1,000 products')
  })

  test('renders prices rewritten in the live response', async ({ page, request }) => {
    await page.route(isProducts, async (route) => {
      const response = await route.fetch()
      const body = await response.json()

      body.items = body.items.map((item: { price: number }) => ({ ...item, price: salePrice(item.price) }))
      await route.fulfill({ response, json: body })
    })
    const rewritten = page.waitForResponse((res) => isProducts(res.url()))

    await page.goto('/products')

    expect((await (await rewritten).json()).items[0]).toMatchObject({ id: 1, price: 142.49 })
    await expect(card(page, 1).getByTestId('product-card-price')).toHaveText('$142.49')
    await expect(card(page, 2).getByTestId('product-card-price')).toHaveText('$172.49')
    await expect(card(page, 4).getByTestId('product-card-price')).toHaveText('$33.74')
    // The rewrite happened in the browser only.
    expect((await (await request.get('/api/products/1')).json()).price).toBe(189.99)
  })

  test('sends the filters as query parameters with JSON headers', async ({ page }) => {
    const first = page.waitForResponse((res) => isProducts(res.url()))

    await page.goto('/products?q=tent&category=Tents&sort=price-asc&pageSize=48')

    const response = await first
    const request = response.request()
    const url = new URL(request.url())

    expect(request.method()).toBe('GET')
    expect(url.pathname).toBe('/api/products')
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: 'tent', category: 'Tents', sort: 'price-asc', page: '1', pageSize: '48' })
    expect(request.headers()).toHaveProperty('accept', 'application/json')
    expect(response.status()).toBe(200)
    expect(response.headers()).toHaveProperty('cache-control', 'no-store')
    expect(response.headers()['content-type']).toMatch(/^application\/json/)
    expect(await response.json()).toMatchObject({ total: 120, page: 1, pageSize: 48, totalPages: 3, sort: 'price-asc' })
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–48 of 120 products')

    const second = page.waitForResponse((res) => isProducts(res.url()))

    await page.getByTestId('catalog-page-next').click()

    expect(Object.fromEntries(new URL((await second).url()).searchParams)).toEqual({ q: 'tent', category: 'Tents', sort: 'price-asc', page: '2', pageSize: '48' })
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 49–96 of 120 products')
  })

  test('renders a stubbed category list on the home page', async ({ page }) => {
    await page.route('**/api/categories', (route) => route.fulfill({ json: categories }))
    const stubbed = page.waitForResponse('**/api/categories')

    await page.goto('/')
    await stubbed

    const tiles = page.getByTestId('home-category')

    await expect(tiles).toHaveCount(3)
    expect(await tiles.evaluateAll((els) => els.map((el) => el.getAttribute('data-id')))).toEqual(['Sleeping', 'Tents', 'Kitchen'])
    await expect(page.getByTestId('home-category-count')).toHaveText(['42 products', '18 products', '1 product'])

    const kitchen = page.locator('[data-test="home-category"][data-id="Kitchen"]')

    await expect(kitchen).toHaveAttribute('href', '/products?category=Kitchen')
    await kitchen.click()

    await expect(page).toHaveURL(/\/products\?category=Kitchen$/)
    await expect(page.locator('[data-test="catalog-category"][data-id="Kitchen"]')).toBeChecked()
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 138 products')
  })
})
