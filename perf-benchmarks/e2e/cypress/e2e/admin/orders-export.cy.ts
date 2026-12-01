// bench-tags: files, request, dom
import { cents, dataIds } from './admin-helpers'

const CSV_HEADER = 'order_id,date,customer,email,status,items,total'
const CSV_START = /^order_id,date,customer,email,status,items,total\r\n/
const FILE_NAME = /^fernhill-admin-orders-(all|pending|processing|shipped|delivered|cancelled)\.csv$/

type CsvRow = Record<string, string>

interface OrderSummary {
  id: number
  status: string
  total: number
}

const downloaded = (name: string) => `${Cypress.config('downloadsFolder')}/${name}`

describe('Admin orders export', () => {
  beforeEach(() => {
    cy.resetDb()
    // Chrome renames a repeated download to "name (1).ext", so start empty.
    cy.task('downloads:clear')
    cy.login('admin')
    cy.visit('/admin/orders')
    cy.getByTest('admin-orders-count').should('have.text', 'Showing 500 of 500 orders')
  })

  it('exports every order as CSV', () => {
    cy.getByTest('admin-orders-export').should('have.attr', 'href', '/api/admin/orders.csv').and('have.text', 'Export CSV').click()

    cy.readFile(downloaded('fernhill-admin-orders-all.csv')).should((csv: string) => {
      const lines = csv.split('\r\n')

      expect(lines[0]).to.equal(CSV_HEADER)
      // A header, 500 records and the empty string after the final CRLF.
      expect(lines).to.have.length(502)
      expect(lines[501]).to.equal('')
    })

    cy.task<CsvRow[]>('csv:parse', { path: downloaded('fernhill-admin-orders-all.csv') }).then((rows) => {
      expect(rows).to.have.length(500)
      expect(Object.keys(rows[0])).to.deep.equal(CSV_HEADER.split(','))
      expect(rows[0]).to.deep.equal({ order_id: '1500', date: '2026-11-01', customer: 'Samuel Larsen', email: 'samuel.larsen@example.com', status: 'processing', items: '8', total: '2369.92' })
      expect(rows[499]).to.deep.equal({ order_id: '1001', date: '2026-07-04', customer: 'Freya Brennan', email: 'freya.brennan@example.com', status: 'delivered', items: '2', total: '180.97' })
      expect(rows.filter((row) => !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !/^\d+\.\d{2}$/.test(row.total)), 'rows with a malformed date or total').to.deep.equal([])

      // Same orders, in the same order, as the table.
      cy.getByTest('admin-orders-row').then(dataIds).should('deep.equal', rows.map((row) => Number(row.order_id)))
    })
  })

  it('exports only the orders with the filtered status', () => {
    cy.getByTest('admin-orders-status').select('shipped')
    cy.getByTest('admin-orders-count').should('have.text', 'Showing 54 of 500 orders')
    cy.getByTest('admin-orders-export').should('have.attr', 'href', '/api/admin/orders.csv?status=shipped').click()

    // The click doesn't wait for the download, and cy.task doesn't retry, so
    // wait for Chrome to save the file before parsing it.
    cy.readFile(downloaded('fernhill-admin-orders-shipped.csv')).should('match', CSV_START)
    cy.task<CsvRow[]>('csv:parse', { path: downloaded('fernhill-admin-orders-shipped.csv') }).then((rows) => {
      expect(rows).to.have.length(54)
      expect(Cypress._.uniq(rows.map((row) => row.status))).to.deep.equal(['shipped'])
      expect(rows.map((row) => row.order_id)).to.include('1497')

      cy.getByTest('admin-orders-row').then(dataIds).should('deep.equal', rows.map((row) => Number(row.order_id)))
    })

    cy.request('/api/admin/stats').its('body.statusCounts.shipped').should('eq', 54)
  })

  it('has CSV totals that add up to the API', () => {
    cy.getByTest('admin-orders-export').click()
    cy.readFile(downloaded('fernhill-admin-orders-all.csv')).should('match', CSV_START)

    cy.request('/api/admin/orders').its('body').then(({ items, total }: { items: OrderSummary[], total: number }) => {
      cy.task<CsvRow[]>('csv:parse', { path: downloaded('fernhill-admin-orders-all.csv') }).then((rows) => {
        const csvCents = rows.reduce((sum, row) => sum + cents(Number(row.total)), 0)
        const apiCents = items.reduce((sum, order) => sum + cents(order.total), 0)

        expect(rows).to.have.length(total)
        expect(csvCents, 'sum of CSV totals in cents').to.equal(apiCents)
        expect(csvCents).to.equal(45845367)
        expect(Cypress._.fromPairs(rows.map((row) => [row.order_id, Number(row.total)])))
          .to.deep.equal(Cypress._.fromPairs(items.map((order) => [String(order.id), order.total])))
      })
    })
  })

  it('names the file after the status filter', () => {
    ;['pending', 'cancelled', 'all'].forEach((status) => {
      cy.getByTest('admin-orders-status').select(status)
      cy.getByTest('admin-orders-export').click()
      cy.readFile(downloaded(`fernhill-admin-orders-${status}.csv`)).should('match', CSV_START)
    })

    cy.task<string[]>('downloads:list').should('deep.equal', [
      'fernhill-admin-orders-all.csv',
      'fernhill-admin-orders-cancelled.csv',
      'fernhill-admin-orders-pending.csv',
    ]).each((name: string) => {
      expect(name).to.match(FILE_NAME)
    })

    // The name comes from Content-Disposition; an unknown status exports everything.
    cy.getByTest('admin-orders-status').select('cancelled')
    cy.getByTest('admin-orders-export').invoke('attr', 'href').then((href) => {
      cy.request(String(href)).its('headers.content-disposition').should('eq', 'attachment; filename="fernhill-admin-orders-cancelled.csv"')
    })
    cy.request('/api/admin/orders.csv?status=archived').then(({ headers, body }) => {
      expect(headers['content-disposition']).to.equal('attachment; filename="fernhill-admin-orders-all.csv"')
      expect(headers['content-type']).to.match(/^text\/csv/)
      expect(String(body).split('\r\n')).to.have.length(502)
    })
  })
})
