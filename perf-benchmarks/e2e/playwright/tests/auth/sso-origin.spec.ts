// bench-tags: origin, typing, navigation, intercept
import type { BrowserContext, Page, Response } from '@playwright/test'
import { expect, test } from '../../fixtures'
import users from '../../../cypress/fixtures/users.json'
import accounts from '../../../cypress/fixtures/auth-accounts.json'

const ava = users.customer
const DAY_S = 24 * 60 * 60

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const isSsoExchange = (res: Response) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/auth/sso'

// The twin of cy.intercept('POST', '/api/auth/sso').as('ssoExchange') plus '@ssoExchange.all'.
function recordSsoExchanges (page: Page) {
  const urls: string[] = []

  page.on('request', (req) => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/auth/sso') urls.push(req.url())
  })

  return urls
}

async function sessionCookie (context: BrowserContext) {
  return (await context.cookies()).find((c) => c.name === 'fh_session')
}

test.describe('FernID single sign-on', () => {
  test.beforeEach(async ({ resetDb }) => {
    // FernID refuses locked accounts, so start from the seed.
    await resetDb()
  })

  test('signs in with FernID and returns to the app', async ({ page, baseURL, ssoOrigin }) => {
    await page.goto('/login?next=%2Faccount')
    await expect(page.getByTestId('login-sso')).toHaveText('Sign in with FernID')
    await page.getByTestId('login-sso').click()

    await expect(page).toHaveURL(new RegExp(`^${escapeRegExp(ssoOrigin)}/authorize\\?`))

    const params = new URL(page.url()).searchParams

    expect(params.get('client_id'), 'client_id').toBe('fernhill')
    expect(params.get('redirect_uri'), 'redirect_uri').toBe(`${baseURL}/sso/callback`)
    expect(params.get('state'), 'state').toMatch(/^[0-9a-f]{32}$/)
    await expect(page).toHaveTitle('Sign in · FernID')

    await page.getByTestId('sso-email').fill(ava.email)
    await page.getByTestId('sso-password').fill(ava.password)

    const exchange = page.waitForResponse(isSsoExchange)

    await page.getByTestId('sso-submit').click()

    expect((await exchange).status()).toBe(200)
    await expect(page).toHaveURL(`${baseURL}/account`)
    await expect(page.getByTestId('toast-message')).toHaveText('Signed in with FernID as Ava Thompson')
    await expect(page.getByTestId('account-email')).toHaveText(ava.email)
    expect(await page.evaluate(() => window.sessionStorage.getItem('fh_sso_state'))).toBeNull()
  })

  test('shows sso-error inside FernID for a wrong password', async ({ page, baseURL, request, ssoOrigin }) => {
    const exchanges = recordSsoExchanges(page)

    await page.goto('/login')
    await page.getByTestId('login-sso').click()
    await expect(page).toHaveURL(new RegExp(`^${escapeRegExp(ssoOrigin)}/authorize\\?`))

    await page.getByTestId('sso-email').fill(ava.email)
    await page.getByTestId('sso-password').fill(accounts.wrongPasswords[1])
    await page.getByTestId('sso-submit').click()

    const error = page.getByTestId('sso-error')

    await expect(error).toHaveText('Incorrect email or password.')
    await expect(error).toHaveAttribute('role', 'alert')
    await expect(page).toHaveURL(`${ssoOrigin}/authorize`)
    await expect(page).toHaveTitle('Sign in · FernID')
    await expect(page.getByTestId('sso-email')).toHaveValue(ava.email)
    await expect(page.getByTestId('sso-password')).toHaveValue('')
    // The re-rendered form still carries the request, so the user can try again.
    await expect(page.locator('input[name="state"]')).toHaveValue(/^[0-9a-f]{32}$/)

    // FernID failures don't count towards the Fernhill lockout.
    expect((await (await request.get(`${baseURL}/api/test/state`)).json()).lockedAccounts).toEqual([])
    expect(exchanges).toHaveLength(0)
  })

  test('returns with an access_denied message when FernID sign-in is cancelled', async ({ page, baseURL, ssoOrigin }) => {
    const exchanges = recordSsoExchanges(page)

    await page.goto('/login')
    await page.getByTestId('login-sso').click()
    await expect(page).toHaveURL(new RegExp(`^${escapeRegExp(ssoOrigin)}/authorize\\?`))

    await expect(page.getByTestId('sso-cancel')).toHaveText('Cancel')
    await page.getByTestId('sso-cancel').click()

    await expect(page).toHaveURL(new RegExp(`^${escapeRegExp(baseURL!)}/sso/callback\\?error=access_denied&state=[0-9a-f]{32}$`))

    const error = page.getByTestId('sso-callback-error')

    await expect(error).toHaveAttribute('data-kind', 'cancelled')
    await expect(error).toHaveText('Sign-in with FernID was cancelled.')
    await expect(page).toHaveTitle('Signing in · Fernhill Outfitters')
    expect(await page.evaluate(() => window.sessionStorage.getItem('fh_sso_state'))).toBeNull()
    await expect(page.getByTestId('header-login')).toBeVisible()
    expect(exchanges).toHaveLength(0)

    await page.getByTestId('sso-callback-retry').click()
    await expect(page).toHaveURL(`${baseURL}/login`)
    await expect(page.getByTestId('login-page')).toBeVisible()
  })

  test('rejects a sign-in whose state was tampered with', async ({ page, baseURL, ssoOrigin }) => {
    const forgedState = accounts.forgedSsoState
    const exchanges = recordSsoExchanges(page)

    await page.goto('/login')
    await page.getByTestId('login-sso').click()
    await expect(page).toHaveURL(new RegExp(`^${escapeRegExp(ssoOrigin)}/authorize\\?`))

    await page.locator('input[name="state"]').evaluate((input: HTMLInputElement, value) => { input.value = value }, forgedState)
    await page.getByTestId('sso-email').fill(ava.email)
    await page.getByTestId('sso-password').fill(ava.password)
    await page.getByTestId('sso-submit').click()

    await expect(page).toHaveURL(new RegExp(`^${escapeRegExp(baseURL!)}/sso/callback\\?code=[^&]+&state=${forgedState}$`))

    const error = page.getByTestId('sso-callback-error')

    await expect(error).toHaveAttribute('data-kind', 'state')
    await expect(error).toHaveText('We couldn\'t verify this sign-in request. Please try again.')

    const storedState = await page.evaluate(() => window.sessionStorage.getItem('fh_sso_state'))

    expect(storedState).toMatch(/^[0-9a-f]{32}$/)
    expect(storedState).not.toBe(forgedState)

    // The code is never exchanged, so no session exists.
    expect(exchanges).toHaveLength(0)
    expect((await page.request.get(`${baseURL}/api/auth/me`)).status()).toBe(401)
    await expect(page.getByTestId('header-login')).toBeVisible()
  })

  test('lets a FernID user open checkout', async ({ page, context, baseURL, seedCart, ssoOrigin }) => {
    await seedCart([{ productId: 1, variantId: '1-s-slate', qty: 1 }])
    await page.goto('/checkout')
    await expect(page).toHaveURL(`${baseURL}/login?next=%2Fcheckout`)
    await page.getByTestId('login-sso').click()
    await expect(page).toHaveURL(new RegExp(`^${escapeRegExp(ssoOrigin)}/authorize\\?`))

    await page.getByTestId('sso-email').fill(ava.email)
    await page.getByTestId('sso-password').fill(ava.password)

    const exchange = page.waitForResponse(isSsoExchange)

    await page.getByTestId('sso-submit').click()

    expect((await exchange).status()).toBe(200)
    await expect(page).toHaveURL(`${baseURL}/checkout`)
    await expect(page).toHaveTitle('Checkout: Shipping · Fernhill Outfitters')

    const shippingStep = page.locator('[data-test="checkout-step"][data-id="shipping"]')

    await expect(shippingStep).toHaveAttribute('aria-current', 'step')
    await expect(shippingStep).toHaveAttribute('data-state', 'current')
    await expect(page.getByTestId('checkout-summary-line')).toHaveCount(1)
    await expect(page.getByTestId('checkout-summary-line')).toHaveAttribute('data-id', '1-s-slate')
    await expect(page.getByTestId('checkout-summary-total')).toHaveText('$189.99')
    await expect(page.getByTestId('checkout-saved-address').locator('option')).toHaveCount(3)

    // FernID sessions are always remembered for 30 days.
    const cookie = await sessionCookie(context)
    const nowS = Date.now() / 1000

    expect(cookie, 'fh_session').toBeDefined()
    expect(cookie!.expires, 'expiry').toBeGreaterThanOrEqual(nowS + 30 * DAY_S - 120)
    expect(cookie!.expires, 'expiry').toBeLessThanOrEqual(nowS + 30 * DAY_S + 120)
  })
})
