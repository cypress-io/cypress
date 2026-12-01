// bench-tags: dom, navigation
import type { Page } from '@playwright/test'
import { expect, test } from '../../fixtures'

const expectSearch = (page: Page, search: string) => expect.poll(() => new URL(page.url()).search).toBe(search)
const dataIds = (page: Page, id: string) => page.getByTestId(id).evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-id'))))
const pageButton = (page: Page, n: number) => page.locator(`[data-test="catalog-page"][data-id="${n}"]`)
const currentPage = (page: Page) => page.locator('[data-test="catalog-page"][aria-current="page"]')
const scrollY = (page: Page) => page.evaluate(() => window.scrollY)
const scrollToBottom = (page: Page) => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))

test.describe('Catalog pagination', () => {
  test.beforeEach(async ({ resetDb }) => {
    // Admin specs add and delete products, which would change the page count.
    await resetDb()
  })

  test('moves to the next and the previous page', async ({ page }) => {
    await page.goto('/products')
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 1 of 42')
    await expect(page.getByTestId('catalog-page-prev')).toBeDisabled()

    await page.getByTestId('catalog-page-next').click()

    await expectSearch(page, '?page=2')
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 2 of 42')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 25–48 of 1,000 products')
    await expect(page.getByTestId('product-card')).toHaveCount(24)
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '25')
    await expect(page.getByTestId('catalog-page-prev')).toBeEnabled()

    await page.getByTestId('catalog-page-prev').click()

    await expectSearch(page, '')
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 1 of 42')
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '1')
    await expect(page.getByTestId('catalog-page-prev')).toBeDisabled()
  })

  test('jumps to a numbered page', async ({ page }) => {
    await page.goto('/products')
    await expect.poll(() => dataIds(page, 'catalog-page')).toEqual([1, 2, 42])
    await expect(currentPage(page)).toHaveAttribute('data-id', '1')

    await pageButton(page, 2).click()
    await expectSearch(page, '?page=2')
    await expect.poll(() => dataIds(page, 'catalog-page')).toEqual([1, 2, 3, 42])

    await pageButton(page, 3).click()
    await expectSearch(page, '?page=3')
    await expect.poll(() => dataIds(page, 'catalog-page')).toEqual([1, 2, 3, 4, 42])
    await expect(currentPage(page)).toHaveCount(1)
    await expect(currentPage(page)).toHaveAttribute('data-id', '3')
    await expect(page.getByTestId('catalog-pagination').locator('.ellipsis')).toHaveCount(1)
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 49–72 of 1,000 products')
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '49')
  })

  test('changes the page size and starts again from page 1', async ({ page }) => {
    await page.goto('/products?page=3')
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 3 of 42')
    await expect(page.getByTestId('catalog-page-size')).toHaveValue('24')

    await page.getByTestId('catalog-page-size').selectOption('48')

    await expectSearch(page, '?pageSize=48')
    await expect(page.getByTestId('product-card')).toHaveCount(48)
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–48 of 1,000 products')
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 1 of 21')

    await page.getByTestId('catalog-page-size').selectOption('96')

    await expectSearch(page, '?pageSize=96')
    await expect(page.getByTestId('product-card')).toHaveCount(96)
    await expect(page.getByTestId('product-card').last()).toHaveAttribute('data-id', '96')
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 1 of 11')
    await expect(page.getByTestId('catalog-page').last()).toHaveAttribute('data-id', '11')
  })

  test('shows a partial last page', async ({ page }) => {
    await page.goto('/products')
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 1 of 42')

    await pageButton(page, 42).click()

    await expectSearch(page, '?page=42')
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 42 of 42')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 985–1,000 of 1,000 products')
    await expect.poll(() => dataIds(page, 'product-card')).toEqual(Array.from({ length: 16 }, (_, i) => 985 + i))
    await expect(page.getByTestId('catalog-page-next')).toBeDisabled()
    await expect(page.getByTestId('catalog-page-prev')).toBeEnabled()
    await expect.poll(() => dataIds(page, 'catalog-page')).toEqual([1, 41, 42])
    await expect(currentPage(page)).toHaveAttribute('data-id', '42')
  })

  test('opens a deep-linked page with its filters', async ({ page }) => {
    await page.goto('/products?category=Tents&page=3')

    await expect(page.locator('[data-test="catalog-category"][data-id="Tents"]')).toBeChecked()
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 3 of 5')
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 49–72 of 120 products')
    await expect(currentPage(page)).toHaveAttribute('data-id', '3')
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '376')

    await page.getByTestId('catalog-page-next').click()

    await expectSearch(page, '?category=Tents&page=4')
    await expect(page.getByTestId('catalog-page-status')).toHaveText('Page 4 of 5')
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '587')
  })

  test('scrolls back to the top when the page changes', async ({ page }) => {
    await page.goto('/products')
    await expect(page.getByTestId('product-card')).toHaveCount(24)

    await scrollToBottom(page)
    await expect.poll(() => scrollY(page)).toBeGreaterThan(1000)
    await page.getByTestId('catalog-page-next').click()

    await expectSearch(page, '?page=2')
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '25')
    await expect.poll(() => scrollY(page)).toBe(0)

    await scrollToBottom(page)
    await expect.poll(() => scrollY(page)).toBeGreaterThan(1000)
    await pageButton(page, 3).click()

    await expectSearch(page, '?page=3')
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '49')
    await expect.poll(() => scrollY(page)).toBe(0)
  })
})
