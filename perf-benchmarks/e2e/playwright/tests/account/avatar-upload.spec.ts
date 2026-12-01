// bench-tags: files, intercept, request, navigation
import fs from 'fs'
import path from 'path'
import type { Page } from '@playwright/test'
import { expect, test } from '../../fixtures'

const FIXTURES = path.join(__dirname, '../../../cypress/fixtures')
const AVATAR = path.join(FIXTURES, 'avatar.png')
const NOT_AN_IMAGE = path.join(FIXTURES, 'trail-notes.txt')
const AVATAR_LIMIT_BYTES = 2 * 1024 * 1024
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const TOO_LARGE = 'Images must be 2 MB or smaller'
const NOT_SUPPORTED = 'Choose a PNG, JPEG, GIF or WebP image'

// Files go in as in-memory payloads, which is also how Cypress's selectFile
// hands a fixture to the page. With a file path, Chrome uploads the file from
// disk and the upload's response body can't be read back
// (Network.getResponseBody: "Request content was evicted from inspector cache").
const avatarFile = () => ({ name: 'avatar.png', mimeType: 'image/png', buffer: fs.readFileSync(AVATAR) })
const notesFile = () => ({ name: 'trail-notes.txt', mimeType: 'text/plain', buffer: fs.readFileSync(NOT_AN_IMAGE) })

const uploadResponse = (page: Page) => page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/me/avatar')

