// bench-tags: files, request
import type { SeedResult } from '../../../shared/node-helpers'
import { FEATURED_IDS, cents } from '../admin/admin-helpers'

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

const PHOTO = 'cypress/fixtures/admin-product-photo.png'
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const RECEIVING_HEADER = 'reference,variant_id,qty,received_by\r\n'

const written = (name: string) => `${Cypress.config('downloadsFolder')}/${name}`
const productsUrl = (order: RestockOrder) => `/api/products?ids=${order.lines.map((line) => line.productId).join(',')}`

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

describe('Fixtures and files', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.fixture('admin-restock-order.json').as('restock')
  })

  after(() => {
    // Drop the seeded batch before the specs that follow.
    cy.resetDb()
  })

  it('reads a JSON fixture and checks it against the catalog', function () {
    const restock: RestockOrder = this.restock

    expect(restock.reference).to.equal('PO-2026-1104')
    expect(restock.lines).to.have.length(4)
    cy.get<RestockOrder>('@restock').its('supplier').should('deep.include', { name: 'Cascadia Outdoor Supply Co.', email: 'hannah.whitaker@example.com' })

    // The fixture names real catalog products and their default variants.
    cy.request(productsUrl(restock)).its('body.items').then((items: ProductSummary[]) => {
      expect(items.map((item) => item.id)).to.deep.equal(restock.lines.map((line) => line.productId))
      expect(items.map((item) => item.name)).to.deep.equal(restock.lines.map((line) => line.name))
      expect(items.map((item) => item.defaultVariantId)).to.deep.equal(restock.lines.map((line) => line.variantId))
    })
  })

  it('writes a JSON file and reads it back', function () {
    const restock: RestockOrder = this.restock
    const file = written('admin-restock-summary.json')

    cy.request(productsUrl(restock)).its('body.items').then((items: ProductSummary[]) => {
      const summary = restockSummary(restock, items)

      cy.writeFile(file, summary)
      cy.readFile(file).should('deep.equal', summary)
    })

    cy.readFile(file).then((saved: ReturnType<typeof restockSummary>) => {
      expect(saved.units).to.equal(68)
      expect(saved.total).to.equal(5929.32)
      expect(saved.lines[0]).to.deep.equal({ productId: 1, variantId: '1-s-slate', name: 'Summit Ridge Shell Jacket', qty: 12, unitPrice: 189.99, lineTotal: 2279.88 })
    })
  })

  it('reads a binary image fixture as raw bytes', () => {
    cy.readFile(PHOTO, null).then((photo: Buffer) => {
      expect(Cypress.Buffer.isBuffer(photo), 'a Buffer').to.equal(true)
      expect(photo.length, 'size in bytes').to.equal(912)
      expect(Array.from(photo.subarray(0, 8)), 'PNG signature').to.deep.equal(PNG_SIGNATURE)
      expect(photo.toString('ascii', 12, 16)).to.equal('IHDR')
      expect(photo.readUInt32BE(16), 'width').to.equal(160)
      expect(photo.readUInt32BE(20), 'height').to.equal(120)
      expect(photo.toString('ascii', photo.length - 8, photo.length - 4)).to.equal('IEND')
    })
  })

  it('appends rows to a file with flag a+', function () {
    const restock: RestockOrder = this.restock
    const log = written('admin-receiving-log.csv')
    const rows = restock.lines.map((line) => `${restock.reference},${line.variantId},${line.qty},${restock.requestedBy}\r\n`)

    cy.writeFile(log, RECEIVING_HEADER)
    rows.forEach((row) => cy.writeFile(log, row, { flag: 'a+' }))

    cy.readFile(log).should('equal', RECEIVING_HEADER + rows.join(''))
    cy.task<Array<Record<string, string>>>('csv:parse', { path: log }).then((records) => {
      expect(records).to.have.length(4)
      expect(records[0]).to.deep.equal({ reference: 'PO-2026-1104', variant_id: '1-s-slate', qty: '12', received_by: 'morgan.reyes@example.com' })
      expect(records.map((record) => Number(record.qty))).to.deep.equal([12, 6, 30, 20])
    })

    // Without the flag, writing replaces the file.
    cy.writeFile(log, RECEIVING_HEADER)
    cy.readFile(log).should('equal', RECEIVING_HEADER)
  })

  it('seeds a large batch in Node and counts it in /api/test/state', () => {
    cy.request('/api/test/state').its('body').should('include', { orders: 500, products: 1000 })

    cy.task<SeedResult>('db:seed', { orders: 1000, products: 500 }).then(({ added, state }) => {
      expect(added.products).to.have.length(500)
      expect(added.orders).to.have.length(1000)
      expect([added.products[0], added.products[499]]).to.deep.equal([1001, 1500])
      expect([added.orders[0], added.orders[999]]).to.deep.equal([1501, 2500])
      expect(state).to.include({ orders: 1500, products: 1500 })
    })

    cy.request('/api/test/state').its('body').should('include', { users: 43, orders: 1500, products: 1500 })
    cy.request('/api/products?pageSize=1').its('body.total').should('eq', 1500)
  })

  it('waits for promises from the page', () => {
    cy.visit('/')
    cy.getByTest('home-featured-grid').getByTest('product-card').should('have.length', 8)

    cy.window().then((win) => {
      cy.wrap(win.fetch('/api/featured').then((res) => res.json())).its('items').then((items: ProductSummary[]) => {
        expect(items.map((item) => item.id)).to.deep.equal(FEATURED_IDS)

        // The browser decodes the first product's image at its natural size.
        const decoded = new win.Promise<{ width: number, height: number }>((resolve, reject) => {
          const img = new win.Image()

          img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
          img.onerror = () => reject(new Error(`Could not load ${items[0].image}`))
          img.src = items[0].image
        })

        cy.wrap(decoded).should('deep.equal', { width: 800, height: 800 })
      })
    })
  })
})
