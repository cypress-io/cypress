// bench-tags: intercept, request, typing, dom, navigation
import type { Locator, Request, Response } from '@playwright/test'
import { expect, test } from '../../fixtures'
import users from '../../../cypress/fixtures/users.json'
import reviewFixtures from '../../../cypress/fixtures/product-cart-reviews.json'

const { review, tooShort } = reviewFixtures
const SEED_HISTOGRAM = { 1: 0, 2: 0, 3: 9, 4: 12, 5: 16 }

const isReviewsPage = (res: Response) => res.request().method() === 'GET' && new URL(res.url()).pathname === '/api/products/1/reviews'
const isCreateReview = (req: Request) => req.method() === 'POST' && new URL(req.url()).pathname === '/api/products/1/reviews'
const query = (res: Response) => new URL(res.url()).searchParams
const ratings = (els: Locator) => els.evaluateAll((nodes) => nodes.map((el) => Number(el.getAttribute('data-rating'))))

test.describe('Product reviews', () => {
  test.beforeEach(async ({ resetDb }) => {
    // Publishing a review changes product 1's count, average and histogram.
    await resetDb()
  })

  test('pages through all 37 reviews of product 1', async ({ page }) => {
    const seen = new Set<string>()
    const items = page.getByTestId('review-item')
    const collectIds = async () => {
      for (const id of await items.evaluateAll((els) => els.map((el) => String(el.getAttribute('data-id'))))) seen.add(id)
    }

    const firstPage = page.waitForResponse(isReviewsPage)

    await page.goto('/products/1')

    const first = query(await firstPage)

    expect([first.get('sort'), first.get('page')]).toEqual(['newest', '1'])
    await expect(page.getByTestId('reviews-total')).toHaveText('37 reviews')
    await expect(page.getByTestId('reviews-page-status')).toHaveText('Page 1 of 4')
    await expect(page.getByTestId('reviews-prev')).toBeDisabled()
    await expect(items).toHaveCount(10)
    await expect(items.first().getByTestId('review-title')).toHaveText('Solid choice')
    await expect(items.first().getByTestId('review-author')).toHaveText('Sofia M.')
    await expect(items.first().getByTestId('review-rating')).toHaveAttribute('data-rating', '4')
    await collectIds()

    for (const pageNumber of [2, 3, 4]) {
      const next = page.waitForResponse(isReviewsPage)

      await page.getByTestId('reviews-next').click()
      expect(query(await next).get('page')).toBe(String(pageNumber))
      await expect(page.getByTestId('reviews-page-status')).toHaveText(`Page ${pageNumber} of 4`)
      await expect(page.getByTestId('reviews-list')).toHaveAttribute('aria-busy', 'false')
      await expect(items).toHaveCount(pageNumber === 4 ? 7 : 10)
      await collectIds()
    }

    await expect(page.getByTestId('reviews-next')).toBeDisabled()
    await expect(page.getByTestId('reviews-prev')).toBeEnabled()
    expect(seen.size).toBe(37)
  })

  test('sorts reviews by rating', async ({ page }) => {
    const reviewRatings = page.getByTestId('review-rating')
    const sort = page.getByTestId('reviews-sort')
    let response = page.waitForResponse(isReviewsPage)

    await page.goto('/products/1')
    await response
    response = page.waitForResponse(isReviewsPage)
    await page.getByTestId('reviews-next').click()
    await response
    await expect(page.getByTestId('reviews-page-status')).toHaveText('Page 2 of 4')

    response = page.waitForResponse(isReviewsPage)
    await sort.selectOption({ label: 'Lowest rated' })
    await expect(sort).toHaveValue('lowest')

    let params = query(await response)

    expect([params.get('sort'), params.get('page')]).toEqual(['lowest', '1'])
    await expect(page.getByTestId('reviews-page-status')).toHaveText('Page 1 of 4')
    await expect(reviewRatings.first()).toHaveAttribute('data-rating', '3')

    const values = await ratings(reviewRatings)

    expect(values).toHaveLength(10)
    expect(values).toEqual([...values].sort((a, b) => a - b))

    response = page.waitForResponse(isReviewsPage)
    await sort.selectOption({ label: 'Highest rated' })
    await expect(sort).toHaveValue('highest')
    params = query(await response)
    expect([params.get('sort'), params.get('page')]).toEqual(['highest', '1'])
    await expect.poll(() => ratings(reviewRatings)).toEqual(Array(10).fill(5))
  })

  test('the rating histogram matches the API', async ({ page, request }) => {
    const { histogram, total, average } = await (await request.get('/api/products/1/reviews')).json()

    expect(histogram).toEqual(SEED_HISTOGRAM)
    expect(Object.values(histogram as Record<string, number>).reduce((sum, n) => sum + n, 0)).toBe(total)

    await page.goto('/products/1')
    await expect(page.getByTestId('reviews-average')).toHaveText(average.toFixed(1))
    await expect(page.getByTestId('reviews-total')).toHaveText(`${total} reviews`)

    const rows = page.getByTestId('reviews-histogram-row')

    await expect(rows).toHaveCount(5)

    for (let index = 0; index < 5; index++) {
      const stars = 5 - index
      const row = rows.nth(index)

      await expect(row).toHaveAttribute('data-id', String(stars))
      await expect(row.getByTestId('reviews-histogram-count')).toHaveText(String(histogram[stars]))
    }
  })

  test('the rating link jumps down to the reviews without reloading', async ({ page, baseURL }) => {
    let productRequests = 0
    let reviewRequests = 0

    page.on('request', (req) => {
      const { pathname } = new URL(req.url())

      if (req.method() !== 'GET') return
      if (pathname === '/api/products/1') productRequests++
      if (pathname === '/api/products/1/reviews') reviewRequests++
    })

    const firstPage = page.waitForResponse(isReviewsPage)
    const scrollState = () => page.evaluate(() => ({
      scrollY: window.scrollY,
      innerHeight: window.innerHeight,
      headingTop: document.getElementById('reviews-title')!.getBoundingClientRect().top,
    }))

    await page.goto('/products/1')
    await firstPage

    expect(new URL(page.url()).hash).toBe('')

    const before = await scrollState()

    expect(before.scrollY).toBe(0)
    expect(before.headingTop).toBeGreaterThan(before.innerHeight)

    const ratingLink = page.getByTestId('product-rating-link')

    await expect(ratingLink).toHaveAttribute('href', '#reviews-title')
    await ratingLink.click()

    await expect(page).toHaveURL(`${baseURL}/products/1#reviews-title`)
    await expect.poll(async () => {
      const { scrollY, headingTop } = await scrollState()

      return scrollY > 0 && Math.abs(headingTop) <= 1
    }).toBe(true)
    await expect(page.getByTestId('reviews-total')).toHaveText('37 reviews')
    expect(productRequests).toBe(1)
    expect(reviewRequests).toBe(1)
  })

  test('validates the review form before posting', async ({ page, loginAs }) => {
    const createRequests: string[] = []

    await loginAs()
    page.on('request', (req) => {
      if (isCreateReview(req)) createRequests.push(req.url())
    })
    await page.goto('/products/1')

    const form = page.getByTestId('review-form')

    await form.getByTestId('review-form-submit').click()
    await expect(form.getByTestId('review-form-error-rating')).toHaveText('Choose a rating from 1 to 5 stars')
    await expect(form.getByTestId('review-form-error-title')).toHaveText('Give your review a title')
    await expect(form.getByTestId('review-form-error-body')).toHaveText('Tell us a bit more (at least 20 characters)')

    await form.locator(`[data-test="review-form-rating"][data-id="${tooShort.rating}"]`).check()
    await form.getByTestId('review-form-title').fill(tooShort.title)
    await form.getByTestId('review-form-body').fill(tooShort.body)
    await form.getByTestId('review-form-submit').click()

    await expect(form.getByTestId('review-form-error-rating')).toHaveCount(0)
    await expect(form.getByTestId('review-form-error-title')).toHaveText('Give your review a title')
    await expect(form.getByTestId('review-form-title')).toHaveAttribute('aria-invalid', 'true')
    await expect(form.getByTestId('review-form-error-body')).toHaveText('Tell us a bit more (at least 20 characters)')
    await expect(form.getByTestId('review-form-body')).toHaveAttribute('aria-invalid', 'true')

    await form.getByTestId('review-form-title').fill(tooShort.fixedTitle)
    await form.getByTestId('review-form-submit').click()
    await expect(form.getByTestId('review-form-error-title')).toHaveCount(0)
    await expect(form.getByTestId('review-form-error-body')).toBeVisible()

    expect(createRequests).toEqual([])
    await expect(page.getByTestId('reviews-total')).toHaveText('37 reviews')
  })

  test('submitting posts the right body and the review appears', async ({ page, loginAs }) => {
    await loginAs()

    const firstPage = page.waitForResponse(isReviewsPage)

    await page.goto('/products/1')
    await firstPage

    await page.locator(`[data-test="review-form-rating"][data-id="${review.rating}"]`).check()
    await page.getByTestId('review-form-title').fill(review.title)
    await page.getByTestId('review-form-body').fill(review.body)

    const created = page.waitForResponse((res) => isCreateReview(res.request()))
    const reloaded = page.waitForResponse(isReviewsPage)

    await page.getByTestId('review-form-submit').click()

    const response = await created
    const body = await response.json()

    expect(await response.request().headerValue('content-type')).toContain('application/json')
    expect(response.request().postDataJSON()).toEqual({ rating: review.rating, title: review.title, body: review.body })
    expect(response.status()).toBe(201)
    expect(body.reviewCount).toBe(38)
    expect(body.review).toMatchObject({ author: 'Ava T.', rating: review.rating, title: review.title, verified: false })

    const reloadParams = query(await reloaded)

    expect([reloadParams.get('sort'), reloadParams.get('page')]).toEqual(['newest', '1'])

    await expect(page.getByTestId('toast-message')).toHaveText('Thanks! Your review has been published.')
    await expect(page.getByTestId('reviews-total')).toHaveText('38 reviews')
    await expect(page.locator('[data-test="reviews-histogram-row"][data-id="5"]').getByTestId('reviews-histogram-count')).toHaveText('17')

    const newest = page.getByTestId('review-item').first()

    await expect(newest.getByTestId('review-title')).toHaveText(review.title)
    await expect(newest.getByTestId('review-body')).toHaveText(review.body)
    await expect(newest.getByTestId('review-author')).toHaveText('Ava T.')
    await expect(newest.getByTestId('review-date')).toHaveText('Nov 1, 2026')
    await expect(newest.getByTestId('review-rating')).toHaveAttribute('data-rating', String(review.rating))
    await expect(newest.getByTestId('review-verified')).toHaveCount(0)
    await expect(page.getByTestId('review-form-title')).toHaveValue('')
    await expect(page.getByTestId('review-form-body')).toHaveValue('')
  })

  test('logged-out users are asked to log in', async ({ page }) => {
    const { customer } = users

    await page.goto('/products/1')
    await expect(page.getByTestId('reviews-total')).toHaveText('37 reviews')
    await expect(page.getByTestId('review-form')).toHaveCount(0)
    await expect(page.getByTestId('review-login-prompt')).toContainText('Sign in to write a review.')

    const loginLink = page.getByTestId('review-login-link')

    await expect(loginLink).toHaveAttribute('href', '/login?next=%2Fproducts%2F1')
    await loginLink.click()

    await expect(page).toHaveURL(/\/login\?next=%2Fproducts%2F1$/)
    await page.getByTestId('login-email').fill(customer.email)
    await page.getByTestId('login-password').fill(customer.password)
    await page.getByTestId('login-submit').click()

    await expect(page).toHaveURL(/\/products\/1$/)
    await expect(page.getByTestId('toast-message')).toHaveText('Welcome back, Ava!')
    await expect(page.getByTestId('review-login-prompt')).toHaveCount(0)
    await expect(page.getByTestId('review-form')).toBeVisible()
  })
})
