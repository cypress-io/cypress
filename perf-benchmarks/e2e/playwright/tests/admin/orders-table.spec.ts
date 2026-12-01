// bench-tags: dom, intercept, typing, request
import type { Locator, Page, Response } from '@playwright/test'
import { expect, test } from '../../fixtures'
import { ORDER_STATUSES, dataIds, parseMoney, pathnameOf, resetAfterSpec } from './admin-helpers'

const MONEY = /^\$\d{1,3}(,\d{3})*\.\d{2}$/
const PENDING_IDS = [1499, 1498, 1494, 1493, 1490, 1489, 1487, 1486, 1484, 1482]

interface OrderSummary {
  id: number
  customerName: string
  email: string
  status: string
  total: number
}

interface CellValue {
  id: number
  value: number
}

const row = (page: Page, id: number) => page.locator(`[data-test="admin-orders-row"][data-id="${id}"]`)
const sortButton = (page: Page, column: string) => page.locator(`[data-test="admin-orders-sort"][data-id="${column}"]`)
const sortHeader = (page: Page, column: string) => page.locator('th').filter({ has: sortButton(page, column) })

// Each row's id and the parsed value of one of its cells, in table order.
async function cellValues (rows: Locator, cell: string, parse: (text: string) => number): Promise<CellValue[]> {
  const raw = await rows.evaluateAll((els, selector) => els.map((el) => ({ id: Number(el.getAttribute('data-id')), text: el.querySelector(selector)!.textContent! })), `[data-test="${cell}"]`)

  return raw.map(({ id, text }) => ({ id, value: parse(text) }))
}

// Ids of the rows that are out of order: sorted by value, ties by id, both in `dir`.
const misordered = (rows: CellValue[], dir: 1 | -1) => {
  return rows.slice(1).filter((cur, i) => (Math.sign(cur.value - rows[i].value) || Math.sign(cur.id - rows[i].id)) !== dir).map((cur) => cur.id)
}

const isPatch = (pathname: string) => (response: Response) => response.request().method() === 'PATCH' && pathnameOf(response.url()) === pathname

