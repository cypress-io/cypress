// bench-tags: typing, intercept, request, dom
import type { Page, Request } from '@playwright/test'
import { expect, test } from '../../fixtures'
import newProduct from '../../../cypress/fixtures/admin-new-product.json'
import seed from '../../../cypress/fixtures/admin-seed-products.json'
import { dataIds, pathnameOf, resetAfterSpec } from './admin-helpers'

const ERRORS = {
  name: 'Enter a product name (at least 3 characters)',
  category: 'Choose a category',
  price: 'Enter a price between 0.01 and 9999.99',
  stock: 'Enter a whole number of units',
}

// What the create form sends for the fixture product.
const payload = {
  name: newProduct.name,
  category: newProduct.category,
  price: Number(newProduct.price),
  stock: Number(newProduct.stock),
  description: newProduct.description,
}

const isCreate = (request: Request) => request.method() === 'POST' && pathnameOf(request.url()) === '/api/admin/products'
const row = (page: Page, id: number) => page.locator(`[data-test="admin-products-row"][data-id="${id}"]`)
const toast = (page: Page, variant: string) => page.locator(`[data-test="toast"][data-variant="${variant}"]`).getByTestId('toast-message')

test.describe('Admin products', () => {
  test.beforeEach(async ({ page, resetDb, loginAs }) => {
    await resetDb()
    await loginAs('admin')
    await page.goto('/admin/products')
    await expect(page.getByTestId('admin-products-row')).toHaveCount(50)
  })

  test.afterAll(async ({}, testInfo) => {
    // Leave the seeded catalog for the specs that follow.
    await resetAfterSpec(testInfo)
  })

  test('creates a product from the form', async ({ page }) => {
    await expect(page).toHaveTitle('Products · Back office · Fernhill Outfitters')
    await expect(page.getByTestId('admin-products-count')).toHaveText('1,000 products')

    await page.getByTestId('admin-product-name').fill(newProduct.name)
    await page.getByTestId('admin-product-category').selectOption(newProduct.category)
    await page.getByTestId('admin-product-price').fill(newProduct.price)
    await page.getByTestId('admin-product-stock').fill(newProduct.stock)
    await page.getByTestId('admin-product-description').fill(newProduct.description)
    await expect(page.getByTestId('admin-product-description')).toHaveValue(newProduct.description)

    const [request] = await Promise.all([page.waitForRequest(isCreate), page.getByTestId('admin-product-submit').click()])
    const response = (await request.response())!

    expect(request.postDataJSON()).toEqual(payload)
    expect(response.status()).toBe(201)
    expect(await response.json()).toMatchObject({ id: 1001, name: newProduct.name, category: 'Sleeping', price: 219.95, stock: 24, defaultVariantId: '1001-default', variantCount: 1 })
    await expect(toast(page, 'success')).toHaveText(`Created “${newProduct.name}”`)
    await expect(page.getByTestId('admin-products-count')).toHaveText('1,001 products')

    const first = page.getByTestId('admin-products-row').first()

    await expect(first).toHaveAttribute('data-id', '1001')
    await expect(first.getByTestId('admin-products-id')).toHaveText('1001')
    await expect(first.getByTestId('admin-products-name')).toHaveText(newProduct.name)
    await expect(first.getByTestId('admin-products-category')).toHaveText('Sleeping')
    await expect(first.getByTestId('admin-products-price')).toHaveText('$219.95')
    await expect(first.getByTestId('admin-products-stock')).toHaveText('24')

    // The form is ready for the next product.
    for (const field of ['admin-product-name', 'admin-product-category', 'admin-product-price', 'admin-product-stock', 'admin-product-description']) {
      await expect(page.getByTestId(field)).toHaveValue('')
    }
  })

  test('shows validation errors', async ({ page }) => {
    const creates: Request[] = []

    page.on('request', (request) => {
      if (isCreate(request)) creates.push(request)
    })

    await page.getByTestId('admin-product-submit').click()
    for (const [field, message] of Object.entries(ERRORS)) {
      await expect(page.getByTestId(`admin-product-error-${field}`)).toHaveText(message)
    }
    await expect(page.getByTestId('admin-product-name')).toHaveAttribute('aria-invalid', 'true')

    // Still invalid: a two-letter name, a zero price and a fractional stock.
    await page.getByTestId('admin-product-name').fill('Ax')
    await page.getByTestId('admin-product-category').selectOption('Climbing')
    await page.getByTestId('admin-product-price').fill('0')
    await page.getByTestId('admin-product-stock').fill('2.5')
    await page.getByTestId('admin-product-submit').click()
    await expect(page.getByTestId('admin-product-error-name')).toHaveText(ERRORS.name)
    await expect(page.getByTestId('admin-product-error-category')).toHaveCount(0)
    await expect(page.getByTestId('admin-product-error-price')).toHaveText(ERRORS.price)
    await expect(page.getByTestId('admin-product-error-stock')).toHaveText(ERRORS.stock)
    expect(creates).toHaveLength(0)

    // Valid in the browser, but the server knows the name is taken.
    await page.getByTestId('admin-product-name').fill(newProduct.duplicateName)
    await page.getByTestId('admin-product-price').fill('189.99')
    await page.getByTestId('admin-product-stock').fill('5')

    const [request] = await Promise.all([page.waitForRequest(isCreate), page.getByTestId('admin-product-submit').click()])
    const response = (await request.response())!

    expect(request.postDataJSON()).toMatchObject({ name: newProduct.duplicateName, category: 'Climbing', price: 189.99, stock: 5 })
    expect(response.status()).toBe(422)
    expect((await response.json()).fields).toEqual({ name: 'A product with this name already exists' })
    await expect(page.getByTestId('admin-product-error-name')).toHaveText('A product with this name already exists')
    await expect(page.getByTestId('admin-product-error-price')).toHaveCount(0)
    await expect(page.getByTestId('admin-product-error-stock')).toHaveCount(0)
    await expect(page.getByTestId('admin-product-name')).toHaveValue(newProduct.duplicateName)
    await expect(page.getByTestId('admin-products-count')).toHaveText('1,000 products')
  })

  test('lists a new product in the storefront catalog', async ({ page, baseURL }) => {
    const created = await page.request.post(`${baseURL}/api/admin/products`, { data: payload })

    expect(await created.json()).toMatchObject({ id: 1001, name: newProduct.name })

    await page.goto('/products?q=Moraine%20Ultralight')

    const cards = page.getByTestId('product-card')

    await expect(cards).toHaveCount(1)

    const card = cards.first()

    await expect(card).toHaveAttribute('data-id', '1001')
    await expect(card.getByTestId('product-card-name')).toHaveText(newProduct.name)
    await expect(card.getByTestId('product-card-name')).toHaveAttribute('href', '/products/1001')
    await expect(card.getByTestId('product-card-category')).toHaveText('Sleeping')
    await expect(card.getByTestId('product-card-price')).toHaveText('$219.95')
    await expect(card.getByTestId('product-card-rating')).toHaveText('No reviews yet')
    await expect(card.getByTestId('product-card-add')).toBeEnabled()

    // It is the newest product in its category.
    await page.goto('/products?category=Sleeping&sort=newest')
    await expect(cards.first()).toHaveAttribute('data-id', '1001')
    await cards.first().getByTestId('product-card-name').click()

    await expect(page).toHaveURL(`${baseURL}/products/1001`)
    await expect(page.getByTestId('product-title')).toHaveText(newProduct.name)
    await expect(page.getByTestId('product-sku')).toHaveText('FH-1001')
    await expect(page.getByTestId('product-price')).toHaveText('$219.95')
    await expect(page.getByTestId('product-stock')).toHaveAttribute('data-state', 'in-stock')
    await expect(page.getByTestId('product-description')).toHaveText(newProduct.description)
    await expect(page.getByTestId('breadcrumb-category')).toHaveText('Sleeping')
  })

  test('edits a product price', async ({ page, baseURL }) => {
    const updates: Request[] = []

    page.on('request', (request) => {
      if (request.method() === 'PATCH' && pathnameOf(request.url()) === '/api/admin/products/1000') updates.push(request)
    })

    const product = row(page, 1000)
    const input = product.getByTestId('admin-products-price-input')

    await expect(product.getByTestId('admin-products-name')).toHaveText('Boulder Basin Headlamp')
    await expect(product.getByTestId('admin-products-price')).toHaveText('$52.99')

    // Escape cancels without saving.
    await product.getByTestId('admin-products-edit-price').click()
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('52.99')
    await input.press('Escape')
    await expect(input).toHaveCount(0)
    await expect(product.getByTestId('admin-products-price')).toHaveText('$52.99')

    // An out-of-range price is caught before any request.
    await product.getByTestId('admin-products-edit-price').click()
    await input.fill('0')
    await product.getByTestId('admin-products-price-save').click()
    await expect(product.getByTestId('admin-products-price-error')).toHaveText('Enter a price between 0.01 and 9999.99')

    await input.fill('149.5')

    const [response] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'PATCH' && pathnameOf(r.url()) === '/api/admin/products/1000'),
      input.press('Enter'),
    ])

    expect(response.request().postDataJSON()).toEqual({ price: 149.5 })
    expect(response.status()).toBe(200)
    expect(await response.json()).toMatchObject({ id: 1000, price: 149.5 })
    await expect(toast(page, 'success')).toHaveText('Updated the price of Boulder Basin Headlamp')
    await expect(product.getByTestId('admin-products-price')).toHaveText('$149.50')
    await expect(input).toHaveCount(0)
    expect(updates).toHaveLength(1)

    // Every variant now has the new price.
    const { variants }: { variants: Array<{ price: number }> } = await (await page.request.get(`${baseURL}/api/products/1000`)).json()

    expect(variants).toHaveLength(3)
    expect([...new Set(variants.map((variant) => variant.price))]).toEqual([149.5])
  })

  test('deletes a product', async ({ page, baseURL }) => {
    const isDelete = (r: { url: () => string, request: () => Request }) => r.request().method() === 'DELETE' && /^\/api\/admin\/products\/\d+$/.test(pathnameOf(r.url()))
    const product = row(page, 1000)

    await product.getByTestId('admin-products-delete').click()
    await product.getByTestId('admin-products-delete-cancel').click()
    await expect(product.getByTestId('admin-products-delete-confirm')).toHaveCount(0)

    await product.getByTestId('admin-products-delete').click()
    await expect(product.getByTestId('admin-products-delete-confirm')).toHaveText('Delete')

    const [deleted] = await Promise.all([page.waitForResponse(isDelete), product.getByTestId('admin-products-delete-confirm').click()])

    expect(deleted.url()).toMatch(/\/api\/admin\/products\/1000$/)
    expect(deleted.status()).toBe(204)
    await expect(toast(page, 'info')).toHaveText('Deleted “Boulder Basin Headlamp”')
    await expect(product).toHaveCount(0)
    await expect(page.getByTestId('admin-products-row').first()).toHaveAttribute('data-id', '999')
    await expect(page.getByTestId('admin-products-count')).toHaveText('999 products')
    expect((await page.request.get(`${baseURL}/api/products/1000`)).status()).toBe(404)

    // A featured product can't be deleted.
    await page.getByTestId('admin-products-search').fill('777')
    await expect(page).toHaveURL(/\/admin\/products\?q=777$/)
    await expect(page.getByTestId('admin-products-row')).toHaveCount(1)
    await expect(page.getByTestId('admin-products-row')).toHaveAttribute('data-id', '777')
    await row(page, 777).getByTestId('admin-products-delete').click()

    const [refused] = await Promise.all([page.waitForResponse(isDelete), row(page, 777).getByTestId('admin-products-delete-confirm').click()])

    expect(refused.status()).toBe(409)
    await expect(toast(page, 'error')).toHaveText('Featured products can\'t be deleted. Remove it from the featured list first.')
    await expect(row(page, 777).getByTestId('admin-products-delete')).toBeVisible()
    expect((await page.request.get(`${baseURL}/api/products/777`)).status()).toBe(200)
  })

  test('reflects 50 products seeded through the API in the table count', async ({ page, baseURL }) => {
    const created: number[] = []

    for (const line of seed.lines) {
      for (const item of seed.items) {
        const response = await page.request.post(`${baseURL}/api/admin/products`, {
          data: { name: `${line} ${item.type}`, category: item.category, price: item.price, stock: item.stock },
        })

        expect(response.status()).toBe(201)
        created.push((await response.json()).id)
      }
    }
    expect(created).toEqual(Array.from({ length: 50 }, (_, i) => 1001 + i))

    await page.reload()

    const rows = page.getByTestId('admin-products-row')

    await expect(page.getByTestId('admin-products-count')).toHaveText('1,050 products')
    await expect(page.getByTestId('admin-products-page-status')).toHaveText('Page 1 of 21')
    await expect(rows).toHaveCount(50)
    expect(await dataIds(rows)).toEqual(Array.from({ length: 50 }, (_, i) => 1050 - i))
    await expect(rows.first().getByTestId('admin-products-name')).toHaveText('Tamarack Down Quilt')

    await page.getByTestId('admin-products-next').click()
    await expect(page).toHaveURL(/\/admin\/products\?page=2$/)
    await expect(page.getByTestId('admin-products-page-status')).toHaveText('Page 2 of 21')
    await expect(rows.first()).toHaveAttribute('data-id', '1000')

    // Each seeded product line is searchable.
    await page.getByTestId('admin-products-search').fill('Ironbark')
    await expect(page).toHaveURL(/\/admin\/products\?q=Ironbark$/)
    await expect(page.getByTestId('admin-products-count')).toHaveText('5 products')
    await expect(rows).toHaveCount(5)
    expect(await dataIds(rows)).toEqual([1005, 1004, 1003, 1002, 1001])
  })
})
