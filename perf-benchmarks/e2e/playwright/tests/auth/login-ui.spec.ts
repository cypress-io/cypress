// bench-tags: typing, intercept, navigation, dom
import type { BrowserContext, Response } from '@playwright/test'
import { expect, test } from '../../fixtures'
import users from '../../../cypress/fixtures/users.json'
import accounts from '../../../cypress/fixtures/auth-accounts.json'

const ava = users.customer
const zara = accounts.lockout
const THIRTY_DAYS_S = 30 * 24 * 60 * 60
const LOCKED_MESSAGE = 'Too many failed sign-in attempts. This account is locked. Reset your password to unlock it.'

const isLogin = (res: Response) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/auth/login'

async function sessionCookie (context: BrowserContext) {
  return (await context.cookies()).find((c) => c.name === 'fh_session')
}

test.describe('Sign in page', () => {
  test.beforeEach(async ({ resetDb }) => {
    // Failed sign-ins count towards the lockout, so every test starts from the seed.
    await resetDb()
  })

  test('signs in with valid credentials and lands on the account page', async ({ page, baseURL }) => {
    await page.goto('/login')
    await expect(page).toHaveTitle('Sign in · Fernhill Outfitters')

    await page.getByTestId('login-email').fill(ava.email)
    await page.getByTestId('login-password').fill(ava.password)

    const login = page.waitForResponse(isLogin)

    await page.getByTestId('login-submit').click()

    expect((await login).status()).toBe(200)
    await expect(page).toHaveURL(`${baseURL}/account`)
    await expect(page.getByTestId('toast-message')).toHaveText('Welcome back, Ava!')
    await expect(page.getByTestId('account-email')).toHaveText(ava.email)
    await expect(page.getByTestId('user-menu-name')).toHaveText('Ava')
    await expect(page.getByTestId('header-login')).toHaveCount(0)
  })

  test('shows an inline error for a wrong password', async ({ page, baseURL }) => {
    await page.goto('/login')
    await page.getByTestId('login-email').fill(ava.email)
    await page.getByTestId('login-password').fill(accounts.wrongPasswords[0])

    const login = page.waitForResponse(isLogin)

    await page.getByTestId('login-submit').click()

    expect((await login).status()).toBe(401)

    const error = page.getByTestId('login-error')

    await expect(error).toHaveAttribute('data-status', '401')
    await expect(error).toHaveAttribute('role', 'alert')
    await expect(error).toHaveText('Incorrect email or password.')
    await expect(page).toHaveURL(`${baseURL}/login`)
    await expect(page.getByTestId('login-email')).toHaveValue(ava.email)
    await expect(page.getByTestId('login-submit')).toBeEnabled()
    await expect(page.getByTestId('login-submit')).toHaveText('Sign in')
    await expect(page.getByTestId('header-login')).toBeVisible()
  })

  test('validates empty and malformed fields without sending a request', async ({ page }) => {
    const loginRequests: string[] = []

    page.on('request', (req) => {
      if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/auth/login') loginRequests.push(req.url())
    })

    await page.goto('/login')
    await page.getByTestId('login-submit').click()

    await expect(page.getByTestId('login-error-email')).toHaveText('Enter your email address')
    await expect(page.getByTestId('login-error-password')).toHaveText('Enter your password')
    await expect(page.getByTestId('login-email')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByTestId('login-password')).toHaveAttribute('aria-invalid', 'true')

    await page.getByTestId('login-email').fill('ava.thompson@example')
    await page.getByTestId('login-submit').click()
    await expect(page.getByTestId('login-error-email')).toHaveText('Enter a valid email address')

    await page.getByTestId('login-email').fill('ava.thompson@example.com')
    await page.getByTestId('login-submit').click()
    await expect(page.getByTestId('login-error-email')).toHaveCount(0)
    await expect(page.getByTestId('login-email')).not.toHaveAttribute('aria-invalid')
    await expect(page.getByTestId('login-error-password')).toHaveText('Enter your password')

    expect(loginRequests).toHaveLength(0)
    await expect(page.getByTestId('login-error')).toHaveCount(0)
  })

  test('remember me sets a persistent fh_session cookie, otherwise a session cookie', async ({ page, context, baseURL }) => {
    await page.goto('/login')
    await page.getByTestId('login-email').fill(ava.email)
    await page.getByTestId('login-password').fill(ava.password)
    await expect(page.getByTestId('login-remember')).not.toBeChecked()

    let login = page.waitForResponse(isLogin)

    await page.getByTestId('login-submit').click()

    expect((await login).request().postDataJSON().remember).toBe(false)
    await expect(page).toHaveURL(`${baseURL}/account`)

    const sessionOnly = await sessionCookie(context)

    expect(sessionOnly, 'fh_session').toBeDefined()
    expect(sessionOnly!.httpOnly, 'httpOnly').toBe(true)
    expect(sessionOnly!.expires, 'expiry of a session cookie').toBe(-1)

    await context.clearCookies()
    await page.goto('/login')
    await page.getByTestId('login-email').fill(ava.email)
    await page.getByTestId('login-password').fill(ava.password)
    await page.getByTestId('login-remember').check()
    await expect(page.getByTestId('login-remember')).toBeChecked()

    login = page.waitForResponse(isLogin)
    await page.getByTestId('login-submit').click()

    expect((await login).request().postDataJSON().remember).toBe(true)
    await expect(page).toHaveURL(`${baseURL}/account`)

    const remembered = await sessionCookie(context)
    const nowS = Date.now() / 1000

    expect(remembered, 'fh_session').toBeDefined()
    expect(remembered!.expires, 'expiry of a remembered cookie').toBeGreaterThanOrEqual(nowS + THIRTY_DAYS_S - 120)
    expect(remembered!.expires, 'expiry of a remembered cookie').toBeLessThanOrEqual(nowS + THIRTY_DAYS_S + 120)
  })

  test('shows and hides the password', async ({ page }) => {
    await page.goto('/login')

    const password = page.getByTestId('login-password')
    const toggle = page.getByTestId('login-toggle-password')

    await password.fill(ava.password)
    await expect(password).toHaveAttribute('type', 'password')

    await expect(toggle).toHaveText('Show')
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await toggle.click()
    await expect(password).toHaveAttribute('type', 'text')
    await expect(password).toHaveValue(ava.password)
    await expect(toggle).toHaveText('Hide')
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')

    await toggle.click()
    await expect(password).toHaveAttribute('type', 'password')
    await expect(password).toHaveValue(ava.password)
    await expect(toggle).toHaveText('Show')
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  })

  test('returns to the ?next route after signing in', async ({ page, baseURL }) => {
    await page.goto('/products/1')
    await expect(page.getByTestId('product-title')).toHaveText('Summit Ridge Shell Jacket')
    await expect(page.getByTestId('review-login-prompt')).toBeVisible()
    await page.getByTestId('header-login').click()

    await expect(page).toHaveURL(`${baseURL}/login?next=%2Fproducts%2F1`)
    await page.getByTestId('login-email').fill(ava.email)
    await page.getByTestId('login-password').fill(ava.password)

    const login = page.waitForResponse(isLogin)

    await page.getByTestId('login-submit').click()

    expect((await login).status()).toBe(200)
    await expect(page).toHaveURL(`${baseURL}/products/1`)
    await expect(page.getByTestId('product-title')).toHaveText('Summit Ridge Shell Jacket')
    await expect(page.getByTestId('review-form')).toBeVisible()
    await expect(page.getByTestId('review-login-prompt')).toHaveCount(0)
  })

  test('locks the account after 5 failed attempts', async ({ page, baseURL, request }) => {
    await page.goto('/login')
    await page.getByTestId('login-email').fill(zara.email)

    const password = page.getByTestId('login-password')
    const submit = page.getByTestId('login-submit')
    const error = page.getByTestId('login-error')

    for (const wrong of accounts.wrongPasswords.slice(0, 4)) {
      await password.fill(wrong)

      const login = page.waitForResponse(isLogin)

      await submit.click()
      expect((await login).status()).toBe(401)
      await expect(error).toHaveAttribute('data-status', '401')
      await expect(error).toHaveText('Incorrect email or password.')
      await expect(page.getByTestId('login-locked-reset')).toHaveCount(0)
    }

    await password.fill(accounts.wrongPasswords[4])

    let login = page.waitForResponse(isLogin)

    await submit.click()
    expect((await login).status()).toBe(423)
    await expect(error).toHaveAttribute('data-status', '423')
    await expect(error).toContainText(LOCKED_MESSAGE)
    await expect(page.getByTestId('login-locked-reset')).toHaveAttribute('href', '/forgot-password')

    // Even the right password is refused once the account is locked.
    await password.fill(zara.password)
    login = page.waitForResponse(isLogin)
    await submit.click()
    expect((await login).status()).toBe(423)
    await expect(page).toHaveURL(`${baseURL}/login`)
    expect((await (await request.get(`${baseURL}/api/test/state`)).json()).lockedAccounts).toEqual([zara.email])
  })

  test('signing out clears the session and the header', async ({ page, context, baseURL, loginAs }) => {
    await loginAs()
    await page.goto('/account')
    await expect(page.getByTestId('user-menu-name')).toHaveText('Ava')
    await expect(page.getByTestId('notifications-bell')).toBeVisible()

    await page.getByTestId('user-menu-toggle').click()

    const logout = page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/auth/logout')

    await page.getByTestId('user-menu-logout').click()

    expect((await logout).status()).toBe(204)
    await expect(page).toHaveURL(`${baseURL}/`)
    await expect(page.getByTestId('toast-message')).toHaveText('You have been signed out')
    await expect(page.getByTestId('header-login')).toBeVisible()
    await expect(page.getByTestId('user-menu-toggle')).toHaveCount(0)
    await expect(page.getByTestId('notifications-bell')).toHaveCount(0)
    expect(await sessionCookie(context)).toBeUndefined()

    await page.goto('/account')
    await expect(page).toHaveURL(`${baseURL}/login?next=%2Faccount`)
  })
})
