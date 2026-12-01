// bench-tags: typing, intercept, navigation, dom
import type { Page } from '@playwright/test'
import { expect, test } from '../../fixtures'

const PAGE_IDS = [
  'page:/',
  'page:/products',
  'page:/cart',
  'page:/checkout',
  'page:/account',
  'page:/account/orders',
  'page:/account/addresses',
  'page:/account/preferences',
  'page:/account/data',
  'page:/journal',
  'page:/about',
  'page:/faq',
  'page:/contact',
]

const isPaletteSearch = (url: URL) => url.pathname === '/api/products' && url.searchParams.get('pageSize') === '5'
const itemIds = (page: Page, selector = '[data-test="palette-item"]') => page.locator(selector).evaluateAll((items) => items.map((item) => item.getAttribute('data-id')))
const selectedItem = (page: Page) => page.locator('[data-test="palette-item"][aria-selected="true"]')
const productItems = (page: Page) => page.locator('[data-test="palette-item"][data-kind="product"]')
const openPalette = (page: Page) => page.keyboard.press('Control+k')

async function recentQueries (page: Page, origin: string): Promise<unknown> {
  const { origins } = await page.context().storageState()
  const value = origins.find((o) => o.origin === origin)?.localStorage.find((item) => item.name === 'fh_palette_recent')?.value

  return JSON.parse(String(value))
}

