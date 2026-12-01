// bench-tags: request, intercept, dom, navigation
import type { Page, Request, Response } from '@playwright/test'
import { expect, test } from '../../fixtures'
import { fixturePath, formatCount, formatUsd, kpiDelta, pathnameOf, readFixture } from './admin-helpers'

const isStats = (r: Request | Response) => pathnameOf(r.url()) === '/api/admin/stats'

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

async function checkDashboard (page: Page, stats: Stats) {
  await expect(page.getByTestId('admin-kpi')).toHaveCount(4)

  for (const { id, value, delta } of expectedKpis(stats)) {
    const card = page.locator(`[data-test="admin-kpi"][data-id="${id}"]`)

    await expect(card.getByTestId('admin-kpi-value')).toHaveText(value)
    await expect(card.getByTestId('admin-kpi-delta')).toHaveAttribute('data-trend', delta.trend)
    await expect(card.getByTestId('admin-kpi-delta')).toHaveText(`${delta.text} vs previous period`)
  }

  for (const [status, count] of Object.entries(stats.statusCounts)) {
    await expect(page.locator(`[data-test="admin-status-count"][data-id="${status}"]`)).toHaveText(`${status} ${formatCount(count)}`)
  }

  const chart = page.getByTestId('admin-sales-chart')

  await expect(chart).toHaveAttribute('data-points', String(stats.series.length))
  await expect(chart).toHaveAttribute('data-total', stats.revenue.toFixed(2))
}

// Counts the pixels drawn on the chart, and those in the bar colour (--accent).
// Runs in the page, so it must not use anything from this module's scope.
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

  return {
    size: canvas.width * canvas.height,
    painted,
    bars,
    width: canvas.width,
    expectedWidth: Math.round(canvas.clientWidth * canvas.ownerDocument.defaultView!.devicePixelRatio),
  }
}

