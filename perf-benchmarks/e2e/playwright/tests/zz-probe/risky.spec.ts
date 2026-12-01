// bench-tags: origin, files, timers, dom, typing
// THROWAWAY probe of the Playwright twins of the risky features; delete after verification.
import fs from 'fs'
import { expect, test } from '../../fixtures'
import { readCsvFile } from '../../../shared/node-helpers'

test.describe('Risky feature probe', () => {
  test.beforeEach(async ({ resetDb }) => {
    await resetDb()
  })

  test('signs in through FernID with plain navigation', async ({ page, ssoOrigin }) => {
    await page.goto('/login?next=/account/orders')
    await page.getByTestId('login-sso').click()
    await expect(page).toHaveURL(new RegExp(`^${ssoOrigin}/authorize`))
    await page.getByTestId('sso-email').fill('ava.thompson@example.com')
    await page.getByTestId('sso-password').fill('Fernhill!2024')
    await page.getByTestId('sso-submit').click()
    await expect(page).toHaveURL(/\/account\/orders$/)
    await expect(page.getByTestId('account-order-row')).toHaveCount(12)
  })

  test('downloads export.json', async ({ page, loginAs }) => {
    await loginAs('customer')
    await page.goto('/account/data')
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('data-export-json').click()])
    expect(download.suggestedFilename()).toBe('fernhill-export-1.json')
    const data = JSON.parse(fs.readFileSync(await download.path(), 'utf8'))
    expect(data.user.email).toBe('ava.thompson@example.com')
    const [csv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('data-export-orders').click()])
    expect(readCsvFile(await csv.path())).toHaveLength(12)
  })

  test('fills the payment iframe and places an order', async ({ page, loginAs, seedCart }) => {
    await loginAs('customer')
    await seedCart([{ productId: 1, variantId: '1-s-slate', qty: 1 }])
    await page.goto('/checkout')
    await page.getByTestId('checkout-name').fill('Ava Thompson')
    await page.getByTestId('checkout-email').fill('ava.thompson@example.com')
    await page.getByTestId('checkout-phone').fill('(503) 555-0142')
    await page.getByTestId('checkout-address1').pressSequentially('1428 Ald')
    await page.getByTestId('checkout-address-suggestion').first().click()
    await expect(page.getByTestId('checkout-zip')).toHaveValue('97205')
    await page.getByTestId('checkout-continue-shipping').click()
    await page.locator('[data-test="checkout-shipping-method"][data-id="express"]').check()
    await page.getByTestId('checkout-continue-delivery').click()
    const frame = page.frameLocator('[data-test="checkout-payment-frame"]')
    await frame.getByTestId('payment-card-number').fill('4242 4242 4242 4242')
    await frame.getByTestId('payment-expiry').fill('12/30')
    await frame.getByTestId('payment-cvc').fill('123')
    await frame.getByTestId('payment-name').fill('Ava Thompson')
    await frame.getByTestId('payment-submit').click()
    await expect(page.getByTestId('checkout-payment-status')).toContainText('Visa ending in 4242')
    await page.getByTestId('checkout-continue-payment').click()
    await page.getByTestId('checkout-place-order').click()
    await expect(page).toHaveURL(/\/orders\/1501\/confirmation$/)
    await expect(page.getByTestId('confirmation-total')).toHaveText('$204.98')
  })

  test('reorders featured products with drag and drop', async ({ page, loginAs }) => {
    await loginAs('admin')
    await page.goto('/admin/featured')
    const items = page.getByTestId('admin-featured-item')
    await items.nth(0).dragTo(items.nth(2))
    await expect(items.nth(2)).toHaveAttribute('data-id', '1')
    await expect(items.nth(0)).toHaveAttribute('data-id', '14')
  })

  test('drops an avatar on the drop zone', async ({ page, loginAs }) => {
    await loginAs('customer')
    await page.goto('/account')
    const bytes = [...fs.readFileSync('cypress/fixtures/avatar.png')]
    const dataTransfer = await page.evaluateHandle((data) => {
      const dt = new DataTransfer()
      dt.items.add(new File([new Uint8Array(data)], 'avatar.png', { type: 'image/png' }))
      return dt
    }, bytes)
    const upload = page.waitForResponse('**/api/me/avatar')
    await page.getByTestId('avatar-dropzone').dispatchEvent('drop', { dataTransfer })
    expect((await upload).status()).toBe(200)
    await expect(page.getByTestId('avatar-preview')).toBeVisible()
  })

  test('drives the poll and toasts with page.clock', async ({ page, loginAs, request }) => {
    await loginAs('customer')
    // Freeze time before the page loads, like cy.clock().
    await page.clock.install({ time: new Date('2026-11-01T12:00:00Z') })
    await page.clock.pauseAt(new Date('2026-11-01T12:00:01Z'))
    const polls: string[] = []
    page.on('request', (r) => { if (r.url().endsWith('/api/notifications')) polls.push(r.url()) })
    const first = page.waitForResponse('**/api/notifications')
    await page.goto('/')
    await first
    await expect(page.getByTestId('notifications-badge')).toHaveText('3')
    await request.post('/api/test/notifications', { data: { to: 'ava.thompson@example.com', title: 'Your Cascade Crest tent shipped' } })
    await page.clock.runFor(9999)
    expect(polls).toHaveLength(1)
    const second = page.waitForResponse('**/api/notifications')
    await page.clock.runFor(1)
    await second
    await expect(page.getByTestId('notifications-badge')).toHaveText('4')
    await page.locator('[data-test="home-featured-grid"] [data-test="product-card"][data-id="1"] [data-test="product-card-add"]').click()
    await expect(page.getByTestId('toast')).toHaveCount(1)
    await page.clock.runFor(3999)
    await expect(page.getByTestId('toast')).toHaveCount(1)
    await page.clock.runFor(1)
    await expect(page.getByTestId('toast')).toHaveCount(0)
  })
})
