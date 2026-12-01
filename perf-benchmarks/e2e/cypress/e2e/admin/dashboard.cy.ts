// bench-tags: request, intercept, dom, navigation
import { formatCount, formatUsd, kpiDelta } from './admin-helpers'

const STATS = { method: 'GET', pathname: '/api/admin/stats' }

interface Period {
  revenue: number
  orders: number
  averageOrderValue: number
  customers: number
}

interface Stats extends Period {
  range: string
  previous: Period
  series: Array<{ date: string, revenue: number, orders: number }>
  statusCounts: Record<string, number>
}

// The four KPI cards as the dashboard should render them for a stats response.
function expectedKpis (stats: Stats) {
  return [
    { id: 'revenue', value: formatUsd(stats.revenue), delta: kpiDelta(stats.revenue, stats.previous.revenue) },
    { id: 'orders', value: formatCount(stats.orders), delta: kpiDelta(stats.orders, stats.previous.orders) },
    { id: 'aov', value: formatUsd(stats.averageOrderValue), delta: kpiDelta(stats.averageOrderValue, stats.previous.averageOrderValue) },
    { id: 'customers', value: formatCount(stats.customers), delta: kpiDelta(stats.customers, stats.previous.customers) },
  ]
}

function checkDashboard (stats: Stats) {
  cy.getByTest('admin-kpi').should('have.length', 4)

  expectedKpis(stats).forEach(({ id, value, delta }) => {
    cy.get(`[data-test="admin-kpi"][data-id="${id}"]`).within(() => {
      cy.getByTest('admin-kpi-value').should('have.text', value)
      cy.getByTest('admin-kpi-delta')
        .should('have.attr', 'data-trend', delta.trend)
        .and('have.text', `${delta.text} vs previous period`)
    })
  })

  Object.entries(stats.statusCounts).forEach(([status, count]) => {
    cy.get(`[data-test="admin-status-count"][data-id="${status}"]`).should('have.text', `${status} ${formatCount(count)}`)
  })

  cy.getByTest('admin-sales-chart')
    .should('have.attr', 'data-points', String(stats.series.length))
    .and('have.attr', 'data-total', stats.revenue.toFixed(2))
}

// Counts the pixels drawn on the chart, and those in the bar colour (--accent).
function measureChart (canvas: HTMLCanvasElement) {
  const accent = canvas.ownerDocument.defaultView!.getComputedStyle(canvas).getPropertyValue('--accent').trim()
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16))
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
  let painted = 0
  let bars = 0

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue

    painted++

    if (Math.abs(data[i] - r) <= 2 && Math.abs(data[i + 1] - g) <= 2 && Math.abs(data[i + 2] - b) <= 2) bars++
  }

  return { size: canvas.width * canvas.height, painted, bars }
}

