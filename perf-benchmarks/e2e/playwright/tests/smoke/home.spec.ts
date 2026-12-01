// bench-tags: navigation, dom, typing
import { expect, test } from '../../fixtures'

const FEATURED_IDS = [1, 14, 27, 101, 233, 342, 518, 777]

test.describe('Home page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
  })

  test('shows the hero, the featured products in order and every category', async ({ page }) => {
    await expect(page).toHaveTitle('Fernhill Outfitters · Gear for every trail')
    await expect(page.getByTestId('home-hero-title')).toHaveText('Gear for every trail')

    const cards = page.getByTestId('home-featured-grid').getByTestId('product-card')

    await expect(cards).toHaveCount(8)
    expect(await cards.evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-id'))))).toEqual(FEATURED_IDS)

    const categories = page.getByTestId('home-category')

    await expect(categories).toHaveCount(8)
    await expect(categories.first()).toHaveAttribute('data-id', 'Jackets')
    await expect(categories.first()).toHaveAttribute('href', '/products?category=Jackets')
  })

  test('searches the catalog from the header', async ({ page }) => {
    const search = page.getByTestId('header-search-input')

    await search.fill('summit')
    await search.press('Enter')

    await expect(page).toHaveURL(/\/products\?q=summit$/)
    await expect(page.getByTestId('catalog-query')).toHaveText('summit')

    const first = page.getByTestId('product-card').first()

    await expect(first).toHaveAttribute('data-id', '1')
    await expect(first).toContainText('Summit Ridge Shell Jacket')
  })

  test('adds a featured product to the cart', async ({ page }) => {
    await expect(page.getByTestId('header-cart-count')).toHaveCount(0)

    await page.locator('[data-test="home-featured-grid"] [data-test="product-card"][data-id="1"]').getByTestId('product-card-add').click()

    await expect(page.getByTestId('toast-message')).toHaveText('Summit Ridge Shell Jacket added to your cart')
    await expect(page.getByTestId('header-cart-count')).toHaveText('1')
    expect(await page.evaluate(() => JSON.parse(String(window.localStorage.getItem('fh_cart'))))).toEqual([{ productId: 1, variantId: '1-s-slate', qty: 1 }])
  })
})