test.describe('Admin orders table', () => {
  test.beforeEach(async ({ page, resetDb, loginAs }) => {
    await resetDb()
    await loginAs('admin')
    await page.goto('/admin/orders')
    await expect(page.getByTestId('admin-orders-count')).toHaveText('Showing 500 of 500 orders')
  })

  test.afterAll(async ({}, testInfo) => {
    // Leave the seeded statuses for the specs that follow.
    await resetAfterSpec(testInfo)
  })

  test('renders all 500 orders with a formatted total on every row', async ({ page }) => {
    await expect(page).toHaveTitle('Orders · Back office · Fernhill Outfitters')

    const rows = page.getByTestId('admin-orders-row')

    await expect(rows).toHaveCount(500)

    const totals = await page.getByTestId('admin-orders-total').allTextContents()

    expect(totals).toHaveLength(500)
    expect(totals.filter((text) => !MONEY.test(text)), 'totals not formatted as money').toEqual([])

    // The default order is id descending, so the newest order comes first.
    await expect(sortHeader(page, 'id')).toHaveAttribute('aria-sort', 'descending')
    await expect(rows.last()).toHaveAttribute('data-id', '1001')

    const first = rows.first()

    await expect(first).toHaveAttribute('data-id', '1500')
    await expect(first.getByTestId('admin-orders-id')).toHaveText('#1500')
    await expect(first.getByTestId('admin-orders-date')).toHaveText('Nov 1, 2026')
    await expect(first.getByTestId('admin-orders-customer')).toContainText('Samuel Larsen')
    await expect(first.getByTestId('admin-orders-customer')).toContainText('samuel.larsen@example.com')
    await expect(first.getByTestId('admin-orders-items')).toHaveText('8')
    await expect(first.getByTestId('admin-orders-total')).toHaveText('$2,369.92')
    await expect(first.getByTestId('admin-orders-row-status')).toHaveValue('processing')
  })

  test('sorts by total', async ({ page }) => {
    const rows = page.getByTestId('admin-orders-row')

    await sortButton(page, 'total').click()
    await expect(sortButton(page, 'total')).toHaveText('Total ▲')
    await expect(sortHeader(page, 'total')).toHaveAttribute('aria-sort', 'ascending')
    await expect(sortHeader(page, 'id')).toHaveAttribute('aria-sort', 'none')
    await expect(rows.first()).toHaveAttribute('data-id', '1204')

    const ascending = await cellValues(rows, 'admin-orders-total', parseMoney)

    expect(ascending).toHaveLength(500)
    expect(misordered(ascending, 1), 'rows out of order').toEqual([])
    expect(ascending[0]).toEqual({ id: 1204, value: 18.98 })

    // Clicking the sorted column reverses it.
    await sortButton(page, 'total').click()
    await expect(sortButton(page, 'total')).toHaveText('Total ▼')
    await expect(sortHeader(page, 'total')).toHaveAttribute('aria-sort', 'descending')
    await expect(rows.first()).toHaveAttribute('data-id', '1449')

    const descending = await cellValues(rows, 'admin-orders-total', parseMoney)

    expect(misordered(descending, -1), 'rows out of order').toEqual([])
    expect(descending[0]).toEqual({ id: 1449, value: 2868.89 })
  })

  test('sorts by date', async ({ page }) => {
    const rows = page.getByTestId('admin-orders-row')

    await sortButton(page, 'date').click()
    await expect(sortHeader(page, 'date')).toHaveAttribute('aria-sort', 'ascending')
    await expect(rows.first()).toHaveAttribute('data-id', '1001')
    expect(misordered(await cellValues(rows, 'admin-orders-date', Date.parse), 1), 'rows out of order').toEqual([])
    await expect(rows.first().getByTestId('admin-orders-date')).toHaveText('Jul 4, 2026')

    await sortButton(page, 'date').click()
    await expect(sortHeader(page, 'date')).toHaveAttribute('aria-sort', 'descending')
    await expect(rows.first()).toHaveAttribute('data-id', '1500')
    expect(misordered(await cellValues(rows, 'admin-orders-date', Date.parse), -1), 'rows out of order').toEqual([])
    await expect(rows.first().getByTestId('admin-orders-date')).toHaveText('Nov 1, 2026')
  })

  test('filters by status', async ({ page, baseURL }) => {
    const counts: Record<string, number> = (await (await page.request.get(`${baseURL}/api/admin/stats`)).json()).statusCounts
    const rows = page.getByTestId('admin-orders-row')

    for (const status of ORDER_STATUSES) {
      await page.getByTestId('admin-orders-status').selectOption(status)
      await expect(page.getByTestId('admin-orders-count')).toHaveText(`Showing ${counts[status]} of 500 orders`)
      await expect(rows).toHaveCount(counts[status])

      const statuses = await rows.evaluateAll((els) => els.map((el) => ({ id: el.getAttribute('data-id'), status: el.getAttribute('data-status') })))

      expect(statuses.filter(({ status: rowStatus }) => rowStatus !== status), `rows not ${status}`).toEqual([])
      await expect(page.getByTestId('admin-orders-export')).toHaveAttribute('href', `/api/admin/orders.csv?status=${status}`)
    }

    await page.getByTestId('admin-orders-status').selectOption('pending')
    await expect(rows).toHaveCount(PENDING_IDS.length)
    expect(await dataIds(rows)).toEqual(PENDING_IDS)

    await page.getByTestId('admin-orders-status').selectOption('all')
    await expect(page.getByTestId('admin-orders-count')).toHaveText('Showing 500 of 500 orders')
    await expect(page.getByTestId('admin-orders-export')).toHaveAttribute('href', '/api/admin/orders.csv')
  })

  test('searches by order number, customer name or email', async ({ page, baseURL }) => {
    const search = page.getByTestId('admin-orders-search')
    const rows = page.getByTestId('admin-orders-row')

    await search.fill('ava.thompson@example.com')
    await expect(rows).toHaveCount(12)
    for (const customer of await page.getByTestId('admin-orders-customer').allTextContents()) expect(customer).toContain('Ava Thompson')
    await expect(rows.first()).toHaveAttribute('data-id', '1497')

    // Case-insensitive, and the same orders the API finds.
    await search.fill('LARSEN')

    const { items, total }: { items: OrderSummary[], total: number } = await (await page.request.get(`${baseURL}/api/admin/orders?q=larsen`)).json()

    expect(total).toBeGreaterThan(1)
    await expect(page.getByTestId('admin-orders-count')).toHaveText(`Showing ${total} of 500 orders`)
    expect(await dataIds(rows)).toEqual(items.map((order) => order.id))

    await search.fill('1497')
    await expect(rows).toHaveCount(1)
    await expect(rows).toHaveAttribute('data-id', '1497')
    await expect(page.getByTestId('admin-orders-export')).toHaveAttribute('href', '/api/admin/orders.csv?q=1497')

    await search.fill('no-such-customer@example.com')
    await expect(page.getByTestId('admin-orders-empty')).toHaveText('No orders match these filters.')
    await expect(page.getByTestId('admin-orders-count')).toHaveText('Showing 0 of 500 orders')
    await expect(page.getByTestId('admin-orders-select-all')).toBeDisabled()
  })

  test('changes an order status inline and reverts a failed change', async ({ page, baseURL }) => {
    await page.route((url) => url.pathname === '/api/admin/orders/1500', (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback()

      return route.fulfill({ status: 503, json: { error: 'The order service is busy. Try again in a minute.' } })
    })

    const status1499 = row(page, 1499).getByTestId('admin-orders-row-status')

    await expect(status1499).toHaveValue('pending')

    const [updated] = await Promise.all([page.waitForResponse(isPatch('/api/admin/orders/1499')), status1499.selectOption('processing')])

    expect(updated.request().postDataJSON()).toEqual({ status: 'processing' })
    expect(updated.status()).toBe(200)
    expect(await updated.json()).toMatchObject({ id: 1499, status: 'processing' })
    await expect(page.locator('[data-test="toast"][data-variant="success"]').getByTestId('toast-message')).toHaveText('Order #1499 marked as processing')
    await expect(row(page, 1499)).toHaveAttribute('data-status', 'processing')

    const [rejected] = await Promise.all([
      page.waitForRequest((request) => request.method() === 'PATCH' && pathnameOf(request.url()) === '/api/admin/orders/1500'),
      row(page, 1500).getByTestId('admin-orders-row-status').selectOption('cancelled'),
    ])

    expect(rejected.postDataJSON()).toEqual({ status: 'cancelled' })

    const errorToast = page.locator('[data-test="toast"][data-variant="error"]')

    await expect(errorToast).toHaveAttribute('role', 'alert')
    await expect(errorToast.getByTestId('toast-message')).toHaveText('Couldn\'t update order #1500: The order service is busy. Try again in a minute.')
    await expect(row(page, 1500)).toHaveAttribute('data-status', 'processing')
    await expect(row(page, 1500).getByTestId('admin-orders-row-status')).toHaveValue('processing')

    // Only the first change reached the server.
    expect((await (await page.request.get(`${baseURL}/api/admin/orders?q=1499`)).json()).items[0].status).toBe('processing')
    expect((await (await page.request.get(`${baseURL}/api/admin/orders?q=1500`)).json()).items[0].status).toBe('processing')
  })

  test('marks the selected orders as shipped in bulk', async ({ page, baseURL }) => {
    const bulkShip = page.getByTestId('admin-orders-bulk-ship')

    await expect(bulkShip).toBeDisabled()

    await page.getByTestId('admin-orders-status').selectOption('pending')
    for (const id of [1499, 1494, 1486]) await row(page, id).getByTestId('admin-orders-select').check()
    await expect(page.getByTestId('admin-orders-selected-count')).toHaveText('3 selected')
    await expect(row(page, 1494)).toHaveClass(/\bselected\b/)

    await expect(bulkShip).toBeEnabled()
    await expect(bulkShip).toHaveText('Mark as shipped')

    const [response] = await Promise.all([page.waitForResponse(isPatch('/api/admin/orders/bulk')), bulkShip.click()])
    const body = await response.json()

    expect(response.request().postDataJSON()).toEqual({ ids: [1499, 1494, 1486], status: 'shipped' })
    expect(response.status()).toBe(200)
    expect(body.updated).toBe(3)
    expect(body.items.map((item: OrderSummary) => item.status)).toEqual(['shipped', 'shipped', 'shipped'])
    await expect(page.locator('[data-test="toast"][data-variant="success"]').getByTestId('toast-message')).toHaveText('Marked 3 orders as shipped')
    await expect(page.getByTestId('admin-orders-selected-count')).toHaveText('0 selected')
    await expect(bulkShip).toBeDisabled()

    // Shipped orders leave the pending view.
    await expect(page.getByTestId('admin-orders-count')).toHaveText('Showing 7 of 500 orders')
    await expect(row(page, 1499)).toHaveCount(0)

    await page.getByTestId('admin-orders-status').selectOption('shipped')
    await expect(page.getByTestId('admin-orders-count')).toHaveText('Showing 57 of 500 orders')
    for (const id of [1499, 1494, 1486]) await expect(row(page, id)).toHaveAttribute('data-status', 'shipped')
    expect((await (await page.request.get(`${baseURL}/api/admin/orders?status=shipped`)).json()).total).toBe(57)
  })

  test('toggles every visible row with select all', async ({ page }) => {
    const selectAll = page.getByTestId('admin-orders-select-all')
    const selectedCount = page.getByTestId('admin-orders-selected-count')
    const checkedBoxes = page.locator('[data-test="admin-orders-select"]:checked')

    await selectAll.click()
    await expect(selectedCount).toHaveText('500 selected')
    await expect(page.getByTestId('admin-orders-select')).toHaveCount(500)

    const unchecked = await page.getByTestId('admin-orders-select').evaluateAll((boxes) => boxes.filter((box) => !box.matches(':checked')).map((box) => box.getAttribute('aria-label')))

    expect(unchecked, 'unchecked rows').toEqual([])
    await expect(page.locator('[data-test="admin-orders-row"].selected')).toHaveCount(500)

    // Clearing one row leaves select all indeterminate.
    await row(page, 1497).getByTestId('admin-orders-select').uncheck()
    await expect(selectedCount).toHaveText('499 selected')
    await expect(selectAll).toHaveJSProperty('indeterminate', true)
    await expect(selectAll).not.toBeChecked()

    await selectAll.click()
    await expect(selectedCount).toHaveText('500 selected')
    await expect(selectAll).toBeChecked()
    await expect(selectAll).toHaveJSProperty('indeterminate', false)

    await selectAll.click()
    await expect(selectedCount).toHaveText('0 selected')
    await expect(checkedBoxes).toHaveCount(0)
    await expect(page.getByTestId('admin-orders-bulk-ship')).toBeDisabled()

    // Select all only covers the visible rows, and the selection outlives the filter.
    await page.getByTestId('admin-orders-status').selectOption('cancelled')
    await selectAll.click()
    await expect(selectedCount).toHaveText('30 selected')
    await expect(checkedBoxes).toHaveCount(30)

    await page.getByTestId('admin-orders-status').selectOption('all')
    await expect(selectedCount).toHaveText('30 selected')
    await expect(selectAll).toHaveJSProperty('indeterminate', true)
    await expect(checkedBoxes).toHaveCount(30)
    await expect(page.locator('[data-test="admin-orders-row"][data-status="cancelled"] [data-test="admin-orders-select"]:checked')).toHaveCount(30)
  })
})
