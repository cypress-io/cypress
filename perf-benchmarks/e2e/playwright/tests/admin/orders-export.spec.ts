// bench-tags: files, request, dom
import fs from 'fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../../fixtures'
import { readCsvFile } from '../../../shared/node-helpers'
import { cents, dataIds, download } from './admin-helpers'

const CSV_HEADER = 'order_id,date,customer,email,status,items,total'
const CSV_START = /^order_id,date,customer,email,status,items,total\r\n/
const FILE_NAME = /^fernhill-admin-orders-(all|pending|processing|shipped|delivered|cancelled)\.csv$/

interface OrderSummary {
  id: number
  status: string
  total: number
}

// Downloads the current filter's export and checks the name the browser gives it.
async function exportCsv (page: Page, expectedName: string) {
  const file = await download(page, page.getByTestId('admin-orders-export'))

  expect(file.suggestedFilename()).toBe(expectedName)

  return { name: file.suggestedFilename(), path: await file.path() }
}

test.describe('Admin orders export', () => {
  test.beforeEach(async ({ page, resetDb, loginAs }) => {
    await resetDb()
    await loginAs('admin')
    await page.goto('/admin/orders')
    await expect(page.getByTestId('admin-orders-count')).toHaveText('Showing 500 of 500 orders')
  })

  test('exports every order as CSV', async ({ page }) => {
    const link = page.getByTestId('admin-orders-export')

    await expect(link).toHaveAttribute('href', '/api/admin/orders.csv')
    await expect(link).toHaveText('Export CSV')

    const file = await exportCsv(page, 'fernhill-admin-orders-all.csv')
    const lines = fs.readFileSync(file.path, 'utf8').split('\r\n')

    expect(lines[0]).toBe(CSV_HEADER)
    // A header, 500 records and the empty string after the final CRLF.
    expect(lines).toHaveLength(502)
    expect(lines[501]).toBe('')

    const rows = readCsvFile(file.path)

    expect(rows).toHaveLength(500)
    expect(Object.keys(rows[0])).toEqual(CSV_HEADER.split(','))
    expect(rows[0]).toEqual({ order_id: '1500', date: '2026-11-01', customer: 'Samuel Larsen', email: 'samuel.larsen@example.com', status: 'processing', items: '8', total: '2369.92' })
    expect(rows[499]).toEqual({ order_id: '1001', date: '2026-07-04', customer: 'Freya Brennan', email: 'freya.brennan@example.com', status: 'delivered', items: '2', total: '180.97' })
    expect(rows.filter((row) => !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !/^\d+\.\d{2}$/.test(row.total)), 'rows with a malformed date or total').toEqual([])

    // Same orders, in the same order, as the table.
    expect(await dataIds(page.getByTestId('admin-orders-row'))).toEqual(rows.map((row) => Number(row.order_id)))
  })

  test('exports only the orders with the filtered status', async ({ page, baseURL }) => {
    await page.getByTestId('admin-orders-status').selectOption('shipped')
    await expect(page.getByTestId('admin-orders-count')).toHaveText('Showing 54 of 500 orders')
    await expect(page.getByTestId('admin-orders-export')).toHaveAttribute('href', '/api/admin/orders.csv?status=shipped')

    const file = await exportCsv(page, 'fernhill-admin-orders-shipped.csv')

    expect(fs.readFileSync(file.path, 'utf8')).toMatch(CSV_START)

    const rows = readCsvFile(file.path)

    expect(rows).toHaveLength(54)
    expect([...new Set(rows.map((row) => row.status))]).toEqual(['shipped'])
    expect(rows.map((row) => row.order_id)).toContain('1497')
    expect(await dataIds(page.getByTestId('admin-orders-row'))).toEqual(rows.map((row) => Number(row.order_id)))

    expect((await (await page.request.get(`${baseURL}/api/admin/stats`)).json()).statusCounts.shipped).toBe(54)
  })

  test('has CSV totals that add up to the API', async ({ page, baseURL }) => {
    const file = await exportCsv(page, 'fernhill-admin-orders-all.csv')

    expect(fs.readFileSync(file.path, 'utf8')).toMatch(CSV_START)

    const { items, total }: { items: OrderSummary[], total: number } = await (await page.request.get(`${baseURL}/api/admin/orders`)).json()
    const rows = readCsvFile(file.path)
    const csvCents = rows.reduce((sum, row) => sum + cents(Number(row.total)), 0)
    const apiCents = items.reduce((sum, order) => sum + cents(order.total), 0)

    expect(rows).toHaveLength(total)
    expect(csvCents, 'sum of CSV totals in cents').toBe(apiCents)
    expect(csvCents).toBe(45845367)
    expect(Object.fromEntries(rows.map((row) => [row.order_id, Number(row.total)])))
      .toEqual(Object.fromEntries(items.map((order) => [String(order.id), order.total])))
  })

  test('names the file after the status filter', async ({ page, baseURL }) => {
    const names: string[] = []

    for (const status of ['pending', 'cancelled', 'all']) {
      await page.getByTestId('admin-orders-status').selectOption(status)

      const file = await exportCsv(page, `fernhill-admin-orders-${status}.csv`)

      expect(fs.readFileSync(file.path, 'utf8')).toMatch(CSV_START)
      names.push(file.name)
    }

    expect(names.sort()).toEqual([
      'fernhill-admin-orders-all.csv',
      'fernhill-admin-orders-cancelled.csv',
      'fernhill-admin-orders-pending.csv',
    ])
    for (const name of names) expect(name).toMatch(FILE_NAME)

    // The name comes from Content-Disposition; an unknown status exports everything.
    await page.getByTestId('admin-orders-status').selectOption('cancelled')

    const href = await page.getByTestId('admin-orders-export').getAttribute('href')
    const cancelled = await page.request.get(`${baseURL}${href}`)

    expect(cancelled.headers()['content-disposition']).toBe('attachment; filename="fernhill-admin-orders-cancelled.csv"')

    const unknown = await page.request.get(`${baseURL}/api/admin/orders.csv?status=archived`)

    expect(unknown.headers()['content-disposition']).toBe('attachment; filename="fernhill-admin-orders-all.csv"')
    expect(unknown.headers()['content-type']).toMatch(/^text\/csv/)
    expect((await unknown.text()).split('\r\n')).toHaveLength(502)
  })
})
