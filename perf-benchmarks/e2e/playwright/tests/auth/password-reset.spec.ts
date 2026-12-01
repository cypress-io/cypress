// bench-tags: typing, request, intercept, navigation
import type { APIRequestContext, Page, Response } from '@playwright/test'
import { expect, test } from '../../fixtures'
import accounts from '../../../cypress/fixtures/auth-accounts.json'
import { latestEmail } from '../../../shared/node-helpers'

// Sofia's password changes in this spec. She is not one of the loginAs roles,
// so other specs' sign-ins are unaffected, and every test starts from the seed.
const sofia = accounts.passwordReset

const isPost = (path: string) => (res: Response) => res.request().method() === 'POST' && new URL(res.url()).pathname === path

// Asks for a reset through the API and returns the link from the email it sends.
async function requestResetLink (request: APIRequestContext, baseURL: string, email: string): Promise<string> {
  expect((await request.post(`${baseURL}/api/auth/forgot`, { data: { email } })).status()).toBe(202)

  const message = await latestEmail(baseURL, email)

  expect(message, `reset email to ${email}`).not.toBeNull()

  return message!.links[0]
}

// The twin of cy.intercept('POST', '/api/auth/reset').as('reset') plus '@reset.all'.
function recordResets (page: Page) {
  const urls: string[] = []

  page.on('request', (req) => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/auth/reset') urls.push(req.url())
  })

  return urls
}

