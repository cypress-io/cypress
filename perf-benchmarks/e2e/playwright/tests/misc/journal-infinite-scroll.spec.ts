// bench-tags: intercept, dom, navigation
import type { Locator, Page, Request, Response } from '@playwright/test'
import { expect, test } from '../../fixtures'

const PAGE_ENDS = [40, 60, 80, 95]

const isPostsRequest = (req: Request) => req.method() === 'GET' && new URL(req.url()).pathname === '/api/posts'
const isPosts = (res: Response) => isPostsRequest(res.request())
const range = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => String(from - i))
const postIds = (posts: Locator) => posts.evaluateAll((els) => els.map((el) => el.getAttribute('data-id')))

// The twin of cy.scrollTo('bottom') and cy.scrollTo(x, y): set the window's scroll position.
const scrollToBottom = (page: Page) => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
const scrollTo = (page: Page, y: number) => page.evaluate((top) => window.scrollTo(0, top), y)

// The twin of '@posts.all': every posts page the journal requests.
function recordPostRequests (page: Page) {
  const requests: Request[] = []

  page.on('request', (req) => {
    if (isPostsRequest(req)) requests.push(req)
  })

  return requests
}

test.describe('Journal infinite scroll', () => {
  test('loads the first 20 posts', async ({ page }) => {
    const requests = recordPostRequests(page)
    const firstPage = page.waitForResponse(isPosts)

    await page.goto('/journal')

    const response = await firstPage
    const params = new URL(response.url()).searchParams
    const body = await response.json()

    expect(params.get('limit')).toBe('20')
    expect(params.has('cursor')).toBe(false)
    expect(body.total).toBe(95)
    expect(body.items).toHaveLength(20)
    expect(typeof body.nextCursor).toBe('string')
    expect(body.nextCursor).not.toBe('')

    await expect(page).toHaveTitle('Journal · Fernhill Outfitters')

    const posts = page.getByTestId('journal-post')
    const first = posts.first()

    await expect(posts).toHaveCount(20)
    expect(await postIds(posts)).toEqual(range(95, 76))
    await expect(first.getByTestId('journal-post-title')).toHaveText('Myths and Truths of Avalanche Safety')
    await expect(first.getByTestId('journal-post-title')).toHaveAttribute('href', '/journal/95')
    await expect(first.getByTestId('journal-post-author')).toHaveText('Freya Lindqvist')
    await expect(first.getByTestId('journal-post-date')).toHaveText('Nov 1, 2026')
    await expect(first.getByTestId('journal-post-excerpt')).not.toBeEmpty()
    await expect(page.getByTestId('journal-sentinel')).toHaveCount(1)
    await expect(page.getByTestId('journal-end')).toHaveCount(0)
    await expect(page.getByTestId('journal-back-to-top')).toHaveCount(0)
    expect(requests).toHaveLength(1)
  })

  test('scrolling to the bottom loads the next page', async ({ page }) => {
    const requests = recordPostRequests(page)
    const firstPage = page.waitForResponse(isPosts)

    await page.goto('/journal')

    const { nextCursor } = await (await firstPage).json()
    const posts = page.getByTestId('journal-post')

    await expect(posts).toHaveCount(20)

    const secondPage = page.waitForResponse(isPosts)

    await scrollToBottom(page)

    const response = await secondPage

    expect(new URL(response.url()).searchParams.get('cursor')).toBe(nextCursor)
    expect((await response.json()).items[0].id).toBe(75)

    await expect(posts).toHaveCount(40)
    expect(await postIds(posts)).toEqual(range(95, 56))
    await expect(page.getByTestId('journal-loading')).toHaveCount(0)
    await expect(page.getByTestId('journal-sentinel')).toHaveCount(1)
    await expect(page.getByTestId('journal-end')).toHaveCount(0)
    expect(requests).toHaveLength(2)
  })

  test('scrolling to the end shows "You\'re all caught up" after 95 posts', async ({ page }) => {
    const requests = recordPostRequests(page)
    const posts = page.getByTestId('journal-post')
    let response = page.waitForResponse(isPosts)

    await page.goto('/journal')
    await response
    await expect(posts).toHaveCount(20)

    let last: Response | undefined

    for (const count of PAGE_ENDS) {
      response = page.waitForResponse(isPosts)
      await scrollToBottom(page)
      last = await response
      await expect(posts).toHaveCount(count)
    }

    expect((await last!.json()).nextCursor).toBeNull()
    await expect(page.getByTestId('journal-end')).toBeVisible()
    await expect(page.getByTestId('journal-end')).toHaveText('You\'re all caught up')
    await expect(page.getByTestId('journal-sentinel')).toHaveCount(0)
    await expect(posts.last()).toHaveAttribute('data-id', '1')
    await expect(posts.last().getByTestId('journal-post-title')).toHaveText('A Beginner\'s Guide to Layering')
    expect(new Set(await postIds(posts)).size).toBe(95)
    expect(requests).toHaveLength(5)
  })

  test('a slow next page shows a spinner', async ({ page }) => {
    await page.goto('/journal')
    await expect(page.getByTestId('journal-post')).toHaveCount(20)

    await page.route((url) => url.pathname === '/api/posts', async (route) => {
      const response = await route.fetch()

      // Simulated network latency, the twin of res.setDelay(1500).
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.fulfill({ response })
    })

    const slowPage = page.waitForResponse(isPosts)

    await scrollToBottom(page)

    const loading = page.getByTestId('journal-loading')

    await expect(loading).toBeVisible()
    await expect(loading.getByRole('status')).toHaveAttribute('aria-label', 'Loading more posts')
    await expect(page.getByTestId('journal-post')).toHaveCount(20)

    expect((await (await slowPage).json()).items).toHaveLength(20)
    await expect(loading).toHaveCount(0)
    await expect(page.getByTestId('journal-post')).toHaveCount(40)
  })

  test('back to top appears after scrolling and returns to the top', async ({ page }) => {
    const requests = recordPostRequests(page)

    await page.goto('/journal')
    await expect(page.getByTestId('journal-post')).toHaveCount(20)

    const backToTop = page.getByTestId('journal-back-to-top')

    await expect(backToTop).toHaveCount(0)

    await scrollTo(page, 1200)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(1200)
    await expect(backToTop).toBeVisible()
    await expect(backToTop).toHaveText('Back to top')
    await backToTop.click()

    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
    await expect(backToTop).toHaveCount(0)
    expect(requests).toHaveLength(1)
  })
})
