// bench-tags: timers, intercept, request, dom, navigation
import path from 'path'
import type { Page, Request, Response } from '@playwright/test'
import { expect, test } from '../../fixtures'
import stubbed from '../../../cypress/fixtures/product-cart-notifications.json'
import incoming from '../../../cypress/fixtures/product-cart-incoming-notification.json'

const STUBBED_FIXTURE = path.join(__dirname, '../../../cypress/fixtures/product-cart-notifications.json')
const STORE_NOW = new Date('2026-11-01T12:00:00Z')

const isPollRequest = (req: Request) => req.method() === 'GET' && new URL(req.url()).pathname === '/api/notifications'
const isPoll = (res: Response) => isPollRequest(res.request())
const isPost = (pathname: string | RegExp) => (res: Response) => res.request().method() === 'POST' && (typeof pathname === 'string' ? new URL(res.url()).pathname === pathname : pathname.test(new URL(res.url()).pathname))

// The twin of cy.clock(): freeze timers before the app loads, then advance them by hand.
async function freezeClock (page: Page) {
  await page.clock.install({ time: STORE_NOW })
  await page.clock.pauseAt(new Date(STORE_NOW.getTime() + 1000))
}

// The twin of '@poll.all': every notifications poll the page sends.
function recordPolls (page: Page) {
  const polls: Request[] = []

  page.on('request', (req) => {
    if (isPollRequest(req)) polls.push(req)
  })

  return polls
}

