// bench-tags: dom, intercept, typing, request
import { ORDER_STATUSES, dataIds, parseMoney } from './admin-helpers'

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

const row = (id: number) => cy.get(`[data-test="admin-orders-row"][data-id="${id}"]`)
const sortButton = (column: string) => cy.get(`[data-test="admin-orders-sort"][data-id="${column}"]`)

// Each row's id and the parsed value of one of its cells, in table order.
const cellValues = ($rows: JQuery<HTMLElement>, cell: string, parse: (text: string) => number): CellValue[] => {
  return Cypress._.map($rows, (el) => ({ id: Number(el.getAttribute('data-id')), value: parse(el.querySelector(`[data-test="${cell}"]`)!.textContent!) }))
}

// Ids of the rows that are out of order: sorted by value, ties by id, both in `dir`.
const misordered = (rows: CellValue[], dir: 1 | -1) => {
  return rows.slice(1).filter((cur, i) => (Math.sign(cur.value - rows[i].value) || Math.sign(cur.id - rows[i].id)) !== dir).map((cur) => cur.id)
}

describe('Admin orders table', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login('admin')
    cy.visit('/admin/orders')
    cy.getByTest('admin-orders-count').should('have.text', 'Showing 500 of 500 orders')
  })

  after(() => {
    // Leave the seeded statuses for the specs that follow.
    cy.resetDb()
  })

  it('renders all 500 orders with a formatted total on every row', () => {
    cy.title().should('eq', 'Orders · Back office · Fernhill Outfitters')
    cy.getByTest('admin-orders-row').should('have.length', 500)
    cy.getByTest('admin-orders-total').should(($totals) => {
      const totals = Cypress._.map($totals, (el) => el.textContent!)

      expect(totals).to.have.length(500)
      expect(totals.filter((text) => !MONEY.test(text)), 'totals not formatted as money').to.deep.equal([])
    })

    // The default order is id descending, so the newest order comes first.
    sortButton('id').parent().should('have.attr', 'aria-sort', 'descending')
    cy.getByTest('admin-orders-row').last().should('have.attr', 'data-id', '1001')
    cy.getByTest('admin-orders-row').first().should('have.attr', 'data-id', '1500').within(() => {
      cy.getByTest('admin-orders-id').should('have.text', '#1500')
      cy.getByTest('admin-orders-date').should('have.text', 'Nov 1, 2026')
      cy.getByTest('admin-orders-customer').should('contain.text', 'Samuel Larsen').and('contain.text', 'samuel.larsen@example.com')
      cy.getByTest('admin-orders-items').should('have.text', '8')
      cy.getByTest('admin-orders-total').should('have.text', '$2,369.92')
      cy.getByTest('admin-orders-row-status').should('have.value', 'processing')
    })
  })

  it('sorts by total', () => {
    sortButton('total').click()
    sortButton('total').should('have.text', 'Total ▲').parent().should('have.attr', 'aria-sort', 'ascending')
    sortButton('id').parent().should('have.attr', 'aria-sort', 'none')
    cy.getByTest('admin-orders-row').should(($rows) => {
      const rows = cellValues($rows, 'admin-orders-total', parseMoney)

      expect(rows).to.have.length(500)
      expect(misordered(rows, 1), 'rows out of order').to.deep.equal([])
      expect(rows[0]).to.deep.equal({ id: 1204, value: 18.98 })
    })

    // Clicking the sorted column reverses it.
    sortButton('total').click()
    sortButton('total').should('have.text', 'Total ▼').parent().should('have.attr', 'aria-sort', 'descending')
    cy.getByTest('admin-orders-row').should(($rows) => {
      const rows = cellValues($rows, 'admin-orders-total', parseMoney)

      expect(misordered(rows, -1), 'rows out of order').to.deep.equal([])
      expect(rows[0]).to.deep.equal({ id: 1449, value: 2868.89 })
    })
  })

  it('sorts by date', () => {
    sortButton('date').click()
    sortButton('date').parent().should('have.attr', 'aria-sort', 'ascending')
    cy.getByTest('admin-orders-row').should(($rows) => {
      const rows = cellValues($rows, 'admin-orders-date', Date.parse)

      expect(misordered(rows, 1), 'rows out of order').to.deep.equal([])
    })
    cy.getByTest('admin-orders-row').first().should('have.attr', 'data-id', '1001').getByTest('admin-orders-date').should('have.text', 'Jul 4, 2026')

    sortButton('date').click()
    sortButton('date').parent().should('have.attr', 'aria-sort', 'descending')
    cy.getByTest('admin-orders-row').should(($rows) => {
      const rows = cellValues($rows, 'admin-orders-date', Date.parse)

      expect(misordered(rows, -1), 'rows out of order').to.deep.equal([])
    })
    cy.getByTest('admin-orders-row').first().should('have.attr', 'data-id', '1500').getByTest('admin-orders-date').should('have.text', 'Nov 1, 2026')
  })

  it('filters by status', () => {
    cy.request('/api/admin/stats').its('body.statusCounts').then((counts: Record<string, number>) => {
      ORDER_STATUSES.forEach((status) => {
        cy.getByTest('admin-orders-status').select(status)
        cy.getByTest('admin-orders-count').should('have.text', `Showing ${counts[status]} of 500 orders`)
        cy.getByTest('admin-orders-row').should(($rows) => {
          const statuses = Cypress._.map($rows, (el) => ({ id: el.getAttribute('data-id'), status: el.getAttribute('data-status') }))

          expect(statuses).to.have.length(counts[status])
          expect(statuses.filter(({ status: rowStatus }) => rowStatus !== status), `rows not ${status}`).to.deep.equal([])
        })
        cy.getByTest('admin-orders-export').should('have.attr', 'href', `/api/admin/orders.csv?status=${status}`)
      })
    })

    cy.getByTest('admin-orders-status').select('pending')
    cy.getByTest('admin-orders-row').should(($rows) => {
      expect(dataIds($rows)).to.deep.equal(PENDING_IDS)
    })

    cy.getByTest('admin-orders-status').select('all')
    cy.getByTest('admin-orders-count').should('have.text', 'Showing 500 of 500 orders')
    cy.getByTest('admin-orders-export').should('have.attr', 'href', '/api/admin/orders.csv')
  })

  it('searches by order number, customer name or email', () => {
    cy.getByTest('admin-orders-search').type('ava.thompson@example.com')
    cy.getByTest('admin-orders-row').should('have.length', 12).each(($row) => {
      expect($row.find('[data-test="admin-orders-customer"]').text()).to.contain('Ava Thompson')
    })
    cy.getByTest('admin-orders-row').first().should('have.attr', 'data-id', '1497')

    // Case-insensitive, and the same orders the API finds.
    cy.getByTest('admin-orders-search').clear().type('LARSEN')
    cy.request('/api/admin/orders?q=larsen').its('body').then(({ items, total }: { items: OrderSummary[], total: number }) => {
      expect(total).to.be.greaterThan(1)
      cy.getByTest('admin-orders-count').should('have.text', `Showing ${total} of 500 orders`)
      cy.getByTest('admin-orders-row').then(dataIds).should('deep.equal', items.map((order) => order.id))
    })

    cy.getByTest('admin-orders-search').clear().type('1497')
    cy.getByTest('admin-orders-row').should('have.length', 1).and('have.attr', 'data-id', '1497')
    cy.getByTest('admin-orders-export').should('have.attr', 'href', '/api/admin/orders.csv?q=1497')

    cy.getByTest('admin-orders-search').clear().type('no-such-customer@example.com')
    cy.getByTest('admin-orders-empty').should('have.text', 'No orders match these filters.')
    cy.getByTest('admin-orders-count').should('have.text', 'Showing 0 of 500 orders')
    cy.getByTest('admin-orders-select-all').should('be.disabled')
  })

  it('changes an order status inline and reverts a failed change', () => {
    cy.intercept({ method: 'PATCH', pathname: '/api/admin/orders/1499' }).as('updateOrder')
    cy.intercept({ method: 'PATCH', pathname: '/api/admin/orders/1500' }, {
      statusCode: 503,
      body: { error: 'The order service is busy. Try again in a minute.' },
    }).as('rejectedUpdate')

    row(1499).getByTest('admin-orders-row-status').should('have.value', 'pending').select('processing')
    cy.wait('@updateOrder').then(({ request, response }) => {
      expect(request.body).to.deep.equal({ status: 'processing' })
      expect(response?.statusCode).to.equal(200)
      expect(response?.body).to.include({ id: 1499, status: 'processing' })
    })
    cy.get('[data-test="toast"][data-variant="success"]').getByTest('toast-message').should('have.text', 'Order #1499 marked as processing')
    row(1499).should('have.attr', 'data-status', 'processing')

    row(1500).getByTest('admin-orders-row-status').select('cancelled')
    cy.wait('@rejectedUpdate').its('request.body').should('deep.equal', { status: 'cancelled' })
    cy.get('[data-test="toast"][data-variant="error"]')
      .should('have.attr', 'role', 'alert')
      .getByTest('toast-message')
      .should('have.text', 'Couldn\'t update order #1500: The order service is busy. Try again in a minute.')
    row(1500).should('have.attr', 'data-status', 'processing').getByTest('admin-orders-row-status').should('have.value', 'processing')

    // Only the first change reached the server.
    cy.request('/api/admin/orders?q=1499').its('body.items.0.status').should('eq', 'processing')
    cy.request('/api/admin/orders?q=1500').its('body.items.0.status').should('eq', 'processing')
  })

  it('marks the selected orders as shipped in bulk', () => {
    cy.intercept({ method: 'PATCH', pathname: '/api/admin/orders/bulk' }).as('bulkShip')
    cy.getByTest('admin-orders-bulk-ship').should('be.disabled')

    cy.getByTest('admin-orders-status').select('pending')
    ;[1499, 1494, 1486].forEach((id) => row(id).getByTest('admin-orders-select').check())
    cy.getByTest('admin-orders-selected-count').should('have.text', '3 selected')
    row(1494).should('have.class', 'selected')

    cy.getByTest('admin-orders-bulk-ship').should('be.enabled').and('have.text', 'Mark as shipped').click()
    cy.wait('@bulkShip').then(({ request, response }) => {
      expect(request.body).to.deep.equal({ ids: [1499, 1494, 1486], status: 'shipped' })
      expect(response?.statusCode).to.equal(200)
      expect(response?.body.updated).to.equal(3)
      expect(Cypress._.map(response?.body.items, 'status')).to.deep.equal(['shipped', 'shipped', 'shipped'])
    })
    cy.get('[data-test="toast"][data-variant="success"]').getByTest('toast-message').should('have.text', 'Marked 3 orders as shipped')
    cy.getByTest('admin-orders-selected-count').should('have.text', '0 selected')
    cy.getByTest('admin-orders-bulk-ship').should('be.disabled')

    // Shipped orders leave the pending view.
    cy.getByTest('admin-orders-count').should('have.text', 'Showing 7 of 500 orders')
    row(1499).should('not.exist')

    cy.getByTest('admin-orders-status').select('shipped')
    cy.getByTest('admin-orders-count').should('have.text', 'Showing 57 of 500 orders')
    ;[1499, 1494, 1486].forEach((id) => row(id).should('have.attr', 'data-status', 'shipped'))
    cy.request('/api/admin/orders?status=shipped').its('body.total').should('eq', 57)
  })

  it('toggles every visible row with select all', () => {
    const checkedBoxes = () => cy.get('[data-test="admin-orders-select"]:checked')

    cy.getByTest('admin-orders-select-all').click()
    cy.getByTest('admin-orders-selected-count').should('have.text', '500 selected')
    cy.getByTest('admin-orders-select').should(($boxes) => {
      const unchecked = Cypress._.filter($boxes, (box) => !box.matches(':checked')).map((box) => box.getAttribute('aria-label'))

      expect($boxes).to.have.length(500)
      expect(unchecked, 'unchecked rows').to.deep.equal([])
    })
    cy.get('[data-test="admin-orders-row"].selected').should('have.length', 500)

    // Clearing one row leaves select all indeterminate.
    row(1497).getByTest('admin-orders-select').uncheck()
    cy.getByTest('admin-orders-selected-count').should('have.text', '499 selected')
    cy.getByTest('admin-orders-select-all').should('have.prop', 'indeterminate', true).and('not.be.checked')

    cy.getByTest('admin-orders-select-all').click()
    cy.getByTest('admin-orders-selected-count').should('have.text', '500 selected')
    cy.getByTest('admin-orders-select-all').should('be.checked').and('have.prop', 'indeterminate', false)

    cy.getByTest('admin-orders-select-all').click()
    cy.getByTest('admin-orders-selected-count').should('have.text', '0 selected')
    checkedBoxes().should('have.length', 0)
    cy.getByTest('admin-orders-bulk-ship').should('be.disabled')

    // Select all only covers the visible rows, and the selection outlives the filter.
    cy.getByTest('admin-orders-status').select('cancelled')
    cy.getByTest('admin-orders-select-all').click()
    cy.getByTest('admin-orders-selected-count').should('have.text', '30 selected')
    checkedBoxes().should('have.length', 30)

    cy.getByTest('admin-orders-status').select('all')
    cy.getByTest('admin-orders-selected-count').should('have.text', '30 selected')
    cy.getByTest('admin-orders-select-all').should('have.prop', 'indeterminate', true)
    checkedBoxes().should('have.length', 30)
    cy.get('[data-test="admin-orders-row"][data-status="cancelled"] [data-test="admin-orders-select"]:checked').should('have.length', 30)
  })
})