test.describe('Password reset', () => {
  test.beforeEach(async ({ resetDb }) => {
    await resetDb()
  })

  test('confirms a reset request without revealing whether the account exists', async ({ page, baseURL }) => {
    await page.goto('/login')
    await page.getByTestId('login-forgot').click()
    await expect(page).toHaveURL(`${baseURL}/forgot-password`)
    await expect(page).toHaveTitle('Forgot password · Fernhill Outfitters')

    await page.getByTestId('forgot-email').fill(sofia.email)

    let forgot = page.waitForResponse(isPost('/api/auth/forgot'))

    await page.getByTestId('forgot-submit').click()

    const first = await forgot

    expect(first.request().postDataJSON()).toEqual({ email: sofia.email })
    expect(first.status()).toBe(202)
    await expect(page.getByTestId('forgot-success')).toHaveText(`If an account exists for ${sofia.email}, we've sent a link to reset your password. It expires in 1 hour.`)
    await expect(page.getByTestId('forgot-form')).toHaveCount(0)

    // An unknown address gets the same answer, and no email is sent.
    await page.reload()
    await page.getByTestId('forgot-email').fill(accounts.unknownEmail)
    forgot = page.waitForResponse(isPost('/api/auth/forgot'))
    await page.getByTestId('forgot-submit').click()
    expect((await forgot).status()).toBe(202)
    await expect(page.getByTestId('forgot-success')).toHaveText(`If an account exists for ${accounts.unknownEmail}, we've sent a link to reset your password. It expires in 1 hour.`)
    expect(await latestEmail(baseURL!, accounts.unknownEmail)).toBeNull()

    await page.getByTestId('forgot-back').click()
    await expect(page).toHaveURL(`${baseURL}/login`)
  })

  test('emails a reset link for a registered address', async ({ page, baseURL }) => {
    await page.goto('/forgot-password')
    await page.getByTestId('forgot-email').fill(sofia.email)

    const forgot = page.waitForResponse(isPost('/api/auth/forgot'))

    await page.getByTestId('forgot-submit').click()
    await forgot
    await expect(page.getByTestId('forgot-success')).toBeVisible()

    const message = await latestEmail(baseURL!, sofia.email)

    expect(message, 'reset email').not.toBeNull()
    expect(message!.to).toBe(sofia.email)
    expect(message!.subject).toBe('Reset your Fernhill password')
    expect(message!.links).toHaveLength(1)
    expect(message!.links[0]).toMatch(new RegExp(`^${baseURL}/reset-password\\?token=[0-9a-f]{40}$`))
    expect(message!.text).toContain('Hi Sofia,')
    expect(message!.text).toContain(message!.links[0])
    expect(message!.text).toContain('This link expires in 1 hour.')
  })

  test('follows the emailed link, sets a new password and signs in with it', async ({ page, request, baseURL }) => {
    await page.goto(await requestResetLink(request, baseURL!, sofia.email))

    await expect(page).toHaveTitle('Choose a new password · Fernhill Outfitters')
    await page.getByTestId('reset-password').fill(sofia.newPassword)
    await page.getByTestId('reset-confirm').fill(sofia.newPassword)

    const reset = page.waitForResponse(isPost('/api/auth/reset'))

    await page.getByTestId('reset-submit').click()

    const response = await reset
    const body = response.request().postDataJSON()

    expect(response.status()).toBe(200)
    expect(body.password).toBe(sofia.newPassword)
    expect(body.token).toMatch(/^[0-9a-f]{40}$/)
    await expect(page.getByTestId('reset-success')).toContainText('Your password has been changed.')

    // The old password stops working at once.
    expect((await request.post(`${baseURL}/api/auth/login`, { data: { email: sofia.email, password: sofia.password } })).status()).toBe(401)

    await page.getByTestId('reset-login').click()
    await expect(page).toHaveURL(`${baseURL}/login`)
    await page.getByTestId('login-email').fill(sofia.email)
    await page.getByTestId('login-password').fill(sofia.newPassword)

    const login = page.waitForResponse(isPost('/api/auth/login'))

    await page.getByTestId('login-submit').click()

    expect((await login).status()).toBe(200)
    await expect(page).toHaveURL(`${baseURL}/account`)
    await expect(page.getByTestId('toast-message')).toHaveText('Welcome back, Sofia!')
    await expect(page.getByTestId('account-email')).toHaveText(sofia.email)
  })

  test('rejects a reset link that has already been used', async ({ page, request, baseURL }) => {
    const link = await requestResetLink(request, baseURL!, sofia.email)
    const token = new URL(link).searchParams.get('token')
    const used = await request.post(`${baseURL}/api/auth/reset`, { data: { token, password: sofia.newPassword } })

    expect(used.status()).toBe(200)
    expect(await used.json()).toEqual({ ok: true })
    await page.goto(link)

    await expect(page.getByTestId('reset-form')).toBeVisible()
    await expect(page.getByTestId('reset-error')).toHaveCount(0)
    await page.getByTestId('reset-password').fill(sofia.laterPassword)
    await page.getByTestId('reset-confirm').fill(sofia.laterPassword)

    const reset = page.waitForResponse(isPost('/api/auth/reset'))

    await page.getByTestId('reset-submit').click()

    expect((await reset).status()).toBe(400)
    await expect(page.getByTestId('reset-error')).toContainText('This reset link is invalid or has already been used.')
    await expect(page.getByTestId('reset-success')).toHaveCount(0)

    await page.getByTestId('reset-request-new').click()
    await expect(page).toHaveURL(`${baseURL}/forgot-password`)
    await expect(page.getByTestId('forgot-form')).toBeVisible()
  })

  test('requires matching passwords before sending the reset', async ({ page, request, baseURL }) => {
    const resets = recordResets(page)

    await page.goto(await requestResetLink(request, baseURL!, sofia.email))

    await page.getByTestId('reset-submit').click()
    await expect(page.getByTestId('reset-error-password')).toHaveText('Use at least 8 characters')
    await expect(page.getByTestId('reset-error-confirm')).toHaveText('Re-enter your new password')

    await page.getByTestId('reset-password').fill(sofia.newPassword)
    await page.getByTestId('reset-confirm').fill(sofia.mismatchedConfirm)
    await page.getByTestId('reset-submit').click()
    await expect(page.getByTestId('reset-error-password')).toHaveCount(0)
    await expect(page.getByTestId('reset-error-confirm')).toHaveText('Passwords don\'t match')
    await expect(page.getByTestId('reset-confirm')).toHaveAttribute('aria-invalid', 'true')
    expect(resets).toHaveLength(0)

    await page.getByTestId('reset-confirm').fill(sofia.newPassword)

    const reset = page.waitForResponse(isPost('/api/auth/reset'))

    await page.getByTestId('reset-submit').click()
    expect((await reset).status()).toBe(200)
    await expect(page.getByTestId('reset-success')).toBeVisible()
    await expect(page.getByTestId('reset-error-confirm')).toHaveCount(0)
  })
})
