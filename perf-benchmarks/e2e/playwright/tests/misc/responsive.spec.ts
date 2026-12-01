// bench-tags: dom, navigation, typing, files
import fs from 'fs'
import { devices } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../../fixtures'
import carts from '../../../cypress/fixtures/checkout-carts.json'

const MOBILE = { width: 390, height: 844 }
const ONE_TRACK = /^\S+$/
const TWO_TRACKS = /^\S+ \S+$/

const drawerLink = (page: Page, id: string) => page.locator(`[data-test="nav-drawer-link"][data-id="${id}"]`)
const expectPath = (page: Page, pathname: string) => expect(page).toHaveURL((url) => url.pathname === pathname)
const expectSearch = (page: Page, search: string) => expect(page).toHaveURL((url) => url.search === search)

/** The element's bounding box in the page's viewport. */
async function box (locator: Locator) {
  const rect = await locator.boundingBox()

  expect(rect).not.toBeNull()

  return { top: rect!.y, bottom: rect!.y + rect!.height, left: rect!.x, right: rect!.x + rect!.width }
}

const windowSize = (page: Page) => page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))

test.describe('Responsive layout', () => {
  test('swaps the nav for a hamburger and drawer on a phone', async ({ page }) => {
    await page.setViewportSize(MOBILE)
    await page.goto('/')

    await expect(page.getByTestId('home-hero-title')).toBeVisible()
    await expect(page.getByTestId('main-nav')).toBeHidden()
    await expect(page.getByTestId('header-search')).toBeHidden()
    await expect(page.getByTestId('palette-open')).toBeHidden()

    const toggle = page.getByTestId('nav-toggle')

    await expect(toggle).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.click()

    await expect(page.getByTestId('nav-drawer')).toBeVisible()
    await expect(page.getByTestId('nav-drawer')).toHaveAttribute('aria-modal', 'true')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(await page.getByTestId('nav-drawer-link').evaluateAll((links) => links.map((link) => link.getAttribute('data-id'))))
      .toEqual(['products', 'journal', 'about', 'faq', 'contact', 'cart', 'login'])

    await page.getByTestId('nav-drawer-search-input').fill('tent')
    await page.getByTestId('nav-drawer-search-input').press('Enter')
    await expect(page.getByTestId('nav-drawer')).toHaveCount(0)
    await expectSearch(page, '?q=tent')
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '3')

    await toggle.click()
    await drawerLink(page, 'journal').click()
    await expectPath(page, '/journal')
    await expect(page.getByTestId('nav-drawer')).toHaveCount(0)
    await expect(page).toHaveTitle('Journal · Fernhill Outfitters')
  })

  test('shops a product page with the iphone-x preset', async ({ page }) => {
    await page.setViewportSize(devices['iPhone X'].viewport)
    await page.goto('/products/1')

    expect(await windowSize(page)).toEqual({ width: 375, height: 812 })
    await expect(page.getByTestId('product-title')).toHaveText('Summit Ridge Shell Jacket')

    // One column: the buy box sits under the gallery instead of beside it.
    expect((await box(page.getByTestId('product-buy-box'))).top).toBeGreaterThanOrEqual((await box(page.getByTestId('product-gallery'))).bottom)

    await page.getByTestId('product-option-color').selectOption('Moss')
    await expect(page.getByTestId('product-price')).toHaveText('$199.99')
    await expect(page.getByTestId('product-sku')).toHaveText('FH-0001-S-MOS')
    await page.getByTestId('product-add-to-cart').click()
    await expect(page.getByTestId('toast-message')).toHaveText('Summit Ridge Shell Jacket added to your cart')
    await expect(page.getByTestId('header-cart-count')).toHaveText('1')

    await page.getByTestId('nav-toggle').click()
    await expect(drawerLink(page, 'cart')).toHaveText('Cart (1)')
    await drawerLink(page, 'cart').click()
    await expectPath(page, '/cart')
    await expect(page.locator('[data-test="cart-line"][data-id="1-s-moss"]')).toBeVisible()
    expect((await box(page.getByTestId('cart-summary'))).top).toBeGreaterThanOrEqual((await box(page.getByTestId('cart-lines'))).bottom)
  })

  test('lays out the catalog and checkout in tablet columns', async ({ page, loginAs, seedCart }) => {
    await page.setViewportSize(devices['iPad Mini'].viewport)
    await loginAs()
    await seedCart(carts.jacket)
    await page.goto('/products')

    await expect(page.getByTestId('nav-toggle')).toBeHidden()
    await expect(page.getByTestId('main-nav')).toBeVisible()
    await expect(page.getByTestId('product-card')).toHaveCount(24)
    await expect(page.getByTestId('catalog-grid')).toHaveCSS('grid-template-columns', TWO_TRACKS)
    expect((await box(page.getByTestId('catalog-grid'))).left).toBeGreaterThanOrEqual((await box(page.getByTestId('catalog-filters'))).right)

    await page.goto('/checkout')
    await expect(page.getByTestId('checkout-summary')).toHaveAttribute('data-state', 'ready')
    // Below 900 px the order summary drops under the form, which keeps two field columns.
    expect((await box(page.getByTestId('checkout-summary'))).top).toBeGreaterThanOrEqual((await box(page.getByTestId('checkout-shipping-form'))).bottom)
    expect((await box(page.getByTestId('checkout-email'))).top).toBe((await box(page.getByTestId('checkout-name'))).top)

    await page.setViewportSize(devices['iPad Mini landscape'].viewport)
    expect((await windowSize(page)).width).toBe(1024)
    expect((await box(page.getByTestId('checkout-summary'))).left).toBeGreaterThanOrEqual((await box(page.getByTestId('checkout-shipping-form'))).right)
  })

  test('scrolls the header away on a long phone page and brings it back when paging', async ({ page }) => {
    await page.setViewportSize(MOBILE)
    await page.goto('/products')

    const header = page.getByTestId('header')

    await expect(page.getByTestId('catalog-grid')).toHaveCSS('grid-template-columns', ONE_TRACK)
    await expect(header).toBeInViewport()

    await page.getByTestId('catalog-pagination').scrollIntoViewIfNeeded()
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(5000)
    await expect(header).not.toBeInViewport()

    await page.getByTestId('catalog-page-next').click()
    await expectSearch(page, '?page=2')
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
    await expect(header).toBeInViewport()
    await expect(page.getByTestId('nav-toggle')).toBeVisible()
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '25')
  })

  test('captures a screenshot of the mobile catalog', async ({ page }, testInfo) => {
    await page.setViewportSize(devices['iPhone SE'].viewport)
    await page.goto('/products?category=Tents')
    await expect(page.getByTestId('product-card')).toHaveCount(24)
    await expect(page.getByTestId('catalog-grid')).toHaveCSS('grid-template-columns', ONE_TRACK)

    const image = page.getByTestId('product-card-image').first()

    await expect(image).toBeVisible()
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)

    const file = testInfo.outputPath('responsive-mobile-catalog.png')
    const shot = await page.screenshot({ path: file })

    expect({ width: shot.readUInt32BE(16), height: shot.readUInt32BE(20) }).toEqual({ width: 320, height: 568 })

    // A PNG starts with an 8-byte signature; the IHDR chunk then holds width and height.
    const png = fs.readFileSync(file)

    expect(png.subarray(1, 4).toString('ascii')).toBe('PNG')
    expect(png.readUInt32BE(16)).toBe(320)
    expect(png.readUInt32BE(20)).toBe(568)
  })

  test('switches to the desktop header in landscape orientation', async ({ page }) => {
    await page.setViewportSize(devices['iPhone X'].viewport)
    await page.goto('/products')
    await expect(page.getByTestId('nav-toggle')).toBeVisible()
    await expect(page.getByTestId('catalog-grid')).toHaveCSS('grid-template-columns', ONE_TRACK)

    await page.setViewportSize(devices['iPhone X landscape'].viewport)
    expect(await windowSize(page)).toEqual({ width: 812, height: 375 })
    await expect(page.getByTestId('nav-toggle')).toBeHidden()

    const navLinks = page.getByTestId('main-nav').locator('a')

    await expect(navLinks).toHaveCount(5)

    for (const link of await navLinks.all()) await expect(link).toBeVisible()

    await expect(page.getByTestId('catalog-grid')).toHaveCSS('grid-template-columns', TWO_TRACKS)

    const search = page.getByTestId('header-search-input')

    await expect(search).toBeVisible()
    await search.fill('granite')
    await search.press('Enter')
    await expectSearch(page, '?q=granite')
    await expect(page.getByTestId('catalog-query')).toHaveText('granite')
    await expect(page.getByTestId('product-card').first()).toHaveAttribute('data-id', '2')
  })
})