test.describe('Command palette', () => {
  test.beforeEach(async ({ resetDb }) => {
    // Product search results come from the seed, which admin specs change.
    await resetDb()
  })

  test('opens with Ctrl+K', async ({ page }) => {
    await page.goto('/faq')
    await expect(page.getByTestId('faq')).toBeVisible()
    await expect(page.getByTestId('palette')).toHaveCount(0)

    await openPalette(page)

    await expect(page.getByTestId('palette')).toBeVisible()
    await expect(page.getByTestId('palette')).toHaveAttribute('role', 'dialog')
    await expect(page.getByTestId('palette-input')).toBeFocused()
    await expect(page.getByTestId('palette-input')).toHaveValue('')
    await expect(page.getByTestId('palette-group-recent')).toHaveCount(0)
    await expect(page.getByTestId('palette-group-page')).toHaveText('Pages')
    await expect(page.getByTestId('palette-item')).toHaveCount(PAGE_IDS.length)
    expect(await itemIds(page)).toEqual(PAGE_IDS)
    await expect(selectedItem(page)).toHaveCount(1)
    await expect(selectedItem(page)).toHaveAttribute('data-id', 'page:/')

    // A mousedown on the backdrop closes it; the shortcut also works from a text field.
    await page.getByTestId('palette-backdrop').click({ position: { x: 0, y: 0 } })
    await expect(page.getByTestId('palette')).toHaveCount(0)
    await page.getByTestId('header-search-input').press('Control+k')
    await expect(page.getByTestId('palette-input')).toBeFocused()
    await expect(page.getByTestId('header-search-input')).toHaveValue('')
  })

  test('filters pages and products as the user types', async ({ page }) => {
    const searches: string[] = []

    page.on('request', (req) => {
      const url = new URL(req.url())

      if (isPaletteSearch(url)) searches.push(String(url.searchParams.get('q')))
    })
    await page.goto('/')
    await openPalette(page)

    await page.getByTestId('palette-input').pressSequentially('ord')

    // No debounce: one product search per keystroke.
    await expect.poll(() => searches).toEqual(['o', 'or', 'ord'])
    await expect(productItems(page)).toHaveCount(5)
    expect(await itemIds(page)).toEqual(['page:/account/orders', 'product:9', 'product:56', 'product:68', 'product:116', 'product:120'])
    await expect(page.getByTestId('palette-group-page')).toHaveCount(1)
    await expect(page.getByTestId('palette-group-product')).toHaveCount(1)

    const fjord = page.locator('[data-test="palette-item"][data-id="product:9"]')

    await expect(fjord).toContainText('Fjord Bluff Wind Shell')
    await expect(fjord).toContainText('$104.99')
    await expect(page.getByTestId('palette-loading')).toHaveCount(0)

    await page.getByTestId('palette-input').press('ControlOrMeta+a')
    await page.getByTestId('palette-input').pressSequentially('snowshoe')
    await expect(page.getByTestId('palette-empty')).toHaveText('No results for “snowshoe”')
    await expect(page.getByTestId('palette-item')).toHaveCount(0)
  })

  test('moves the selection with ArrowDown and ArrowUp', async ({ page }) => {
    const input = page.getByTestId('palette-input')

    await page.goto('/')
    await openPalette(page)
    await expect(selectedItem(page)).toHaveAttribute('data-id', 'page:/')

    await input.press('ArrowDown')
    await input.press('ArrowDown')
    await expect(selectedItem(page)).toHaveAttribute('data-id', 'page:/cart')
    await expect(input).toHaveAttribute('aria-activedescendant', 'palette-opt-2')

    await input.press('ArrowUp')
    await expect(selectedItem(page)).toHaveAttribute('data-id', 'page:/products')

    // The selection wraps around at both ends.
    await input.press('ArrowUp')
    await input.press('ArrowUp')
    await expect(selectedItem(page)).toHaveAttribute('data-id', 'page:/contact')
    await expect(input).toHaveAttribute('aria-activedescendant', 'palette-opt-12')
    await input.press('ArrowDown')
    await expect(selectedItem(page)).toHaveCount(1)
    await expect(selectedItem(page)).toHaveAttribute('data-id', 'page:/')
  })

  test('opens the selected item with Enter', async ({ page }) => {
    const input = page.getByTestId('palette-input')

    await page.goto('/')
    await openPalette(page)
    await input.fill('summit')
    await expect(productItems(page)).toHaveCount(5)
    expect(await itemIds(page, '[data-test="palette-item"][data-kind="product"]')).toEqual(['product:1', 'product:39', 'product:86', 'product:121', 'product:138'])

    await input.press('ArrowDown')
    await input.press('ArrowDown')
    await expect(selectedItem(page)).toHaveAttribute('data-id', 'product:86')
    await expect(selectedItem(page)).toContainText('Summit Point Softshell Jacket')
    await input.press('Enter')

    await expect(page.getByTestId('palette')).toHaveCount(0)
    await expect(page).toHaveURL(/\/products\/86$/)
    await expect(page.getByTestId('product-title')).toHaveText('Summit Point Softshell Jacket')
    await expect(page).toHaveTitle('Summit Point Softshell Jacket · Fernhill Outfitters')

    await openPalette(page)
    await input.fill('faq')
    await input.press('Enter')
    await expect(page).toHaveURL(/\/faq$/)
    await expect(page.getByTestId('faq')).toBeVisible()
    await expect(page.getByTestId('palette')).toHaveCount(0)
  })

  test('closes with Escape without navigating or saving the query', async ({ page }) => {
    const input = page.getByTestId('palette-input')

    await page.goto('/about')
    await openPalette(page)
    await input.fill('tent')
    await expect(productItems(page)).toHaveCount(5)

    await input.press('Escape')

    await expect(page.getByTestId('palette')).toHaveCount(0)
    await expect(page.getByTestId('palette-backdrop')).toHaveCount(0)
    await expect(page).toHaveURL(/\/about$/)
    expect(await page.evaluate(() => window.localStorage.getItem('fh_palette_recent'))).toBeNull()

    // Reopening starts from an empty query.
    await page.getByTestId('palette-open').click()
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('')
    await expect(page.getByTestId('palette-item')).toHaveCount(PAGE_IDS.length)
  })

  test('keeps recent queries in localStorage across reloads', async ({ page, baseURL }) => {
    const origin = new URL(String(baseURL)).origin
    const input = page.getByTestId('palette-input')

    await page.goto('/')
    await openPalette(page)
    await input.fill('granite')
    await expect(productItems(page).first()).toHaveAttribute('data-id', 'product:2')
    await input.press('Enter')
    await expect(page).toHaveURL(/\/products\/2$/)
    await expect(page.getByTestId('product-title')).toHaveText('Granite Pass Hiking Boot')

    await openPalette(page)
    await input.fill('headlamp')
    await expect(productItems(page).first()).toHaveAttribute('data-id', 'product:152')
    await input.press('Enter')
    await expect(page).toHaveURL(/\/products\/152$/)
    await expect(page.getByTestId('product-title')).toHaveText('Larch Ridge Headlamp')

    expect(await recentQueries(page, origin)).toEqual(['headlamp', 'granite'])

    await page.reload()
    await expect(page.getByTestId('product-title')).toHaveText('Larch Ridge Headlamp')
    await openPalette(page)
    await expect(page.getByTestId('palette-group-recent')).toHaveText('Recent searches')
    await expect(page.locator('[data-test="palette-item"][data-kind="recent"]')).toHaveCount(2)
    expect(await itemIds(page, '[data-test="palette-item"][data-kind="recent"]')).toEqual(['recent:headlamp', 'recent:granite'])
    await expect(selectedItem(page)).toHaveAttribute('data-id', 'recent:headlamp')

    // Enter on a recent query fills the input instead of navigating.
    await input.press('ArrowDown')
    await input.press('Enter')
    await expect(input).toHaveValue('granite')
    await expect(productItems(page).first()).toHaveAttribute('data-id', 'product:2')
    await expect(page).toHaveURL(/\/products\/152$/)

    // Using it again moves it to the front without a duplicate.
    await input.press('Enter')
    await expect(page).toHaveURL(/\/products\/2$/)
    await expect(page.getByTestId('product-title')).toHaveText('Granite Pass Hiking Boot')
    expect(await recentQueries(page, origin)).toEqual(['granite', 'headlamp'])
  })
})
