// bench-tags: navigation, dom
import type { Page } from '@playwright/test'
import { expect, test } from '../../fixtures'
import users from '../../../cypress/fixtures/users.json'

const ava = users.customer
const DEFAULT_PREFS = { theme: 'system', currency: 'USD', compact: false }
const LIGHT_BACKGROUND = 'rgb(251, 250, 247)'
const DARK_BACKGROUND = 'rgb(18, 24, 27)'

const storedItem = (page: Page, key: string) => page.evaluate((k) => window.localStorage.getItem(k), key)
const expectStoredPrefs = (page: Page, expected: typeof DEFAULT_PREFS) =>
  expect.poll(async () => JSON.parse(String(await storedItem(page, 'fh_prefs')))).toEqual(expected)

test.describe('Account preferences', () => {
  test.beforeEach(async ({ page, resetDb, loginAs }) => {
    await resetDb()
    await loginAs()
    await page.goto('/account/preferences')
    await expect(page.getByTestId('prefs-form')).toBeVisible()
  })

  test('switches the theme on html[data-theme] and saves it to localStorage', async ({ page }) => {
    const html = page.locator('html')
    const body = page.locator('body')

    await expect(page).toHaveTitle('Preferences · Fernhill Outfitters')
    await expect(html).toHaveAttribute('data-theme', 'system')
    await expect(page.getByTestId('prefs-theme-system')).toBeChecked()
    await expect(page.getByTestId('prefs-saved')).toHaveText('')

    await page.getByTestId('prefs-theme-dark').check()
    await expect(html).toHaveAttribute('data-theme', 'dark')
    await expect(body).toHaveCSS('background-color', DARK_BACKGROUND)
    await expect(page.getByTestId('prefs-saved')).toHaveText('Preferences saved')
    await expectStoredPrefs(page, { ...DEFAULT_PREFS, theme: 'dark' })

    await page.getByTestId('prefs-theme-light').check()
    await expect(html).toHaveAttribute('data-theme', 'light')
    await expect(body).toHaveCSS('background-color', LIGHT_BACKGROUND)
    await expectStoredPrefs(page, { ...DEFAULT_PREFS, theme: 'light' })
  })

  test('reformats prices on every page after a currency change', async ({ page }) => {
    const currency = page.getByTestId('prefs-currency')
    const example = page.getByTestId('prefs-currency-example')

    await expect(currency).toHaveValue('USD')
    await expect(example).toHaveText('$100.00')

    await currency.selectOption('EUR')
    await expect(example).toHaveText('€92.00')

    await page.getByTestId('account-nav-orders').click()
    await expect(page.locator('[data-test="account-order-row"][data-id="1497"]').getByTestId('account-order-total')).toHaveText('€949.38')

    await page.goto('/products/1')
    await expect(page.getByTestId('product-title')).toHaveText('Summit Ridge Shell Jacket')
    await expect(page.getByTestId('product-price')).toHaveText('€174.79')

    await page.goto('/account/preferences')
    await expect(currency).toHaveValue('EUR')
    await currency.selectOption('GBP')
    await expect(example).toHaveText('£79.00')

    const search = page.getByTestId('header-search-input')

    await search.fill('summit')
    await search.press('Enter')
    await expect(page).toHaveURL(/\/products\?q=summit$/)
    await expect(page.locator('[data-test="product-card"][data-id="1"]').getByTestId('product-card-price')).toHaveText('£150.09')
    await expectStoredPrefs(page, { ...DEFAULT_PREFS, currency: 'GBP' })
  })

  test('toggles compact mode on the body', async ({ page }) => {
    const body = page.locator('body')
    const compact = page.getByTestId('prefs-compact')

    await expect(body).not.toHaveClass(/\bcompact\b/)
    await expect(body).toHaveCSS('font-size', '16px')

    await expect(compact).not.toBeChecked()
    await compact.check()
    await expect(body).toHaveClass(/\bcompact\b/)
    await expect(body).toHaveCSS('font-size', '14px')
    await expectStoredPrefs(page, { ...DEFAULT_PREFS, compact: true })

    await compact.uncheck()
    await expect(body).not.toHaveClass(/\bcompact\b/)
    await expect(body).toHaveCSS('font-size', '16px')
    await expectStoredPrefs(page, DEFAULT_PREFS)
  })

  test('keeps the preferences after a reload', async ({ page }) => {
    const html = page.locator('html')
    const body = page.locator('body')

    await page.getByTestId('prefs-theme-dark').check()
    await page.getByTestId('prefs-currency').selectOption('EUR')
    await page.getByTestId('prefs-compact').check()
    await expect(body).toHaveClass(/\bcompact\b/)

    await page.reload()
    await expect(html).toHaveAttribute('data-theme', 'dark')
    await expect(body).toHaveClass(/\bcompact\b/)
    await expect(page.getByTestId('prefs-theme-dark')).toBeChecked()
    await expect(page.getByTestId('prefs-currency')).toHaveValue('EUR')
    await expect(page.getByTestId('prefs-compact')).toBeChecked()
    await expect(page.getByTestId('prefs-currency-example')).toHaveText('€92.00')
    await expect(page.getByTestId('prefs-saved')).toHaveText('')

    await page.goto('/')
    await expect(html).toHaveAttribute('data-theme', 'dark')
    await expect(body).toHaveClass(/\bcompact\b/)
    await expect(page.locator('[data-test="home-featured-grid"] [data-test="product-card"][data-id="1"]').getByTestId('product-card-price')).toHaveText('€174.79')
  })

  test('falls back to the defaults when localStorage is cleared', async ({ page }) => {
    await page.getByTestId('prefs-theme-dark').check()
    await page.getByTestId('prefs-currency').selectOption('GBP')
    await page.getByTestId('prefs-compact').check()
    await expect(page.locator('body')).toHaveClass(/\bcompact\b/)
    await expectStoredPrefs(page, { theme: 'dark', currency: 'GBP', compact: true })

    await page.evaluate(() => window.localStorage.clear())
    await page.reload()

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'system')
    await expect(page.locator('body')).not.toHaveClass(/\bcompact\b/)
    await expect(page.getByTestId('prefs-theme-system')).toBeChecked()
    await expect(page.getByTestId('prefs-currency')).toHaveValue('USD')
    await expect(page.getByTestId('prefs-compact')).not.toBeChecked()
    await expect(page.getByTestId('prefs-currency-example')).toHaveText('$100.00')
    await expect.poll(() => storedItem(page, 'fh_prefs')).toBeNull()
    // Clearing storage leaves the session cookie alone, so Ava is still signed in.
    await expect(page.getByTestId('account-email')).toHaveText(ava.email)
  })

  test('lists the stored keys with getAllLocalStorage', async ({ page, context, baseURL }) => {
    await page.getByTestId('prefs-theme-dark').check()
    await page.getByTestId('prefs-currency').selectOption('GBP')
    await page.getByTestId('prefs-compact').check()
    await expect(page.locator('body')).toHaveClass(/\bcompact\b/)

    await page.goto('/products/1')
    await expect(page.getByTestId('product-title')).toHaveText('Summit Ridge Shell Jacket')
    await expect(page.getByTestId('product-price')).toHaveText('£150.09')
    // The view is recorded once the product has loaded.
    await expect.poll(() => storedItem(page, 'fh_recent')).toBe('[1]')

    // The twin of cy.getAllLocalStorage(): every origin's localStorage.
    const { origins } = await context.storageState()
    const origin = new URL(String(baseURL)).origin

    expect(origins.map((entry) => entry.origin)).toEqual([origin])

    const storage = Object.fromEntries(origins[0].localStorage.map(({ name, value }) => [name, value]))

    expect(Object.keys(storage).sort()).toEqual(['fh_prefs', 'fh_recent'])
    expect(JSON.parse(storage.fh_prefs)).toEqual({ theme: 'dark', currency: 'GBP', compact: true })
    expect(JSON.parse(storage.fh_recent)).toEqual([1])
  })
})
