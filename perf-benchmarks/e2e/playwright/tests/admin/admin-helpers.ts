// Helpers for the admin specs (and misc/fixtures-and-files) only. The Cypress
// twin is cypress/e2e/admin/admin-helpers.ts.
import fs from 'fs'
import path from 'path'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { resetDb } from '../../../shared/node-helpers'

export const FEATURED_IDS = [1, 14, 27, 101, 233, 342, 518, 777]
export const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled']

const FIXTURES = path.resolve(__dirname, '../../../cypress/fixtures')

/** Absolute path of a fixture in cypress/fixtures (shared by both tools). */
export const fixturePath = (name: string) => path.join(FIXTURES, name)

/** Reads a JSON fixture, as cy.fixture does. */
export const readFixture = <T = any>(name: string): T => JSON.parse(fs.readFileSync(fixturePath(name), 'utf8'))

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

/** Formats dollars as the app does with the default USD preference: `$1,031.94`. */
export const formatUsd = (amount: number) => usd.format(amount)

/** Formats a count as the app does: `1,050`. */
export const formatCount = (n: number) => new Intl.NumberFormat('en-US').format(n)

/** `$2,868.89` becomes 2868.89. */
export const parseMoney = (text: string) => Number(text.replace(/[$,]/g, ''))

/** Integer cents, so that sums of prices compare exactly. */
export const cents = (amount: number) => Math.round(amount * 100)

/** The KPI delta text the dashboard shows: `+9.4%`, `-6.7%`, or `—` without a previous period. */
export function kpiDelta (current: number, previous: number) {
  if (!previous) return { text: '—', trend: 'flat' }

  const pct = ((current - previous) / previous) * 100

  return { text: `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`, trend: pct > 0.05 ? 'up' : pct < -0.05 ? 'down' : 'flat' }
}

/** The `data-id` of each matched element, as numbers, in DOM order. */
export const dataIds = (locator: Locator) => locator.evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-id'))))

/** `pathname` of a request or response URL. */
export const pathnameOf = (url: string) => new URL(url).pathname

/**
 * The backend this worker talks to, for hooks such as afterAll that can't use
 * the test-scoped baseURL fixture (see playwright/fixtures.ts).
 */
export const workerBaseUrl = (testInfo: TestInfo) => `http://localhost:${Number(process.env.FH_APP_PORT ?? 4400) + 2 * testInfo.parallelIndex}`

/** Restores the seed once a spec that changes data has finished. */
export const resetAfterSpec = (testInfo: TestInfo) => resetDb(workerBaseUrl(testInfo))

/** Clicks a download link and resolves with the download. */
export async function download (page: Page, link: Locator) {
  const [file] = await Promise.all([page.waitForEvent('download'), link.click()])

  return file
}
