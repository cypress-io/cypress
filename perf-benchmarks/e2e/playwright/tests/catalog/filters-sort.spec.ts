// bench-tags: dom, typing, navigation
import type { Page } from '@playwright/test'
import { expect, test } from '../../fixtures'

const expectSearch = (page: Page, search: string) => expect.poll(() => new URL(page.url()).search).toBe(search)
const cardIds = (page: Page) => page.getByTestId('product-card').evaluateAll((cards) => cards.map((card) => Number(card.getAttribute('data-id'))))
const amounts = async (page: Page) => (await page.getByTestId('product-card-price').allTextContents()).map((text) => Number(text.replace(/[$,]/g, '')))
const ratings = (page: Page) => page.getByTestId('product-card-rating').evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-rating'))))
const ascending = (values: number[]) => [...values].sort((a, b) => a - b)
const descending = (values: number[]) => [...values].sort((a, b) => b - a)

const category = (page: Page, name: string) => page.locator(`[data-test="catalog-category"][data-id="${name}"]`)
const facet = (page: Page, name: string) => page.locator(`[data-test="catalog-category-count"][data-id="${name}"]`)

test.describe('Catalog filters and sorting', () => {
  test.beforeEach(async ({ resetDb }) => {
    // Admin specs add, reprice and delete products, and every count below is a seed fact.
    await resetDb()
  })

  test('filters by a single category', async ({ page }) => {
    await page.goto('/products?page=3')
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 3 of 42')

    await category(page, 'Tents').check()

    await expectSearch(page, '?category=Tents')
    await expect(category(page, 'Tents')).toBeChecked()
    await expect(page.locator('[data-test="catalog-category"]:checked')).toHaveCount(1)
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 120 products')
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 1 of 5')

    const categories = page.getByTestId('product-card-category')

    await expect(categories).toHaveCount(24)
    for (const name of await categories.allTextContents()) expect(name).toBe('Tents')

    // Facet counts ignore the category filter itself.
    await expect(facet(page, 'Tents')).toHaveText('120')
    await expect(facet(page, 'Packs')).toHaveText('125')

    await category(page, 'Tents').uncheck()
    await expectSearch(page, '')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 1,000 products')
  })

  test('combines several categories', async ({ page }) => {
    await page.goto('/products')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 1,000 products')

    await category(page, 'Tents').check()
    await expectSearch(page, '?category=Tents')
    await category(page, 'Packs').check()

    await expectSearch(page, '?category=Tents&category=Packs')
    await expect(page.locator('[data-test="catalog-category"]:checked')).toHaveCount(2)
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 245 products')
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 1 of 11')
    expect((await cardIds(page)).slice(0, 4)).toEqual([3, 7, 13, 14])

    const categories = page.getByTestId('product-card-category')

    await expect(categories).toHaveCount(24)
    for (const name of await categories.allTextContents()) expect(['Tents', 'Packs']).toContain(name)

    await category(page, 'Tents').uncheck()
    await expectSearch(page, '?category=Packs')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 125 products')
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '13')
  })

  test('filters by a price range', async ({ page }) => {
    await page.goto('/products')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 1,000 products')

    await page.getByTestId('catalog-min-price').fill('50')
    await page.getByTestId('catalog-max-price').fill('100')

    await expectSearch(page, '?minPrice=50&maxPrice=100')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 190 products')
    await expect(page.getByTestId('product-card-price')).toHaveCount(24)
    for (const amount of await amounts(page)) {
      expect(amount).toBeGreaterThanOrEqual(50)
      expect(amount).toBeLessThanOrEqual(100)
    }
    await expect(facet(page, 'Tents')).toHaveText('3')
    await expect(facet(page, 'Accessories')).toHaveText('49')

    await page.getByTestId('catalog-max-price').fill('20')
    await expect(page.getByTestId('catalog-price-error')).toHaveText('Min price can\'t be more than max price')
    await expect(page.getByTestId('catalog-min-price')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByTestId('catalog-max-price')).toHaveAttribute('aria-invalid', 'true')
    await expectSearch(page, '?minPrice=50&maxPrice=100')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 190 products')
  })

  test('sorts by price from low to high', async ({ page }) => {
    await page.goto('/products')
    await expect(page.getByTestId('catalog-sort')).toHaveValue('relevance')

    await page.getByTestId('catalog-sort').selectOption('price-asc')

    await expectSearch(page, '?sort=price-asc')
    await expect(page.getByTestId('catalog-sort').locator('option:checked')).toHaveText('Price: low to high')
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '157')
    await expect(page.getByTestId('product-card-price').first()).toHaveText('$9.99')
    await expect(page.getByTestId('product-card-price')).toHaveCount(24)

    const prices = await amounts(page)

    expect(prices).toEqual(ascending(prices))
  })

  test('sorts by price from high to low', async ({ page }) => {
    await page.goto('/products')
    await expect(page.getByTestId('catalog-sort')).toHaveValue('relevance')

    await page.getByTestId('catalog-sort').selectOption({ label: 'Price: high to low' })

    await expectSearch(page, '?sort=price-desc')
    await expect(page.getByTestId('catalog-sort')).toHaveValue('price-desc')
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '77')
    expect((await cardIds(page)).slice(0, 3)).toEqual([77, 149, 193])
    await expect(page.getByTestId('product-card-price')).toHaveCount(24)

    const prices = await amounts(page)

    expect(prices.slice(0, 3)).toEqual([499.99, 499.99, 499.99])
    expect(prices).toEqual(descending(prices))
  })

  test('sorts by rating', async ({ page }) => {
    await page.goto('/products')
    await expect(page.getByTestId('catalog-sort')).toHaveValue('relevance')

    await page.getByTestId('catalog-sort').selectOption('rating')

    await expectSearch(page, '?sort=rating')
    await expect(page.getByTestId('catalog-sort').locator('option:checked')).toHaveText('Top rated')

    const first = page.getByTestId('product-card').first()

    await expect(first).toHaveAttribute('data-id', '171')
    await expect(first.getByTestId('product-card-name')).toHaveText('Juniper Hollow Fleece Hoodie')
    await expect(first.getByTestId('product-card-rating')).toContainText('5.0 (8)')
    await expect(page.getByTestId('product-card-rating')).toHaveCount(24)

    const values = await ratings(page)

    expect(values).toEqual(descending(values))
  })

  test('combines search, categories, a price limit and a sort order', async ({ page }) => {
    await page.goto('/products')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 1,000 products')

    await page.getByTestId('catalog-search').fill('summit')
    await expectSearch(page, '?q=summit')
    await category(page, 'Packs').check()
    await expectSearch(page, '?q=summit&category=Packs')
    await category(page, 'Tents').check()
    await expectSearch(page, '?q=summit&category=Packs&category=Tents')
    await page.getByTestId('catalog-max-price').fill('200')
    await expectSearch(page, '?q=summit&category=Packs&category=Tents&maxPrice=200')
    await page.getByTestId('catalog-sort').selectOption('price-asc')
    await expectSearch(page, '?q=summit&category=Packs&category=Tents&maxPrice=200&sort=price-asc')

    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–7 of 7 products')
    expect(await cardIds(page)).toEqual([283, 138, 981, 278, 965, 269, 638])
    for (const name of await page.getByTestId('product-card-category').allTextContents()) expect(['Packs', 'Tents']).toContain(name)
    expect(await amounts(page)).toEqual([43.99, 72.99, 108.99, 112.99, 133.99, 170.99, 183.99])
    await expect(facet(page, 'Packs')).toHaveText('5')
    await expect(facet(page, 'Tents')).toHaveText('2')
    await expect(facet(page, 'Jackets')).toHaveText('8')
  })

  test('resets the filters but keeps the sort order and page size', async ({ page }) => {
    const filtered = '?q=summit&category=Packs&minPrice=50&maxPrice=300&sort=price-desc&pageSize=48'
    const checked = page.locator('[data-test="catalog-category"]:checked')

    await page.goto(`/products${filtered}`)
    await expect(page.getByTestId('catalog-search')).toHaveValue('summit')
    await expect(checked).toHaveCount(1)
    await expect(checked).toHaveAttribute('data-id', 'Packs')
    await expect(page.getByTestId('catalog-min-price')).toHaveValue('50')
    await expect(page.getByTestId('catalog-max-price')).toHaveValue('300')
    await expect(page.getByTestId('catalog-sort')).toHaveValue('price-desc')
    await expect(page.getByTestId('catalog-page-size')).toHaveValue('48')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–11 of 11 products')
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '962')

    await page.getByTestId('catalog-clear-filters').click()

    await expectSearch(page, '?sort=price-desc&pageSize=48')
    await expect(page.getByTestId('catalog-search')).toHaveValue('')
    await expect(checked).toHaveCount(0)
    await expect(page.getByTestId('catalog-min-price')).toHaveValue('')
    await expect(page.getByTestId('catalog-max-price')).toHaveValue('')
    await expect(page.getByTestId('catalog-sort')).toHaveValue('price-desc')
    await expect(page.getByTestId('catalog-page-size')).toHaveValue('48')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–48 of 1,000 products')
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '77')
    await expect(page.getByTestId('catalog-clear-filters')).toHaveCount(0)

    await page.goBack()
    await expectSearch(page, filtered)
    await expect(category(page, 'Packs')).toBeChecked()
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–11 of 11 products')
  })
})
