// bench-tags: typing, intercept, request, navigation
import type { Page, Request } from '@playwright/test'
import { expect, test } from '../../fixtures'
import profile from '../../../cypress/fixtures/account-profile.json'

const { seed } = profile
const MAX_BIO = 280

const isSaveProfile = (req: Request) => req.method() === 'PUT' && new URL(req.url()).pathname === '/api/me'
const saveProfileResponse = (page: Page) => page.waitForResponse((res) => isSaveProfile(res.request()))

test.describe('Account profile', () => {
  test.beforeEach(async ({ page, resetDb, loginAs }) => {
    await resetDb()
    await loginAs()
    await page.goto('/account')
    await expect(page.getByTestId('profile-name')).toHaveValue(seed.name)
  })

  test('updates the name and phone and shows the new first name in the header', async ({ page }) => {
    await expect(page).toHaveTitle('Profile · Fernhill Outfitters')
    await expect(page.getByTestId('user-menu-name')).toHaveText('Ava')

    await page.getByTestId('profile-name').fill(profile.update.name)
    await page.getByTestId('profile-phone').fill(profile.update.phone)

    const saved = saveProfileResponse(page)

    await page.getByTestId('profile-save').click()

    const response = await saved

    expect(response.request().postDataJSON()).toEqual({ name: profile.update.name, phone: profile.update.phone, bio: seed.bio, newsletter: true })
    expect(response.status()).toBe(200)
    expect((await response.json()).user).toMatchObject({ name: profile.update.name, phone: profile.update.phone })
    await expect(page.getByTestId('toast-message')).toHaveText('Profile saved')
    await expect(page.getByTestId('user-menu-name')).toHaveText('Avery')
    await expect(page.getByTestId('profile-name')).toHaveValue(profile.update.name)
  })

  test('counts characters as a long bio is typed and saves it', async ({ page }) => {
    const bio = page.getByTestId('profile-bio')
    const count = page.getByTestId('profile-bio-count')

    await expect(count).toHaveText(`${seed.bio.length}/${MAX_BIO}`)

    await bio.clear()
    await expect(count).toHaveText(`0/${MAX_BIO}`)
    await bio.fill(profile.longBio)
    await expect(bio).toHaveValue(profile.longBio)
    await expect(count).toHaveText(`${profile.longBio.length}/${MAX_BIO}`)
    await expect(count).not.toHaveClass(/\bover\b/)

    const saved = saveProfileResponse(page)

    await page.getByTestId('profile-save').click()
    expect((await saved).request().postDataJSON().bio).toBe(profile.longBio)
    await expect(page.getByTestId('toast-message')).toHaveText('Profile saved')

    await page.reload()
    await expect(bio).toHaveValue(profile.longBio)
    await expect(count).toHaveText(`${profile.longBio.length}/${MAX_BIO}`)
  })

  test('keeps the newsletter choice after a reload', async ({ page }) => {
    const newsletter = page.getByTestId('profile-newsletter')

    await expect(newsletter).toBeChecked()
    await newsletter.uncheck()

    let saved = saveProfileResponse(page)

    await page.getByTestId('profile-save').click()
    expect((await saved).request().postDataJSON().newsletter).toBe(false)
    await expect(page.getByTestId('toast-message')).toHaveText('Profile saved')

    await page.reload()
    await expect(newsletter).not.toBeChecked()
    await newsletter.check()
    saved = saveProfileResponse(page)
    await page.getByTestId('profile-save').click()
    expect((await saved).request().postDataJSON().newsletter).toBe(true)

    await page.reload()
    await expect(newsletter).toBeChecked()
  })

  test('shows validation errors and sends nothing until they are fixed', async ({ page, baseURL }) => {
    const saves: Request[] = []

    page.on('request', (req) => {
      if (isSaveProfile(req)) saves.push(req)
    })

    // Ava's saved bio is already close to the limit.
    const setup = await page.request.put(`${baseURL}/api/me`, { data: { ...seed, bio: profile.nearLimitBio } })

    expect(setup.status()).toBe(200)
    await page.reload()

    const count = page.getByTestId('profile-bio-count')

    await expect(count).toHaveText(`${profile.nearLimitBio.length}/${MAX_BIO}`)

    await page.getByTestId('profile-name').clear()
    await page.getByTestId('profile-phone').fill(profile.shortPhone)
    await page.getByTestId('profile-bio').fill(profile.nearLimitBio + profile.bioAddition)
    await expect(count).toHaveText(`${profile.nearLimitBio.length + profile.bioAddition.length}/${MAX_BIO}`)
    await expect(count).toHaveClass(/\bover\b/)
    await page.getByTestId('profile-save').click()

    await expect(page.getByTestId('profile-error-name')).toHaveText('Enter your full name')
    await expect(page.getByTestId('profile-error-phone')).toHaveText('Enter a phone number with at least 10 digits')
    await expect(page.getByTestId('profile-error-bio')).toHaveText('Keep your bio to 280 characters or fewer')
    await expect(page.getByTestId('profile-name')).toHaveAttribute('aria-invalid', 'true')
    expect(saves).toHaveLength(0)

    await page.getByTestId('profile-name').fill(seed.name)
    await page.getByTestId('profile-phone').fill(seed.phone)
    await page.getByTestId('profile-bio').fill(profile.shortBio)

    const saved = saveProfileResponse(page)

    await page.getByTestId('profile-save').click()

    const response = await saved

    expect(response.request().postDataJSON()).toEqual({ name: seed.name, phone: seed.phone, bio: profile.shortBio, newsletter: true })
    expect(response.status()).toBe(200)
    await expect(page.getByTestId('toast-message')).toHaveText('Profile saved')
    await expect(page.getByTestId('profile-error-name')).toHaveCount(0)
    await expect(page.getByTestId('profile-error-phone')).toHaveCount(0)
    await expect(page.getByTestId('profile-error-bio')).toHaveCount(0)
  })

  test('discards unsaved edits and clears errors on cancel', async ({ page }) => {
    const saves: Request[] = []

    page.on('request', (req) => {
      if (isSaveProfile(req)) saves.push(req)
    })

    const cancel = page.getByTestId('profile-cancel')

    await expect(cancel).toBeDisabled()

    await page.getByTestId('profile-name').clear()
    await page.getByTestId('profile-save').click()
    await expect(page.getByTestId('profile-error-name')).toBeVisible()

    await page.getByTestId('profile-name').fill(profile.update.name)
    await page.getByTestId('profile-phone').fill(profile.update.phone)
    await page.getByTestId('profile-bio').fill(profile.shortBio)
    await page.getByTestId('profile-newsletter').uncheck()
    await expect(cancel).toBeEnabled()
    await cancel.click()

    await expect(page.getByTestId('profile-name')).toHaveValue(seed.name)
    await expect(page.getByTestId('profile-phone')).toHaveValue(seed.phone)
    await expect(page.getByTestId('profile-bio')).toHaveValue(seed.bio)
    await expect(page.getByTestId('profile-bio-count')).toHaveText(`${seed.bio.length}/${MAX_BIO}`)
    await expect(page.getByTestId('profile-newsletter')).toBeChecked()
    await expect(page.getByTestId('profile-error-name')).toHaveCount(0)
    await expect(cancel).toBeDisabled()
    expect(saves).toHaveLength(0)
    await expect(page.getByTestId('user-menu-name')).toHaveText('Ava')
  })

  test('stores the saved profile on the server, as the API confirms', async ({ page, baseURL }) => {
    // page.request shares the browser context's cookies, as cy.request does.
    expect((await (await page.request.get(`${baseURL}/api/test/state`)).json()).newsletter).toBe(12)

    await page.getByTestId('profile-phone').fill(profile.update.phone)
    await page.getByTestId('profile-bio').fill(profile.shortBio)
    await page.getByTestId('profile-newsletter').uncheck()

    const saved = saveProfileResponse(page)

    await page.getByTestId('profile-save').click()
    expect((await saved).status()).toBe(200)

    const me = await page.request.get(`${baseURL}/api/me`)

    expect((await me.json()).user).toMatchObject({
      name: seed.name,
      phone: profile.update.phone,
      bio: profile.shortBio,
      newsletter: false,
    })

    const authMe = await page.request.get(`${baseURL}/api/auth/me`)

    expect((await authMe.json()).user.bio).toBe(profile.shortBio)
    // Unsubscribing removes Ava from the newsletter list.
    expect((await (await page.request.get(`${baseURL}/api/test/state`)).json()).newsletter).toBe(11)
  })
})
