// bench-tags: request, intercept, navigation, dom
import type { BrowserContext } from '@playwright/test'
import { expect, test } from '../../fixtures'
import users from '../../../cypress/fixtures/users.json'
import accounts from '../../../cypress/fixtures/auth-accounts.json'

const ava = users.customer
const liam = users.secondCustomer
const morgan = users.admin
const DAY_S = 24 * 60 * 60

// fh_session is `<base64url JSON payload>.<base64url HMAC>`.
const decodePayload = (value: string) => JSON.parse(Buffer.from(value.split('.')[0], 'base64url').toString())
const encodePayload = (data: object) => Buffer.from(JSON.stringify(data)).toString('base64url')

async function sessionCookie (context: BrowserContext) {
  return (await context.cookies()).find((c) => c.name === 'fh_session')
}

test.describe('Session and auth API', () => {
  test.beforeEach(async ({ resetDb }) => {
    await resetDb()
  })

  test('caches the login session and restores it without signing in again', async ({ page, context, request, baseURL, loginAs, resetDb }) => {
    await loginAs('secondCustomer')
    await page.goto('/account')
    await expect(page.getByTestId('account-email')).toHaveText(liam.email)

    // Five failed attempts lock Liam's password sign-in, so a fresh login would get 423.
    for (const [attempt, password] of accounts.wrongPasswords.entries()) {
      const res = await request.post(`${baseURL}/api/auth/login`, { data: { email: liam.email, password } })

      expect(res.status()).toBe(attempt < 4 ? 401 : 423)
    }

    const locked = await request.post(`${baseURL}/api/auth/login`, { data: { email: liam.email, password: liam.password } })

    expect(locked.status()).toBe(423)

    await context.clearCookies()
    expect(await sessionCookie(context)).toBeUndefined()

    await loginAs('secondCustomer')
    await page.goto('/account')
    await expect(page.getByTestId('account-email')).toHaveText(liam.email)
    await expect(page.getByTestId('user-menu-name')).toHaveText('Liam')

    // Unlock Liam again so later specs on this backend can sign in.
    await resetDb()
  })

  test('renders the account page from the /api/auth/me response', async ({ page, loginAs }) => {
    await loginAs()

    const meResponse = page.waitForResponse((res) => res.request().method() === 'GET' && new URL(res.url()).pathname === '/api/auth/me')

    await page.goto('/account')

    const me = await meResponse

    expect(me.status()).toBe(200)
    expect(me.headers()['cache-control']).toBe('no-store')

    const { user } = await me.json()

    expect(user).toMatchObject({ id: ava.id, name: ava.name, email: ava.email, role: 'customer' })
    expect(user).not.toHaveProperty('password')

    await expect(page.getByTestId('account-email')).toHaveText(user.email)
    await expect(page.getByTestId('profile-name')).toHaveValue(user.name)
    await expect(page.getByTestId('profile-email')).toHaveValue(user.email)
    await expect(page.getByTestId('profile-email')).toHaveAttribute('readonly')
    await expect(page.getByTestId('profile-phone')).toHaveValue(user.phone)
    await expect(page.getByTestId('profile-bio')).toHaveValue(user.bio)
    await expect(page.getByTestId('profile-bio-count')).toHaveText(`${user.bio.length}/280`)

    if (user.newsletter) await expect(page.getByTestId('profile-newsletter')).toBeChecked()
    else await expect(page.getByTestId('profile-newsletter')).not.toBeChecked()

    await expect(page.getByTestId('avatar-placeholder')).toHaveText('AT')
    await expect(page.getByTestId('user-menu-name')).toHaveText(user.name.split(' ')[0])
  })

  test('shows the back-office link to an admin but not to a customer', async ({ page, baseURL, loginAs }) => {
    await loginAs('admin')
    await page.goto('/')
    await expect(page.getByTestId('user-menu-name')).toHaveText('Morgan')
    await page.getByTestId('user-menu-toggle').click()

    let menu = page.getByTestId('user-menu')

    await expect(menu.getByTestId('user-menu-email')).toHaveText(morgan.email)
    await expect(menu.getByTestId('user-menu-admin')).toHaveAttribute('href', '/admin')
    await menu.getByTestId('user-menu-admin').click()
    await expect(page).toHaveURL(`${baseURL}/admin`)
    await expect(page.getByTestId('admin-dashboard')).toBeVisible()

    await loginAs('customer')
    await page.goto('/')
    await page.getByTestId('user-menu-toggle').click()
    menu = page.getByTestId('user-menu')
    await expect(menu.getByTestId('user-menu-email')).toHaveText(ava.email)
    await expect(menu.getByTestId('user-menu-account')).toBeVisible()
    await expect(menu.getByTestId('user-menu-admin')).toHaveCount(0)

    await page.goto('/admin')
    await expect(page.getByTestId('forbidden')).toContainText('You don\'t have access to this page')
    await expect(page).toHaveTitle('Access denied · Fernhill Outfitters')
  })

  test('redirects a protected route to /login?next= without a session', async ({ page, baseURL }) => {
    await page.goto('/admin/orders')
    await expect(page).toHaveURL(`${baseURL}/login?next=%2Fadmin%2Forders`)

    await page.goto('/account/orders/1497')
    await expect(page).toHaveURL(`${baseURL}/login?next=%2Faccount%2Forders%2F1497`)
    await expect(page.getByTestId('login-page')).toBeVisible()
    await expect(page).toHaveTitle('Sign in · Fernhill Outfitters')

    await page.getByTestId('login-email').fill(ava.email)
    await page.getByTestId('login-password').fill(ava.password)
    await page.getByTestId('login-submit').click()

    await expect(page).toHaveURL(`${baseURL}/account/orders/1497`)
    await expect(page.getByTestId('order-detail-id')).toHaveText('1497')
    await expect(page.getByTestId('order-detail-total')).toHaveText('$1,031.94')
  })

  test('sets the fh_session cookie as HttpOnly, SameSite=Lax and valid for 30 days', async ({ page, context, loginAs }) => {
    await loginAs()
    await page.goto('/')
    await expect(page.getByTestId('user-menu-name')).toHaveText('Ava')

    const cookie = await sessionCookie(context)
    const nowS = Date.now() / 1000

    expect(cookie, 'fh_session').toBeDefined()
    expect(cookie!.httpOnly, 'httpOnly').toBe(true)
    expect(cookie!.secure, 'secure').toBe(false)
    expect(cookie!.sameSite, 'sameSite').toBe('Lax')
    expect(cookie!.path, 'path').toBe('/')
    expect(cookie!.domain, 'domain').toBe('localhost')
    // loginAs caches the session, so the cookie may have been issued earlier in the run.
    expect(cookie!.expires, 'expiry').toBeGreaterThanOrEqual(nowS + 29 * DAY_S)
    expect(cookie!.expires, 'expiry').toBeLessThanOrEqual(nowS + 30 * DAY_S + 60)
    expect(decodePayload(cookie!.value), 'payload').toEqual({ uid: ava.id, role: 'customer' })

    // HttpOnly keeps it away from page scripts.
    expect(await page.evaluate(() => document.cookie)).not.toContain('fh_session')
  })

  test('signs the user out when the cookies are cleared', async ({ page, context, baseURL, loginAs }) => {
    await loginAs()
    await page.goto('/account')
    await expect(page.getByTestId('account-email')).toHaveText(ava.email)

    await context.clearCookies()
    expect(await sessionCookie(context)).toBeUndefined()
    await page.reload()

    await expect(page).toHaveURL(`${baseURL}/login?next=%2Faccount`)
    await expect(page.getByTestId('header-login')).toBeVisible()
    await expect(page.getByTestId('user-menu-toggle')).toHaveCount(0)
  })

  test('answers GET /api/auth/me with 200 for a session cookie and 401 without one', async ({ page, context, baseURL, loginAs }) => {
    // page.request shares the browser context's cookies, as cy.request does.
    const anonymous = await page.request.get(`${baseURL}/api/auth/me`)

    expect(anonymous.status()).toBe(401)
    expect(await anonymous.json()).toEqual({ error: 'Not signed in' })

    await loginAs()

    const me = await page.request.get(`${baseURL}/api/auth/me`)

    expect(me.status()).toBe(200)
    expect(me.headers()['cache-control']).toBe('no-store')
    expect((await me.json()).user).toMatchObject({ id: ava.id, email: ava.email, role: 'customer' })

    // A payload edited to claim the admin role no longer matches its signature.
    const signature = (await sessionCookie(context))!.value.split('.')[1]

    await context.addCookies([{ name: 'fh_session', value: `${encodePayload({ uid: ava.id, role: 'admin' })}.${signature}`, url: baseURL, httpOnly: true, sameSite: 'Lax' }])
    expect((await page.request.get(`${baseURL}/api/auth/me`)).status()).toBe(401)
    expect((await page.request.get(`${baseURL}/api/admin/stats?range=7d`)).status()).toBe(401)
  })
})
