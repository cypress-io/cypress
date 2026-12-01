// bench-tags: typing, intercept, timers, navigation, request
import type { Page } from '@playwright/test'
import { expect, test } from '../../fixtures'

const isProducts = (url: string | URL) => new URL(url).pathname === '/api/products'
const expectSearch = (page: Page, search: string) => expect.poll(() => new URL(page.url()).search).toBe(search)
const cardIds = (page: Page) => page.getByTestId('product-card').evaluateAll((cards) => cards.map((card) => Number(card.getAttribute('data-id'))))

test.describe('Catalog search', () => {
  test.beforeEach(async ({ resetDb }) => {
    // Admin specs add, reprice and delete products, and every count below is a seed fact.
    await resetDb()
  })

  test('sends a single debounced request while the user types quickly', async ({ page }) => {
    const requests: URL[] = []

    await page.route(isProducts, async (route) => {
      requests.push(new URL(route.request().url()))
      await route.continue()
    })
    await page.clock.install({ time: new Date('2026-11-01T12:00:00Z') })
    await page.clock.pauseAt(new Date('2026-11-01T12:00:01Z'))
    await page.goto('/products')
    await expect(page.getByTestId('product-card')).toHaveCount(24)
    expect(requests).toHaveLength(1)

    const search = page.getByTestId('catalog-search')

    await search.pressSequentially('gran')
    await page.clock.runFor(200)
    await search.pressSequentially('ite')
    await page.clock.runFor(299)
    await expectSearch(page, '')
    expect(requests).toHaveLength(1)

    const searched = page.waitForResponse((res) => isProducts(res.url()))

    await page.clock.runFor(1)
    await expectSearch(page, '?q=granite')
    expect(new URL((await searched).url()).searchParams.get('q')).toBe('granite')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 36 products')
    expect(requests).toHaveLength(2)
  })

  test('shows only products that match the query', async ({ page }) => {
    await page.goto('/products')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 1,000 products')

    await page.getByTestId('catalog-search').fill('headlamp')

    await expectSearch(page, '?q=headlamp')
    await expect(page.getByTestId('catalog-query')).toHaveText('headlamp')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–13 of 13 products')

    const names = page.getByTestId('product-card-name')

    await expect(names).toHaveCount(13)
    for (const name of await names.allTextContents()) expect(name).toMatch(/\bHeadlamp\b/)

    await expect(page.locator('[data-test="catalog-category-count"][data-id="Accessories"]')).toHaveText('13')
    await expect(page.locator('[data-test="catalog-category-count"][data-id="Tents"]')).toHaveText('0')
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 1 of 1')
  })

  test('shows the empty state when nothing matches', async ({ page }) => {
    await page.goto('/products')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 1,000 products')

    await page.getByTestId('catalog-search').fill('snowshoes')

    await expectSearch(page, '?q=snowshoes')
    await expect(page.getByTestId('catalog-empty')).toBeVisible()
    await expect(page.getByTestId('catalog-empty')).toContainText('No products match your filters')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('')
    await expect(page.getByTestId('catalog-grid')).toHaveCount(0)
    await expect(page.getByTestId('catalog-pagination')).toHaveCount(0)

    const counts = page.getByTestId('catalog-category-count')

    await expect(counts).toHaveCount(8)
    for (const count of await counts.allTextContents()) expect(count).toBe('0')

    await page.getByTestId('catalog-empty-clear').click()
    await expectSearch(page, '')
    await expect(page.getByTestId('catalog-search')).toHaveValue('')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 1,000 products')
  })

  test('restores the full catalog when the search is cleared', async ({ page }) => {
    await page.goto('/products?q=granite')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 36 products')
    await expect(page.getByTestId('catalog-clear-filters')).toBeVisible()

    await page.getByTestId('catalog-search').fill('')

    await expectSearch(page, '')
    await expect(page.getByTestId('catalog-query')).toHaveCount(0)
    await expect(page.getByTestId('catalog').locator('h1')).toHaveText('Shop all gear')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 1,000 products')
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '1')
    await expect(page.getByTestId('catalog-clear-filters')).toHaveCount(0)
  })

  test('keeps the query in the URL for deep links, back navigation and reloads', async ({ page }) => {
    const search = page.getByTestId('catalog-search')
    const resultCount = page.getByTestId('catalog-result-count')
    const firstCard = page.getByTestId('product-card').first()

    await page.goto('/products?q=granite')
    await expect(search).toHaveValue('granite')
    await expect(page.getByTestId('catalog-query')).toHaveText('granite')
    await expect(resultCount).toHaveText('Showing 1–24 of 36 products')
    expect((await cardIds(page)).slice(0, 3)).toEqual([2, 16, 24])

    await search.fill('summit')
    await expectSearch(page, '?q=summit')
    await expect(resultCount).toHaveText('Showing 1–24 of 46 products')
    await expect(firstCard).toHaveAttribute('data-id', '1')

    await page.goBack()
    await expectSearch(page, '?q=granite')
    await expect(search).toHaveValue('granite')
    await expect(resultCount).toHaveText('Showing 1–24 of 36 products')
    await expect(firstCard).toHaveAttribute('data-id', '2')

    await page.reload()
    await expectSearch(page, '?q=granite')
    await expect(search).toHaveValue('granite')
    await expect(resultCount).toHaveText('Showing 1–24 of 36 products')
  })

  test('matches the query regardless of letter case', async ({ page, request }) => {
    await page.goto('/products')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 1,000 products')

    await page.getByTestId('catalog-search').fill('SUMMIT Ridge')

    await expectSearch(page, '?q=SUMMIT+Ridge')
    await expect(page.getByTestId('catalog-query')).toHaveText('SUMMIT Ridge')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–3 of 3 products')
    await expect(page.getByTestId('product-card-name').first()).toHaveText('Summit Ridge Shell Jacket')

    const res = await request.get('/api/products', { params: { q: 'summit ridge' } })
    const lowerCaseIds = ((await res.json()).items as Array<{ id: number }>).map((item) => item.id)

    expect(lowerCaseIds).toEqual([1, 138, 610])
    expect(await cardIds(page)).toEqual(lowerCaseIds)
  })

  test('takes a header search to the catalog', async ({ page }) => {
    await page.goto('/faq')
    await page.getByTestId('header-search-input').fill('  Granite  ')
    await page.getByTestId('header-search-submit').click()

    await expect(page).toHaveURL(/\/products\?q=Granite$/)
    await expect(page).toHaveTitle('Shop all gear · Fernhill Outfitters')
    await expect(page.getByTestId('nav-products')).toHaveClass(/\bactive\b/)
    await expect(page.getByTestId('header-search-input')).toHaveValue('')
    await expect(page.getByTestId('catalog-search')).toHaveValue('Granite')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 36 products')

    // A header search from a filtered catalog starts a fresh search.
    await page.locator('[data-test="catalog-category"][data-id="Footwear"]').check()
    await expectSearch(page, '?q=Granite&category=Footwear')
    await page.getByTestId('header-search-input').fill('stove')
    await page.getByTestId('header-search-input').press('Enter')
    await expectSearch(page, '?q=stove')
    await expect(page.getByTestId('catalog-search')).toHaveValue('stove')
    await expect(page.locator('[data-test="catalog-category"]:checked')).toHaveCount(0)
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–23 of 23 products')
  })

  test('handles special characters in the query', async ({ page }) => {
    const loaded = page.waitForResponse((res) => isProducts(res.url()))

    await page.goto('/products')
    await loaded

    const searched = page.waitForRequest((req) => isProducts(req.url()) && new URL(req.url()).searchParams.has('q'))

    await page.getByTestId('catalog-search').fill('tent & tarp 100%')

    await expectSearch(page, '?q=tent+%26+tarp+100%25')

    const params = new URL((await searched).url()).searchParams

    expect(params.get('q')).toBe('tent & tarp 100%')
    expect([...params.keys()]).toEqual(['q', 'page', 'pageSize'])
    await expect(page.getByTestId('catalog-query')).toHaveText('tent & tarp 100%')
    await expect(page.getByTestId('catalog-empty')).toBeVisible()

    await page.getByTestId('catalog-search').fill('two-door')
    await expectSearch(page, '?q=two-door')

    const cards = page.getByTestId('product-card')

    await expect(cards).toHaveCount(1)
    await expect(cards).toHaveAttribute('data-id', '3')
    await expect(page.getByTestId('product-card-name')).toHaveText('Cascade Crest Backpacking Tent')
  })
})