describe('Admin dashboard', () => {
  beforeEach(() => {
    // The store clock restarts on reset, so the date ranges are the seeded ones.
    cy.resetDb()
  })

  it('shows KPI cards that match /api/admin/stats', () => {
    cy.login('admin')
    cy.intercept(STATS).as('stats')
    cy.visit('/admin')

    cy.title().should('eq', 'Back office · Fernhill Outfitters')
    cy.wait('@stats').its('request.url').should('match', /\/api\/admin\/stats\?range=30d$/)
    cy.getByTest('admin-range').should('have.value', '30d')
    cy.getByTest('admin-nav-dashboard').should('have.class', 'active')

    cy.request('/api/admin/stats?range=30d').its('body').then((stats: Stats) => {
      expect(stats.range).to.equal('30d')
      expect(stats.series).to.have.length(30)
      expect(Cypress._.sum(Object.values(stats.statusCounts))).to.equal(500)

      checkDashboard(stats)
    })
  })

  it('draws the daily revenue chart on the canvas', () => {
    cy.login('admin')
    cy.visit('/admin')

    cy.request('/api/admin/stats?range=30d').its('body').then((stats: Stats) => {
      cy.getByTest('admin-sales-chart')
        .should('have.attr', 'data-points', '30')
        .and('have.attr', 'aria-label', `Daily revenue for 30 days, ${formatUsd(stats.revenue)} in total`)
    })

    cy.getByTest('admin-sales-chart').should(($canvas) => {
      const canvas = $canvas[0] as HTMLCanvasElement
      const { size, painted, bars } = measureChart(canvas)

      expect(canvas.width, 'backing store width').to.be.greaterThan(0)
      expect(canvas.width).to.equal(Math.round(canvas.clientWidth * canvas.ownerDocument.defaultView!.devicePixelRatio))
      expect(painted / size, 'share of painted pixels').to.be.greaterThan(0.2)
      expect(bars / size, 'share of pixels in the bar colour').to.be.greaterThan(0.15)
    })
  })

  it('loads new stats when the range changes', () => {
    cy.login('admin')
    cy.intercept(STATS).as('stats')
    cy.visit('/admin')
    cy.wait('@stats')
    cy.getByTest('admin-sales-chart').should('have.attr', 'data-points', '30')

    cy.getByTest('admin-range').select('7d')
    cy.location('search').should('eq', '?range=7d')
    cy.wait('@stats').then(({ request, response }) => {
      expect(request.url).to.match(/\?range=7d$/)
      expect(response?.statusCode).to.equal(200)
      expect(response?.body).to.include({ range: '7d', from: '2026-10-26T00:00:00.000Z' })

      checkDashboard(response?.body)
    })

    cy.getByTest('admin-range').select('90d')
    cy.wait('@stats').its('response.body.series').should('have.length', 90)
    cy.getByTest('admin-sales-chart').should('have.attr', 'data-points', '90')

    // The range is in the URL, so Back returns to the 7-day view and loads it again.
    cy.go('back')
    cy.location('search').should('eq', '?range=7d')
    cy.getByTest('admin-range').should('have.value', '7d')
    cy.wait('@stats').its('request.url').should('match', /\?range=7d$/)
    cy.getByTest('admin-sales-chart').should('have.attr', 'data-points', '7')
    cy.get('@stats.all').should('have.length', 4)
  })

  it('renders a stubbed stats response', () => {
    cy.login('admin')
    cy.intercept(STATS, { fixture: 'admin-stats-stub.json' }).as('stats')
    cy.visit('/admin?range=7d')
    cy.wait('@stats').its('request.url').should('match', /\?range=7d$/)

    const kpis = [
      { id: 'revenue', value: '$38,412.65', delta: '+9.4%', trend: 'up' },
      { id: 'orders', value: '42', delta: '-6.7%', trend: 'down' },
      { id: 'aov', value: '$914.59', delta: '+17.2%', trend: 'up' },
      { id: 'customers', value: '31', delta: '+0.0%', trend: 'flat' },
    ]

    cy.getByTest('admin-kpi').should('have.length', 4)
    kpis.forEach(({ id, value, delta, trend }) => {
      cy.get(`[data-test="admin-kpi"][data-id="${id}"]`).within(() => {
        cy.getByTest('admin-kpi-value').should('have.text', value)
        cy.getByTest('admin-kpi-delta').should('have.attr', 'data-trend', trend).and('have.text', `${delta} vs previous period`)
      })
    })

    cy.getByTest('admin-status-count').should(($counts) => {
      expect(Cypress._.map($counts, 'textContent')).to.deep.equal(['pending 14', 'processing 22', 'shipped 61', 'delivered 371', 'cancelled 32'])
    })

    cy.getByTest('admin-sales-chart')
      .should('have.attr', 'data-points', '7')
      .and('have.attr', 'data-total', '38412.65')
      .and('have.attr', 'aria-label', 'Daily revenue for 7 days, $38,412.65 in total')

    cy.fixture('admin-stats-stub.json').then((stub: Stats) => checkDashboard(stub))
  })

  it('shows the 403 page to a customer', () => {
    cy.login('customer')
    cy.intercept(STATS).as('stats')
    cy.visit('/admin')

    cy.getByTest('forbidden').should('be.visible').within(() => {
      cy.get('h1').should('have.text', 'You don\'t have access to this page')
    })
    cy.title().should('eq', 'Access denied · Fernhill Outfitters')
    cy.getByTest('admin-page').should('not.exist')
    cy.get('@stats.all').should('have.length', 0)

    cy.request({ url: '/api/admin/stats?range=30d', failOnStatusCode: false }).then(({ status, body }) => {
      expect(status).to.equal(403)
      expect(body).to.deep.equal({ error: 'Forbidden' })
    })

    cy.getByTest('forbidden-home').click()
    cy.location('pathname').should('eq', '/')
    cy.getByTest('home-hero').should('be.visible')
  })
})