test.describe('Notifications', () => {
  test.beforeEach(async ({ resetDb, loginAs }) => {
    // Read flags and test notifications persist on the server.
    await resetDb()
    await loginAs()
  })

  test('the unread badge shows 3 for Ava', async ({ page }) => {
    const poll = page.waitForResponse(isPoll)

    await page.goto('/')

    const { items, unread } = await (await poll).json()

    expect(unread).toBe(3)
    expect(items).toHaveLength(7)

    const bell = page.getByTestId('notifications-bell')

    await expect(page.getByTestId('notifications-badge')).toHaveText('3')
    await expect(bell).toHaveAttribute('aria-label', 'Notifications (3 unread)')
    await expect(bell).toHaveAttribute('aria-expanded', 'false')
    await bell.click()
    await expect(bell).toHaveAttribute('aria-expanded', 'true')

    const dropdown = page.getByTestId('notifications-dropdown')
    const first = dropdown.getByTestId('notification-item').first()

    await expect(dropdown.getByTestId('notifications-mark-all')).toBeEnabled()
    await expect(dropdown.getByTestId('notification-item')).toHaveCount(7)
    expect(await dropdown.locator('[data-test="notification-item"][data-read="false"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-id')))).toEqual(['1', '2', '3'])
    await expect(first.getByTestId('notification-title')).toHaveText('Order #1497 has shipped')
    await expect(first.getByTestId('notification-body')).toHaveText('Your Summit Ridge Shell Jacket is on its way. Track it from your order history.')
  })

  test('polls for notifications every 10 s', async ({ page }) => {
    const polls = recordPolls(page)

    await freezeClock(page)

    const firstPoll = page.waitForResponse(isPoll)

    await page.goto('/')
    await firstPoll
    await expect(page.getByTestId('notifications-badge')).toHaveText('3')

    await page.clock.runFor(9999)
    expect(polls).toHaveLength(1)

    let next = page.waitForResponse(isPoll)

    await page.clock.runFor(1)
    expect((await next).status()).toBe(200)
    expect(polls).toHaveLength(2)

    next = page.waitForResponse(isPoll)
    await page.clock.runFor(10_000)
    await next
    expect(polls).toHaveLength(3)
    await expect(page.getByTestId('notifications-badge')).toHaveText('3')
  })

  test('mark all as read clears the badge', async ({ page }) => {
    let poll = page.waitForResponse(isPoll)

    await page.goto('/')
    await poll
    await expect(page.getByTestId('notifications-badge')).toHaveText('3')

    await page.getByTestId('notifications-bell').click()

    const readAll = page.waitForResponse(isPost('/api/notifications/read-all'))

    await page.getByTestId('notifications-mark-all').click()

    const response = await readAll

    expect(response.status()).toBe(200)
    expect(await response.json()).toEqual({ unread: 0 })
    await expect(page.getByTestId('notifications-badge')).toHaveCount(0)
    await expect(page.getByTestId('notifications-bell')).toHaveAttribute('aria-label', 'Notifications')
    await expect(page.getByTestId('notifications-mark-all')).toBeDisabled()
    await expect(page.getByTestId('notification-item')).toHaveCount(7)
    expect(await page.getByTestId('notification-item').evaluateAll((els) => els.map((el) => el.getAttribute('data-read')))).toEqual(Array(7).fill('true'))

    poll = page.waitForResponse(isPoll)
    await page.reload()
    expect((await (await poll).json()).unread).toBe(0)
    await page.getByTestId('notifications-bell').click()
    await expect(page.getByTestId('notification-item')).toHaveCount(7)
    await expect(page.locator('[data-test="notification-item"][data-read="false"]')).toHaveCount(0)
    await expect(page.getByTestId('notifications-bell')).toHaveAttribute('aria-label', 'Notifications')
    await expect(page.getByTestId('notifications-badge')).toHaveCount(0)
  })

  test('renders notifications from a stubbed response', async ({ page }) => {
    await page.route('**/api/notifications', (route) => (route.request().method() === 'GET' ? route.fulfill({ path: STUBBED_FIXTURE }) : route.fallback()))

    const poll = page.waitForResponse(isPoll)

    await page.goto('/')
    await poll

    await expect(page.getByTestId('notifications-badge')).toHaveText(String(stubbed.unread))
    await page.getByTestId('notifications-bell').click()

    const items = page.getByTestId('notification-item')

    await expect(page.getByTestId('notifications-empty')).toHaveCount(0)
    await expect(items).toHaveCount(stubbed.items.length)

    for (const [index, notification] of stubbed.items.entries()) {
      const item = items.nth(index)

      await expect(item).toHaveAttribute('data-id', String(notification.id))
      await expect(item).toHaveAttribute('data-read', String(notification.read))
      await expect(item.getByTestId('notification-title')).toHaveText(notification.title)
      await expect(item.getByTestId('notification-body')).toHaveText(notification.body)
      await expect(item.getByTestId('notification-time')).toHaveAttribute('datetime', notification.createdAt)
    }

    await expect(page.locator('[data-test="notification-item"][data-id="501"]').getByTestId('notification-time')).toHaveText(/^Nov 2, 2026, 8:15\sAM UTC$/)
  })

  test('a new notification shows up on the next poll', async ({ page, request }) => {
    await freezeClock(page)

    let poll = page.waitForResponse(isPoll)

    await page.goto('/')
    await poll
    await expect(page.getByTestId('notifications-badge')).toHaveText('3')

    const created = await request.post('/api/test/notifications', { data: incoming })
    const body = await created.json()

    expect(created.status()).toBe(201)
    expect(body).toMatchObject({ title: incoming.title, link: incoming.link, read: false })
    await expect(page.getByTestId('notifications-badge')).toHaveText('3')

    poll = page.waitForResponse(isPoll)
    await page.clock.runFor(10_000)
    expect((await (await poll).json()).unread).toBe(4)
    await expect(page.getByTestId('notifications-badge')).toHaveText('4')

    await page.getByTestId('notifications-bell').click()

    const items = page.getByTestId('notification-item')
    const newest = items.first()

    await expect(items).toHaveCount(8)
    await expect(newest).toHaveAttribute('data-id', String(body.id))
    await expect(newest).toHaveAttribute('data-read', 'false')
    await expect(newest.getByTestId('notification-title')).toHaveText(incoming.title)
    await expect(newest.getByTestId('notification-body')).toHaveText(incoming.body)

    const markRead = page.waitForResponse(isPost(/^\/api\/notifications\/\d+\/read$/))

    await newest.click()
    expect((await (await markRead).json()).unread).toBe(3)
    await expect(page).toHaveURL(/\/products\/3$/)
    await expect(page.getByTestId('product-title')).toHaveText('Cascade Crest Backpacking Tent')
    await expect(page.getByTestId('notifications-dropdown')).toHaveCount(0)
    await expect(page.getByTestId('notifications-badge')).toHaveText('3')
  })

  test('polling stops after signing out', async ({ page }) => {
    const polls = recordPolls(page)

    await freezeClock(page)

    let poll = page.waitForResponse(isPoll)

    await page.goto('/')
    await poll
    poll = page.waitForResponse(isPoll)
    await page.clock.runFor(10_000)
    await poll

    await page.getByTestId('user-menu-toggle').click()

    const logout = page.waitForResponse(isPost('/api/auth/logout'))

    await page.getByTestId('user-menu-logout').click()
    expect((await logout).status()).toBe(204)
    await expect(page.getByTestId('toast-message')).toHaveText('You have been signed out')
    await expect(page.getByTestId('notifications-bell')).toHaveCount(0)
    await expect(page.getByTestId('header-login')).toBeVisible()

    await page.clock.runFor(30_000)

    // Load a page after the ticks, so a poll they had fired would already have been seen.
    const posts = page.waitForResponse((res) => res.request().method() === 'GET' && new URL(res.url()).pathname === '/api/posts')

    await page.getByTestId('nav-journal').click()
    await posts
    await expect(page.getByTestId('journal-post')).toHaveCount(20)
    expect(polls).toHaveLength(2)
    await expect(page.getByTestId('toast')).toHaveCount(0)
  })
})
