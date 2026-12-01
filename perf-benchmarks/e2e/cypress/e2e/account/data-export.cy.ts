// bench-tags: files, request, navigation
import users from '../../fixtures/users.json'
import orders from '../../fixtures/account-orders.json'
import shippingAddress from '../../fixtures/shipping-address.json'

const ava = users.customer
const CSV_HEADER = 'order_id,date,status,items,subtotal,discount,shipping,total'

type CsvRow = Record<string, string>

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

const downloads = () => Cypress.config('downloadsFolder')
const exportFile = () => `${downloads()}/fernhill-export-${ava.id}.json`
const ordersFile = () => `${downloads()}/fernhill-orders-${ava.id}.csv`
const summaryFile = () => `${downloads()}/account-export-summary.json`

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

describe('Account data export', () => {
  beforeEach(() => {
    cy.resetDb()
    // Chrome renames a repeated download to "name (1).ext", so start empty.
    cy.task('downloads:clear')
    cy.login()
    cy.visit('/account/data')
    cy.getByTest('data-page').should('be.visible')
  })

  it('downloads the JSON export and reads back its contents', () => {
    cy.title().should('eq', 'Your data · Fernhill Outfitters')
    cy.getByTest('data-export-json').should('have.attr', 'href', '/api/me/export.json').click()

    cy.readFile(exportFile()).then((data: AccountExport) => {
      expect(data.user).to.include({ id: ava.id, name: ava.name, email: ava.email, role: 'customer', newsletter: true })
      expect(data.user).not.to.have.property('password')
      expect(data.addresses.map((address) => address.label)).to.deep.equal(['Home', 'Work'])
      expect(data.orders.map((order) => order.id)).to.deep.equal(orders.ids)
      expect(data.orders[0]).to.include({ id: 1497, status: 'shipped', total: 1031.94, email: ava.email })
      expect(data.notifications).to.have.length(7)
      expect(data.notifications.filter((notification) => !notification.read)).to.have.length(3)
      expect(new Date(data.exportedAt).toISOString()).to.equal(data.exportedAt)
    })
  })

  it('downloads the order history CSV and parses it', () => {
    cy.getByTest('data-export-orders').should('have.attr', 'href', '/api/me/orders.csv').click()

    cy.readFile(ordersFile()).should((csv: string) => {
      expect(csv.split('\r\n')[0]).to.equal(CSV_HEADER)
    })
    cy.task<CsvRow[]>('csv:parse', { path: ordersFile() }).then((rows) => {
      expect(Object.keys(rows[0])).to.deep.equal(CSV_HEADER.split(','))
      expect(rows.map((row) => Number(row.order_id))).to.deep.equal(orders.ids)
      expect(rows[0]).to.deep.equal(orders.latestCsvRow)

      const dates = rows.map((row) => row.date)

      dates.forEach((date) => expect(date).to.match(/^\d{4}-\d{2}-\d{2}$/))
      expect(dates).to.deep.equal([...dates].sort().reverse())
      rows.forEach((row) => expect(row.total).to.match(/^\d+\.\d{2}$/))
    })
  })

  it('writes a summary of the export and reads it back', () => {
    cy.getByTest('data-export-json').click()

    cy.readFile(exportFile()).then((data: AccountExport) => {
      cy.writeFile(summaryFile(), summarize(data))
    })

    cy.readFile(summaryFile()).should('deep.equal', {
      customer: ava.email,
      orderCount: orders.ids.length,
      byStatus: orders.byStatus,
      lifetimeSpend: orders.lifetimeSpend,
      latestOrderId: orders.ids[0],
    })
  })

  it('names each download after its Content-Disposition header', () => {
    const files = [
      { link: 'data-export-json', url: '/api/me/export.json', pattern: /^attachment; filename="(fernhill-export-(\d+)\.json)"$/ },
      { link: 'data-export-orders', url: '/api/me/orders.csv', pattern: /^attachment; filename="(fernhill-orders-(\d+)\.csv)"$/ },
    ]

    files.forEach(({ link, url, pattern }) => {
      cy.request(url).its('headers.content-disposition').then((header) => {
        const match = pattern.exec(String(header))

        expect(match, `${url} Content-Disposition`).not.to.equal(null)
        expect(Number(match?.[2]), 'user id in the file name').to.equal(ava.id)

        // An empty download attribute leaves the name to the server.
        cy.getByTest(link).should('have.attr', 'download', '').click()
        cy.readFile(`${downloads()}/${match?.[1]}`).should('exist')
      })
    })

    cy.task('downloads:list').should('deep.equal', [`fernhill-export-${ava.id}.json`, `fernhill-orders-${ava.id}.csv`])
  })

  it('exports as many orders as /api/me/orders lists', () => {
    cy.request('POST', '/api/orders', { ...orders.newOrder, shippingAddress })
      .its('body')
      .should('include', { id: 1501, status: 'pending', total: orders.newOrderTotal })

    cy.request('/api/me/orders').its('body.items').then((items: ExportedOrder[]) => {
      expect(items).to.have.length(orders.ids.length + 1)

      cy.getByTest('data-export-json').click()
      cy.readFile(exportFile()).its('orders').should((exported: ExportedOrder[]) => {
        expect(exported).to.have.length(items.length)
        expect(exported.map((order) => order.id)).to.deep.equal(items.map((item) => item.id))
        expect(exported.map((order) => order.total)).to.deep.equal(items.map((item) => item.total))
        expect(exported[0]).to.include({ id: 1501, status: 'pending' })
      })

      cy.getByTest('account-nav-orders').click()
      cy.location('pathname').should('eq', '/account/orders')
      cy.getByTest('account-order-row')
        .should('have.length', items.length)
        .first()
        .should('have.attr', 'data-id', '1501')
    })
  })
})
