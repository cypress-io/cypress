// bench-tags: files, request, navigation
import fs from 'fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../../fixtures'
import { readCsvFile } from '../../../shared/node-helpers'
import users from '../../../cypress/fixtures/users.json'
import orders from '../../../cypress/fixtures/account-orders.json'
import shippingAddress from '../../../cypress/fixtures/shipping-address.json'

const ava = users.customer
const CSV_HEADER = 'order_id,date,status,items,subtotal,discount,shipping,total'

interface ExportedOrder {
  id: number
  status: string
  total: number
}

interface AccountExport {
  exportedAt: string
  user: { id: number, email: string }
  addresses: Array<{ label: string }>
  orders: ExportedOrder[]
  notifications: Array<{ read: boolean }>
}

// What a person checking their export would note down: orders per status and
// what they've spent on orders that weren't cancelled.
function summarize (data: AccountExport) {
  const byStatus: Record<string, number> = {}

  for (const order of data.orders) byStatus[order.status] = (byStatus[order.status] ?? 0) + 1

  const spent = data.orders.filter((order) => order.status !== 'cancelled').reduce((sum, order) => sum + order.total, 0)

  return {
    customer: data.user.email,
    orderCount: data.orders.length,
    byStatus,
    lifetimeSpend: Math.round(spent * 100) / 100,
    latestOrderId: data.orders[0].id,
  }
}

async function download (page: Page, link: string) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId(link).click()])

  return file
}

async function downloadExport (page: Page): Promise<AccountExport> {
  const file = await download(page, 'data-export-json')

  expect(file.suggestedFilename()).toBe(`fernhill-export-${ava.id}.json`)

  return JSON.parse(fs.readFileSync(await file.path(), 'utf8'))
}

test.describe('Account data export', () => {
  test.beforeEach(async ({ page, resetDb, loginAs }) => {
    await resetDb()
    await loginAs()
    await page.goto('/account/data')
    await expect(page.getByTestId('data-page')).toBeVisible()
  })

  test('downloads the JSON export and reads back its contents', async ({ page }) => {
    await expect(page).toHaveTitle('Your data · Fernhill Outfitters')
    await expect(page.getByTestId('data-export-json')).toHaveAttribute('href', '/api/me/export.json')

    const data = await downloadExport(page)

    expect(data.user).toMatchObject({ id: ava.id, name: ava.name, email: ava.email, role: 'customer', newsletter: true })
    expect(data.user).not.toHaveProperty('password')
    expect(data.addresses.map((address) => address.label)).toEqual(['Home', 'Work'])
    expect(data.orders.map((order) => order.id)).toEqual(orders.ids)
    expect(data.orders[0]).toMatchObject({ id: 1497, status: 'shipped', total: 1031.94, email: ava.email })
    expect(data.notifications).toHaveLength(7)
    expect(data.notifications.filter((notification) => !notification.read)).toHaveLength(3)
    expect(new Date(data.exportedAt).toISOString()).toBe(data.exportedAt)
  })

  test('downloads the order history CSV and parses it', async ({ page }) => {
    await expect(page.getByTestId('data-export-orders')).toHaveAttribute('href', '/api/me/orders.csv')

    const file = await download(page, 'data-export-orders')
    const csvPath = await file.path()

    expect(file.suggestedFilename()).toBe(`fernhill-orders-${ava.id}.csv`)
    expect(fs.readFileSync(csvPath, 'utf8').split('\r\n')[0]).toBe(CSV_HEADER)

    const rows = readCsvFile(csvPath)

    expect(Object.keys(rows[0])).toEqual(CSV_HEADER.split(','))
    expect(rows.map((row) => Number(row.order_id))).toEqual(orders.ids)
    expect(rows[0]).toEqual(orders.latestCsvRow)

    const dates = rows.map((row) => row.date)

    for (const date of dates) expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(dates).toEqual([...dates].sort().reverse())
    for (const row of rows) expect(row.total).toMatch(/^\d+\.\d{2}$/)
  })

  test('writes a summary of the export and reads it back', async ({ page }, testInfo) => {
    const data = await downloadExport(page)
    const summaryFile = testInfo.outputPath('account-export-summary.json')

    fs.writeFileSync(summaryFile, JSON.stringify(summarize(data), null, 2))

    expect(JSON.parse(fs.readFileSync(summaryFile, 'utf8'))).toEqual({
      customer: ava.email,
      orderCount: orders.ids.length,
      byStatus: orders.byStatus,
      lifetimeSpend: orders.lifetimeSpend,
      latestOrderId: orders.ids[0],
    })
  })

  test('names each download after its Content-Disposition header', async ({ page, baseURL }) => {
    const files = [
      { link: 'data-export-json', url: '/api/me/export.json', pattern: /^attachment; filename="(fernhill-export-(\d+)\.json)"$/ },
      { link: 'data-export-orders', url: '/api/me/orders.csv', pattern: /^attachment; filename="(fernhill-orders-(\d+)\.csv)"$/ },
    ]
    const names: string[] = []

    for (const { link, url, pattern } of files) {
      // page.request shares the browser context's cookies, as cy.request does.
      const response = await page.request.get(`${baseURL}${url}`)
      const match = pattern.exec(response.headers()['content-disposition'])

      expect(match, `${url} Content-Disposition`).not.toBeNull()
      expect(Number(match?.[2]), 'user id in the file name').toBe(ava.id)

      // An empty download attribute leaves the name to the server.
      await expect(page.getByTestId(link)).toHaveAttribute('download', '')

      const file = await download(page, link)

      expect(file.suggestedFilename()).toBe(match?.[1])
      names.push(file.suggestedFilename())
    }

    expect(names.sort()).toEqual([`fernhill-export-${ava.id}.json`, `fernhill-orders-${ava.id}.csv`])
  })

  test('exports as many orders as /api/me/orders lists', async ({ page, baseURL }) => {
    const placed = await page.request.post(`${baseURL}/api/orders`, { data: { ...orders.newOrder, shippingAddress } })

    expect(await placed.json()).toMatchObject({ id: 1501, status: 'pending', total: orders.newOrderTotal })

    const { items }: { items: ExportedOrder[] } = await (await page.request.get(`${baseURL}/api/me/orders`)).json()

    expect(items).toHaveLength(orders.ids.length + 1)

    const exported = (await downloadExport(page)).orders

    expect(exported).toHaveLength(items.length)
    expect(exported.map((order) => order.id)).toEqual(items.map((item) => item.id))
    expect(exported.map((order) => order.total)).toEqual(items.map((item) => item.total))
    expect(exported[0]).toMatchObject({ id: 1501, status: 'pending' })

    await page.getByTestId('account-nav-orders').click()
    await expect(page).toHaveURL(`${baseURL}/account/orders`)

    const rows = page.getByTestId('account-order-row')

    await expect(rows).toHaveCount(items.length)
    await expect(rows.first()).toHaveAttribute('data-id', '1501')
  })
})
