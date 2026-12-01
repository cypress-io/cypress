// bench-tags: navigation, dom, intercept, request, timers, typing
import type { Locator } from '@playwright/test'
import { expect, test } from '../../fixtures'

const dataIds = (items: Locator) => items.evaluateAll((els) => els.map((el) => el.getAttribute('data-id')))

test.describe('Product detail', () => {
  test.beforeEach(async ({ resetDb }) => {
    // Stock levels and prices are changed by checkout and admin specs; start from the seed.
    await resetDb()
  })

  test('renders product 1 details', async ({ page }) => {
    const productResponse = page.waitForResponse((res) => res.request().method() === 'GET' && new URL(res.url()).pathname === '/api/products/1')

    await page.goto('/products/1')

    const response = await productResponse
    const product = await response.json()

    expect(response.status()).toBe(200)
    expect(product).toMatchObject({ id: 1, name: 'Summit Ridge Shell Jacket', category: 'Jackets', reviewCount: 37 })
    await expect(page.getByTestId('product-description')).toHaveText(product.description)

    await expect(page).toHaveTitle('Summit Ridge Shell Jacket · Fernhill Outfitters')
    await expect(page.getByTestId('product-page')).toHaveAttribute('data-id', '1')
    await expect(page.getByTestId('product-title')).toHaveText('Summit Ridge Shell Jacket')
    await expect(page.getByTestId('product-category')).toHaveText('Jackets')
    await expect(page.getByTestId('product-description')).toHaveText(/^A fully seam-taped three-layer shell for long alpine days\./)
    await expect(page.getByTestId('product-rating')).toHaveAttribute('data-rating', '4.2')
    await expect(page.getByTestId('product-rating')).toContainText('4.2 (37)')

    const buyBox = page.getByTestId('product-buy-box')

    await expect(buyBox.getByTestId('product-price')).toHaveText('$189.99')
    await expect(buyBox.getByTestId('product-stock')).toHaveAttribute('data-state', 'in-stock')
    await expect(buyBox.getByTestId('product-stock')).toHaveText('In stock')
    await expect(buyBox.getByTestId('product-sku')).toHaveText('FH-0001-S-SLT')
    await expect(buyBox.getByTestId('product-option-size')).toHaveValue('S')
    await expect(buyBox.getByTestId('product-option-color')).toHaveValue('Slate')
    await expect(buyBox.getByTestId('product-qty')).toHaveValue('1')
    await expect(buyBox.getByTestId('product-add-to-cart')).toBeEnabled()
    await expect(buyBox.getByTestId('product-add-to-cart')).toHaveText('Add to cart')

    const mainImage = page.getByTestId('product-main-image')

    await expect(mainImage).toHaveAttribute('data-index', '1')
    await expect(mainImage).toHaveAttribute('src', '/images/products/1/1.svg')
    await expect(page.getByTestId('product-thumb')).toHaveCount(4)
  })

  test('a gallery thumbnail switches the main image', async ({ page }) => {
    await page.goto('/products/1')

    const thumbs = page.getByTestId('product-thumb')
    const mainImage = page.getByTestId('product-main-image')

    await expect(thumbs).toHaveCount(4)
    await expect(thumbs.first()).toHaveAttribute('aria-pressed', 'true')

    await page.locator('[data-test="product-thumb"][data-id="3"]').click()
    await expect(mainImage).toHaveAttribute('data-index', '3')
    await expect(mainImage).toHaveAttribute('src', '/images/products/1/3.svg')
    await expect(mainImage).toHaveAttribute('alt', 'Summit Ridge Shell Jacket, image 3 of 4')
    await expect.poll(() => mainImage.evaluate((img: HTMLImageElement) => img.naturalWidth), { message: 'loaded image width' }).toBeGreaterThan(0)

    const pressed = page.locator('[data-test="product-thumb"][aria-pressed="true"]')

    await expect(pressed).toHaveCount(1)
    await expect(pressed).toHaveAttribute('data-id', '3')

    await page.locator('[data-test="product-thumb"][data-id="4"]').click()
    await expect(mainImage).toHaveAttribute('data-index', '4')
    await expect(mainImage).toHaveAttribute('src', '/images/products/1/4.svg')
    await expect(page.locator('[data-test="product-thumb"][data-id="3"]')).toHaveAttribute('aria-pressed', 'false')
  })

  test('selecting a variant updates the SKU and price', async ({ page }) => {
    await page.goto('/products/1')

    const sku = page.getByTestId('product-sku')
    const price = page.getByTestId('product-price')
    const stock = page.getByTestId('product-stock')

    await expect(sku).toHaveText('FH-0001-S-SLT')

    await page.getByTestId('product-option-color').selectOption('Moss')
    await expect(sku).toHaveText('FH-0001-S-MOS')
    await expect(price).toHaveText('$199.99')
    await expect(stock).toHaveAttribute('data-state', 'low-stock')
    await expect(stock).toHaveText('Only 4 left')

    await page.getByTestId('product-option-size').selectOption('M')
    await expect(sku).toHaveText('FH-0001-M-MOS')
    await expect(price).toHaveText('$199.99')
    await expect(stock).toHaveText('Only 2 left')

    await page.getByTestId('product-option-color').selectOption('Slate')
    await expect(sku).toHaveText('FH-0001-M-SLT')
    await expect(price).toHaveText('$189.99')
    await expect(stock).toHaveAttribute('data-state', 'in-stock')
    await expect(stock).toHaveText('In stock')

    await page.getByTestId('product-add-to-cart').click()
    await expect(page.getByTestId('header-cart-count')).toHaveText('1')
    expect(await page.evaluate(() => JSON.parse(String(window.localStorage.getItem('fh_cart'))))).toEqual([{ productId: 1, variantId: '1-m-slate', qty: 1 }])
  })

  test('out-of-stock size L is disabled', async ({ page, request }) => {
    const { variants } = await (await request.get('/api/products/1')).json() as { variants: Array<{ id: string, options: Record<string, string>, stock: number, inStock: boolean }> }
    const large = variants.filter((v) => v.options.Size === 'L')

    expect(large.map((v) => v.id)).toEqual(['1-l-slate', '1-l-moss'])
    expect(large.map((v) => [v.stock, v.inStock])).toEqual([[0, false], [0, false]])

    await page.goto('/products/1')

    const size = page.getByTestId('product-option-size')
    const largeOption = size.locator('option[value="L"]')

    await expect(size.locator('option')).toHaveCount(3)
    await expect(largeOption).toBeDisabled()
    await expect(largeOption).toHaveText('L (out of stock)')
    await expect.poll(() => size.locator('option:enabled').evaluateAll((els) => els.map((el) => (el as HTMLOptionElement).value))).toEqual(['S', 'M'])

    await page.getByTestId('product-option-color').selectOption('Moss')
    await expect(page.getByTestId('product-sku')).toHaveText('FH-0001-S-MOS')
    await expect(largeOption).toBeDisabled()
    await expect(largeOption).toHaveText('L (out of stock)')
    await expect(page.getByTestId('product-option-color').locator('option:disabled')).toHaveCount(0)
  })

  test('the quantity stepper stays within 1–10', async ({ page }) => {
    await page.goto('/products/1')

    const qty = page.getByTestId('product-qty')
    const increase = page.getByTestId('product-qty-increase')
    const decrease = page.getByTestId('product-qty-decrease')

    await expect(qty).toHaveValue('1')
    await expect(qty).toHaveAttribute('max', '10')
    await expect(decrease).toBeDisabled()

    for (let i = 0; i < 9; i++) await increase.click()

    await expect(qty).toHaveValue('10')
    await expect(increase).toBeDisabled()

    await expect(decrease).toBeEnabled()
    await decrease.click()
    await expect(qty).toHaveValue('9')

    await qty.fill('25')
    await expect(qty).toHaveValue('10')
    await qty.fill('0')
    await expect(qty).toHaveValue('1')
    await expect(decrease).toBeDisabled()

    // M in Moss has only 2 left, so the upper bound follows the variant's stock.
    await increase.click()
    await increase.click()
    await increase.click()
    await expect(qty).toHaveValue('4')
    await page.getByTestId('product-option-color').selectOption('Moss')
    await page.getByTestId('product-option-size').selectOption('M')
    await expect(qty).toHaveValue('2')
    await expect(qty).toHaveAttribute('max', '2')
    await expect(increase).toBeDisabled()
  })

  test('add to cart shows a toast that auto-dismisses after 4 s', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-11-01T12:00:00Z') })
    await page.clock.pauseAt(new Date('2026-11-01T12:00:01Z'))
    await page.goto('/products/1')
    await expect(page.getByTestId('product-title')).toHaveText('Summit Ridge Shell Jacket')

    await page.getByTestId('product-qty-increase').click()
    await page.getByTestId('product-add-to-cart').click()

    const toast = page.getByTestId('toast')

    await expect(toast).toHaveCount(1)
    await expect(toast).toHaveAttribute('data-variant', 'success')
    await expect(toast.getByTestId('toast-message')).toHaveText('Summit Ridge Shell Jacket added to your cart')
    await expect(page.getByTestId('header-cart-count')).toHaveText('2')

    await page.clock.runFor(3999)
    await expect(toast).toHaveCount(1)
    await expect(toast.getByTestId('toast-message')).toHaveText('Summit Ridge Shell Jacket added to your cart')
    await expect(page.getByTestId('toast-close')).toBeVisible()

    await page.clock.runFor(1)
    await expect(toast).toHaveCount(0)
    await expect(page.getByTestId('header-cart-count')).toHaveText('2')
  })

  test('recently viewed products are stored in localStorage', async ({ page, context, baseURL }) => {
    const title = page.getByTestId('product-title')
    const items = page.getByTestId('recently-viewed-item')
    const storedRecent = () => page.evaluate(() => window.localStorage.getItem('fh_recent'))

    // The page records a view after it renders, so wait for the stored list
    // before the next goto unloads the page.
    await page.goto('/products/4')
    await expect(title).toHaveText('Basalt Point Titanium Pot')
    await expect.poll(storedRecent).toBe('[4]')
    await page.goto('/products/3')
    await expect(title).toHaveText('Cascade Crest Backpacking Tent')
    await expect.poll(storedRecent).toBe('[3,4]')
    await page.goto('/products/1')
    await expect(title).toHaveText('Summit Ridge Shell Jacket')

    await expect.poll(() => dataIds(items)).toEqual(['3', '4'])

    const { origins } = await context.storageState()
    const appStorage = origins.find((o) => o.origin === new URL(baseURL!).origin)?.localStorage ?? []

    expect(JSON.parse(String(appStorage.find((item) => item.name === 'fh_recent')?.value))).toEqual([1, 3, 4])

    await page.locator('[data-test="recently-viewed-item"][data-id="4"]').getByRole('link').click()
    await expect(page).toHaveURL(/\/products\/4$/)
    await expect(title).toHaveText('Basalt Point Titanium Pot')
    await expect.poll(() => dataIds(items)).toEqual(['1', '3'])
    await expect.poll(storedRecent).toBe('[4,1,3]')
  })

  test('breadcrumbs navigate back to the category', async ({ page }) => {
    await page.goto('/products/1')

    const breadcrumbs = page.getByTestId('breadcrumbs')

    await expect(breadcrumbs.getByTestId('breadcrumb-home')).toHaveAttribute('href', '/')
    await expect(breadcrumbs.getByTestId('breadcrumb-products')).toHaveText('Shop')
    await expect(breadcrumbs.getByTestId('breadcrumb-products')).toHaveAttribute('href', '/products')
    await expect(breadcrumbs.getByTestId('breadcrumb-current')).toHaveText('Summit Ridge Shell Jacket')
    await expect(breadcrumbs.getByTestId('breadcrumb-current')).toHaveAttribute('aria-current', 'page')

    const category = breadcrumbs.getByTestId('breadcrumb-category')

    await expect(category).toHaveText('Jackets')
    await expect(category).toHaveAttribute('href', '/products?category=Jackets')
    await category.click()

    await expect(page).toHaveURL(/\/products\?category=Jackets$/)
    await expect(page).toHaveTitle('Shop all gear · Fernhill Outfitters')
    await expect(page.locator('[data-test="catalog-category"][data-id="Jackets"]')).toBeChecked()
    await expect(page.getByTestId('catalog-result-count')).toHaveText('Showing 1–24 of 114 products')

    const cards = page.getByTestId('product-card')

    await expect(cards).toHaveCount(24)
    await expect(cards.first()).toHaveAttribute('data-id', '1')
    expect(await page.getByTestId('product-card-category').allTextContents()).toEqual(Array(24).fill('Jackets'))

    await page.goBack()
    await expect(page).toHaveURL(/\/products\/1$/)
    await expect(page.getByTestId('product-title')).toHaveText('Summit Ridge Shell Jacket')
  })
})
