// Helpers for the admin specs (and misc/fixtures-and-files) only. The
// Playwright twin is playwright/tests/admin/admin-helpers.ts.

export const FEATURED_IDS = [1, 14, 27, 101, 233, 342, 518, 777]
export const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled']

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

/** The `data-id` of each element, as numbers, in DOM order. */
export const dataIds = ($els: JQuery<HTMLElement>) => Cypress._.map($els, (el) => Number(el.getAttribute('data-id')))