test.describe('Account avatar upload', () => {
  test.beforeEach(async ({ page, resetDb, loginAs }) => {
    await resetDb()
    await loginAs()
    await page.goto('/account')
    await expect(page.getByTestId('avatar-placeholder')).toHaveText('AT')
  })

  test('previews a photo chosen with the file input', async ({ page }) => {
    const png = fs.readFileSync(AVATAR)
    const uploaded = uploadResponse(page)

    await page.getByTestId('avatar-input').setInputFiles(avatarFile())

    const response = await uploaded
    const body = await response.json()

    expect(response.request().headers()['content-type']).toBe('image/png')
    expect(response.status()).toBe(200)
    expect(body).toMatchObject({ size: png.length, type: 'image/png' })
    expect(body.avatarUrl).toMatch(/^\/api\/avatars\/1\?v=/)

    await expect(page.getByTestId('toast-message')).toHaveText('Profile photo updated')
    await expect(page.getByTestId('avatar-placeholder')).toHaveCount(0)
    await expect(page.getByTestId('avatar-uploading')).toHaveCount(0)

    const preview = page.getByTestId('avatar-preview')

    await expect(preview).toBeVisible()
    await expect(preview).toHaveJSProperty('naturalWidth', 96)
    await expect(preview).toHaveAttribute('src', /^\/api\/avatars\/1\?v=/)
  })

  test('uploads a photo dropped on the drop zone', async ({ page }) => {
    const dropzone = page.getByTestId('avatar-dropzone')

    await expect(dropzone).toHaveAttribute('data-dragover', 'false')

    const dataTransfer = await page.evaluateHandle(({ bytes, name }) => {
      const dt = new DataTransfer()

      dt.items.add(new File([new Uint8Array(bytes)], name, { type: 'image/png' }))

      return dt
    }, { bytes: [...fs.readFileSync(AVATAR)], name: 'avatar.png' })
    const uploaded = uploadResponse(page)

    // The same event sequence as dragging a file in from the operating system.
    await dropzone.dispatchEvent('dragenter', { dataTransfer })
    await dropzone.dispatchEvent('dragover', { dataTransfer })
    await dropzone.dispatchEvent('drop', { dataTransfer })

    const response = await uploaded

    expect(response.request().headers()['content-type']).toBe('image/png')
    expect(response.status()).toBe(200)
    await expect(page.getByTestId('toast-message')).toHaveText('Profile photo updated')
    await expect(page.getByTestId('avatar-preview')).toBeVisible()
    await expect(page.getByTestId('avatar-preview')).toHaveJSProperty('naturalWidth', 96)
    await expect(dropzone).toHaveAttribute('data-dragover', 'false')
  })

  test('rejects a photo over 2 MB with a 413', async ({ page, baseURL }) => {
    // A real PNG signature followed by padding, so only the size is wrong.
    const oversized = Buffer.alloc(AVATAR_LIMIT_BYTES + 512 * 1024)

    Buffer.from(PNG_SIGNATURE).copy(oversized)

    const uploaded = uploadResponse(page)

    await page.getByTestId('avatar-input').setInputFiles({ name: 'mount-hood-panorama.png', mimeType: 'image/png', buffer: oversized })

    const response = await uploaded

    expect(response.request().headers()['content-type']).toBe('image/png')
    expect(response.status()).toBe(413)
    expect(await response.json()).toEqual({ error: TOO_LARGE })
    await expect(page.getByTestId('avatar-error')).toHaveText(TOO_LARGE)
    await expect(page.getByTestId('avatar-placeholder')).toHaveText('AT')
    await expect(page.getByTestId('avatar-preview')).toHaveCount(0)

    const me = await page.request.get(`${baseURL}/api/me`)

    expect((await me.json()).user.avatarUrl).toBeNull()
  })

  test('rejects files that are not images with a 415', async ({ page }) => {
    const input = page.getByTestId('avatar-input')
    let uploaded = uploadResponse(page)

    await input.setInputFiles(notesFile())

    let response = await uploaded

    expect(response.request().headers()['content-type']).toBe('text/plain')
    expect(response.status()).toBe(415)
    await expect(page.getByTestId('avatar-error')).toHaveText(NOT_SUPPORTED)

    // Renaming a text file to .png doesn't get it past the signature check.
    uploaded = uploadResponse(page)
    await input.setInputFiles({ name: 'trail-notes.png', mimeType: 'image/png', buffer: fs.readFileSync(NOT_AN_IMAGE) })
    response = await uploaded

    expect(response.request().headers()['content-type']).toBe('image/png')
    expect(response.status()).toBe(415)
    expect(await response.json()).toEqual({ error: NOT_SUPPORTED })
    await expect(page.getByTestId('avatar-error')).toHaveText(NOT_SUPPORTED)
    await expect(page.getByTestId('avatar-placeholder')).toBeVisible()

    uploaded = uploadResponse(page)
    await input.setInputFiles(avatarFile())
    expect((await uploaded).status()).toBe(200)
    await expect(page.getByTestId('avatar-error')).toHaveCount(0)
    await expect(page.getByTestId('avatar-preview')).toBeVisible()
  })

  test('shows the uploaded photo in the header on every page', async ({ page, baseURL }) => {
    const headerAvatar = page.getByTestId('user-menu-avatar')

    await expect(headerAvatar).toHaveText('AT')
    expect(await headerAvatar.evaluate((el) => el.tagName)).toBe('SPAN')

    const uploaded = uploadResponse(page)

    await page.getByTestId('avatar-input').setInputFiles(avatarFile())

    const { avatarUrl, size } = await (await uploaded).json()

    await expect(headerAvatar).toHaveAttribute('src', avatarUrl)
    expect(await headerAvatar.evaluate((el) => el.tagName)).toBe('IMG')
    await expect(page.getByTestId('avatar-preview')).toHaveAttribute('src', avatarUrl)

    await page.goto('/')
    await expect(page.getByTestId('home-hero')).toBeVisible()
    await expect(headerAvatar).toHaveAttribute('src', avatarUrl)
    expect(await headerAvatar.evaluate((el) => el.tagName)).toBe('IMG')
    await expect(headerAvatar).toHaveJSProperty('naturalWidth', 96)

    const image = await page.request.get(`${baseURL}${avatarUrl}`)

    expect(image.headers()['content-type']).toBe('image/png')
    expect((await image.body()).length).toBe(size)
  })
})