test.describe('Admin dashboard', () => {
  test.beforeEach(async ({ resetDb }) => {
    // The store clock restarts on reset, so the date ranges are the seeded ones.
    await resetDb()
  })

  test('shows KPI cards that match /api/admin/stats', async ({ page, loginAs, baseURL }) => {
    await loginAs('admin')

    const [statsResponse] = await Promise.all([page.waitForResponse(isStats), page.goto('/admin')])

    await expect(page).toHaveTitle('Back office · Fernhill Outfitters')
    expect(statsResponse.url()).toMatch(/\/api\/admin\/stats\?range=30d$/)
    await expect(page.getByTestId('admin-range')).toHaveValue('30d')
    await expect(page.getByTestId('admin-nav-dashboard')).toHaveClass(/\bactive\b/)

    const stats: Stats = await (await page.request.get(`${baseURL}/api/admin/stats?range=30d`)).json()

    expect(stats.range).toBe('30d')
    expect(stats.series).toHaveLength(30)
    expect(Object.values(stats.statusCounts).reduce((sum, n) => sum + n, 0)).toBe(500)

    await checkDashboard(page, stats)
  })

  test('draws the daily revenue chart on the canvas', async ({ page, loginAs, baseURL }) => {
    await loginAs('admin')
    await page.goto('/admin')

    const stats: Stats = await (await page.request.get(`${baseURL}/api/admin/stats?range=30d`)).json()
    const chart = page.getByTestId('admin-sales-chart')

    await expect(chart).toHaveAttribute('data-points', '30')
    await expect(chart).toHaveAttribute('aria-label', `Daily revenue for 30 days, ${formatUsd(stats.revenue)} in total`)

    await expect.poll(async () => {
      const { size, painted, bars, width, expectedWidth } = await chart.evaluate(measureChart)

      expect(width, 'backing store width').toBeGreaterThan(0)
      expect(width).toBe(expectedWidth)
      expect(painted / size, 'share of painted pixels').toBeGreaterThan(0.2)
      expect(bars / size, 'share of pixels in the bar colour').toBeGreaterThan(0.15)

      return true
    }).toBe(true)
  })

  test('loads new stats when the range changes', async ({ page, loginAs }) => {
    await loginAs('admin')

    const statsRequests: string[] = []

    page.on('request', (request) => {
      if (isStats(request)) statsRequests.push(request.url())
    })

    await Promise.all([page.waitForResponse(isStats), page.goto('/admin')])
    await expect(page.getByTestId('admin-sales-chart')).toHaveAttribute('data-points', '30')

    const [weekResponse] = await Promise.all([page.waitForResponse(isStats), page.getByTestId('admin-range').selectOption('7d')])

    await expect(page).toHaveURL(/\/admin\?range=7d$/)
    expect(weekResponse.url()).toMatch(/\?range=7d$/)
    expect(weekResponse.status()).toBe(200)

    const week: Stats = await weekResponse.json()

    expect(week).toMatchObject({ range: '7d', from: '2026-10-26T00:00:00.000Z' })
    await checkDashboard(page, week)

    const [quarterResponse] = await Promise.all([page.waitForResponse(isStats), page.getByTestId('admin-range').selectOption('90d')])

    expect((await quarterResponse.json()).series).toHaveLength(90)
    await expect(page.getByTestId('admin-sales-chart')).toHaveAttribute('data-points', '90')

    // The range is in the URL, so Back returns to the 7-day view and loads it again.
    const [backResponse] = await Promise.all([page.waitForResponse(isStats), page.goBack()])

    await expect(page).toHaveURL(/\/admin\?range=7d$/)
    await expect(page.getByTestId('admin-range')).toHaveValue('7d')
    expect(backResponse.url()).toMatch(/\?range=7d$/)
    await expect(page.getByTestId('admin-sales-chart')).toHaveAttribute('data-points', '7')
    expect(statsRequests).toHaveLength(4)
  })

  test('renders a stubbed stats response', async ({ page, loginAs }) => {
    await loginAs('admin')
    await page.route((url) => url.pathname === '/api/admin/stats', (route) => route.fulfill({ path: fixturePath('admin-stats-stub.json') }))

    const [statsRequest] = await Promise.all([page.waitForRequest(isStats), page.goto('/admin?range=7d')])

    expect(statsRequest.url()).toMatch(/\?range=7d$/)

    const kpis = [
      { id: 'revenue', value: '$38,412.65', delta: '+9.4%', trend: 'up' },
      { id: 'orders', value: '42', delta: '-6.7%', trend: 'down' },
      { id: 'aov', value: '$914.59', delta: '+17.2%', trend: 'up' },
      { id: 'customers', value: '31', delta: '+0.0%', trend: 'flat' },
    ]

    await expect(page.getByTestId('admin-kpi')).toHaveCount(4)

    for (const { id, value, delta, trend } of kpis) {
      const card = page.locator(`[data-test="admin-kpi"][data-id="${id}"]`)

      await expect(card.getByTestId('admin-kpi-value')).toHaveText(value)
      await expect(card.getByTestId('admin-kpi-delta')).toHaveAttribute('data-trend', trend)
      await expect(card.getByTestId('admin-kpi-delta')).toHaveText(`${delta} vs previous period`)
    }

    await expect(page.getByTestId('admin-status-count')).toHaveText(['pending 14', 'processing 22', 'shipped 61', 'delivered 371', 'cancelled 32'])

    const chart = page.getByTestId('admin-sales-chart')

    await expect(chart).toHaveAttribute('data-points', '7')
    await expect(chart).toHaveAttribute('data-total', '38412.65')
    await expect(chart).toHaveAttribute('aria-label', 'Daily revenue for 7 days, $38,412.65 in total')

    await checkDashboard(page, readFixture<Stats>('admin-stats-stub.json'))
  })

  test('shows the 403 page to a customer', async ({ page, loginAs, baseURL }) => {
    await loginAs('customer')

    const statsRequests: string[] = []

    page.on('request', (request) => {
      if (isStats(request)) statsRequests.push(request.url())
    })

    await page.goto('/admin')

    const forbidden = page.getByTestId('forbidden')

    await expect(forbidden).toBeVisible()
    await expect(forbidden.locator('h1')).toHaveText('You don\'t have access to this page')
    await expect(page).toHaveTitle('Access denied · Fernhill Outfitters')
    await expect(page.getByTestId('admin-page')).toHaveCount(0)
    expect(statsRequests).toHaveLength(0)

    const response = await page.request.get(`${baseURL}/api/admin/stats?range=30d`)

    expect(response.status()).toBe(403)
    expect(await response.json()).toEqual({ error: 'Forbidden' })

    await page.getByTestId('forbidden-home').click()
    await expect(page).toHaveURL(`${baseURL}/`)
    await expect(page.getByTestId('home-hero')).toBeVisible()
  })
})
