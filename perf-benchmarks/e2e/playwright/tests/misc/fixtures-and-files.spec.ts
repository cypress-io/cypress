// bench-tags: files, request
import fs from 'fs'
import { expect, test } from '../../fixtures'
import { readCsvFile, seedDb } from '../../../shared/node-helpers'
import { FEATURED_IDS, cents, fixturePath, readFixture, resetAfterSpec } from '../admin/admin-helpers'

interface RestockLine {
  productId: number
  variantId: string
  name: string
  qty: number
}

interface RestockOrder {
  reference: string
  supplier: { name: string, contact: string, email: string, phone: string }
  requestedBy: string
  deliverBy: string
  lines: RestockLine[]
}

interface ProductSummary {
  id: number
  name: string
  price: number
  image: string
  defaultVariantId: string
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const RECEIVING_HEADER = 'reference,variant_id,qty,received_by\r\n'

const productsUrl = (baseURL: string, order: RestockOrder) => `${baseURL}/api/products?ids=${order.lines.map((line) => line.productId).join(',')}`

// A purchase order priced at today's catalog prices, as a buyer would file it.
function restockSummary (order: RestockOrder, products: ProductSummary[]) {
  const lines = order.lines.map((line, i) => ({
    productId: line.productId,
    variantId: line.variantId,
    name: line.name,
    qty: line.qty,
    unitPrice: products[i].price,
    lineTotal: (cents(products[i].price) * line.qty) / 100,
  }))

  return {
    reference: order.reference,
    supplier: order.supplier.name,
    deliverBy: order.deliverBy,
    lines,
    units: lines.reduce((sum, line) => sum + line.qty, 0),
    total: lines.reduce((sum, line) => sum + cents(line.lineTotal), 0) / 100,
  }
}

test.describe('Fixtures and files', () => {
  let restock: RestockOrder

  test.beforeEach(async ({ resetDb }) => {
    await resetDb()
    restock = readFixture<RestockOrder>('admin-restock-order.json')
  })

  test.afterAll(async ({}, testInfo) => {
    // Drop the seeded batch before the specs that follow.
    await resetAfterSpec(testInfo)
  })

  test('reads a JSON fixture and checks it against the catalog', async ({ request, baseURL }) => {
    expect(restock.reference).toBe('PO-2026-1104')
    expect(restock.lines).toHaveLength(4)
    expect(restock.supplier).toMatchObject({ name: 'Cascadia Outdoor Supply Co.', email: 'hannah.whitaker@example.com' })

    // The fixture names real catalog products and their default variants.
    const { items }: { items: ProductSummary[] } = await (await request.get(productsUrl(baseURL!, restock))).json()

    expect(items.map((item) => item.id)).toEqual(restock.lines.map((line) => line.productId))
    expect(items.map((item) => item.name)).toEqual(restock.lines.map((line) => line.name))
    expect(items.map((item) => item.defaultVariantId)).toEqual(restock.lines.map((line) => line.variantId))
  })

  test('writes a JSON file and reads it back', async ({ request, baseURL }, testInfo) => {
    const file = testInfo.outputPath('admin-restock-summary.json')
    const { items }: { items: ProductSummary[] } = await (await request.get(productsUrl(baseURL!, restock))).json()
    const summary = restockSummary(restock, items)

    fs.writeFileSync(file, JSON.stringify(summary, null, 2))
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(summary)

    const saved: ReturnType<typeof restockSummary> = JSON.parse(fs.readFileSync(file, 'utf8'))

    expect(saved.units).toBe(68)
    expect(saved.total).toBe(5929.32)
    expect(saved.lines[0]).toEqual({ productId: 1, variantId: '1-s-slate', name: 'Summit Ridge Shell Jacket', qty: 12, unitPrice: 189.99, lineTotal: 2279.88 })
  })

  test('reads a binary image fixture as raw bytes', async () => {
    const photo = fs.readFileSync(fixturePath('admin-product-photo.png'))

    expect(Buffer.isBuffer(photo), 'a Buffer').toBe(true)
    expect(photo.length, 'size in bytes').toBe(912)
    expect(Array.from(photo.subarray(0, 8)), 'PNG signature').toEqual(PNG_SIGNATURE)
    expect(photo.toString('ascii', 12, 16)).toBe('IHDR')
    expect(photo.readUInt32BE(16), 'width').toBe(160)
    expect(photo.readUInt32BE(20), 'height').toBe(120)
    expect(photo.toString('ascii', photo.length - 8, photo.length - 4)).toBe('IEND')
  })

  test('appends rows to a file with flag a+', async ({}, testInfo) => {
    const log = testInfo.outputPath('admin-receiving-log.csv')
    const rows = restock.lines.map((line) => `${restock.reference},${line.variantId},${line.qty},${restock.requestedBy}\r\n`)

    fs.writeFileSync(log, RECEIVING_HEADER)
    for (const row of rows) fs.writeFileSync(log, row, { flag: 'a+' })

    expect(fs.readFileSync(log, 'utf8')).toBe(RECEIVING_HEADER + rows.join(''))

    const records = readCsvFile(log)

    expect(records).toHaveLength(4)
    expect(records[0]).toEqual({ reference: 'PO-2026-1104', variant_id: '1-s-slate', qty: '12', received_by: 'morgan.reyes@example.com' })
    expect(records.map((record) => Number(record.qty))).toEqual([12, 6, 30, 20])

    // Without the flag, writing replaces the file.
    fs.writeFileSync(log, RECEIVING_HEADER)
    expect(fs.readFileSync(log, 'utf8')).toBe(RECEIVING_HEADER)
  })

  test('seeds a large batch in Node and counts it in /api/test/state', async ({ request, baseURL }) => {
    expect(await (await request.get(`${baseURL}/api/test/state`)).json()).toMatchObject({ orders: 500, products: 1000 })

    const { added, state } = await seedDb(baseURL!, { orders: 1000, products: 500 })

    expect(added.products).toHaveLength(500)
    expect(added.orders).toHaveLength(1000)
    expect([added.products[0], added.products[499]]).toEqual([1001, 1500])
    expect([added.orders[0], added.orders[999]]).toEqual([1501, 2500])
    expect(state).toMatchObject({ orders: 1500, products: 1500 })

    expect(await (await request.get(`${baseURL}/api/test/state`)).json()).toMatchObject({ users: 43, orders: 1500, products: 1500 })
    expect((await (await request.get(`${baseURL}/api/products?pageSize=1`)).json()).total).toBe(1500)
  })

  test('waits for promises from the page', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('home-featured-grid').getByTestId('product-card')).toHaveCount(8)

    const { items }: { items: ProductSummary[] } = await page.evaluate(() => fetch('/api/featured').then((res) => res.json()))

    expect(items.map((item) => item.id)).toEqual(FEATURED_IDS)

    // The browser decodes the first product's image at its natural size.
    const decoded = await page.evaluate((src) => new Promise<{ width: number, height: number }>((resolve, reject) => {
      const img = new Image()

      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
      img.onerror = () => reject(new Error(`Could not load ${src}`))
      img.src = src
    }), items[0].image)

    expect(decoded).toEqual({ width: 800, height: 800 })
  })
})
