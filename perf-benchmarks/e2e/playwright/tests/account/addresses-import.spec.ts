// bench-tags: files, intercept, request, dom
import fs from 'fs'
import path from 'path'
import type { Page, Request } from '@playwright/test'
import { expect, test } from '../../fixtures'
import { readCsvFile } from '../../../shared/node-helpers'

const FIXTURES = path.join(__dirname, '../../../cypress/fixtures')
const IMPORT_CSV = path.join(FIXTURES, 'account-addresses.csv')
const ERRORS_CSV = path.join(FIXTURES, 'account-addresses-errors.csv')
const SEED_LABELS = ['Home', 'Work']
const EXPECTED_ERRORS = [
  { line: 3, message: 'Unknown state "ZZ"' },
  { line: 5, message: 'Missing name' },
  { line: 7, message: 'Unsupported country "FR"' },
  { line: 8, message: 'Invalid ZIP code "9740"' },
]

type CsvRow = Record<string, string>

interface ImportResult {
  imported: number
  errors: Array<{ line: number, message: string }>
}

// The card's text: name, street (with line 2), then "City, ST ZIP · Country".
const addressText = (row: CsvRow) => `${row.name}${row.line1}${row.line2 ? `, ${row.line2}` : ''}${row.city}, ${row.state} ${row.zip} · ${row.country}`
const card = (page: Page, id: number) => page.locator(`[data-test="address-card"][data-id="${id}"]`)
const importResponse = (page: Page) => page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/me/addresses/import')

test.describe('Account address import', () => {
  test.beforeEach(async ({ page, resetDb, loginAs }) => {
    await resetDb()
    await loginAs()
    await page.goto('/account/addresses')
    await expect(page.getByTestId('address-card')).toHaveCount(SEED_LABELS.length)
  })

  test('imports a CSV file of addresses', async ({ page }) => {
    await expect(page).toHaveTitle('Addresses · Fernhill Outfitters')

    const imported = importResponse(page)

    await page.getByTestId('addresses-import-input').setInputFiles(IMPORT_CSV)

    const response = await imported
    const body = await response.json()

    expect(response.request().headers()['content-type']).toBe('text/csv')
    expect(response.request().postData()).toBe(fs.readFileSync(IMPORT_CSV, 'utf8'))
    expect(response.status()).toBe(200)
    expect(body.imported).toBe(4)
    expect(body.errors).toEqual([])

    const result = page.getByTestId('addresses-import-result')

    await expect(result).toHaveAttribute('data-imported', '4')
    await expect(result).toHaveAttribute('data-errors', '0')
    await expect(page.getByTestId('addresses-import-summary')).toHaveText('Imported 4 addresses')
    await expect(page.getByTestId('addresses-import-errors')).toHaveCount(0)
    await expect(page.getByTestId('addresses-import-loading')).toHaveCount(0)
  })

  test('shows the imported rows in the address list', async ({ page }) => {
    const rows = readCsvFile(IMPORT_CSV)

    await page.getByTestId('addresses-import-input').setInputFiles(IMPORT_CSV)
    await expect(page.getByTestId('addresses-import-summary')).toHaveText(`Imported ${rows.length} addresses`)

    const cards = page.getByTestId('address-card')

    await expect(cards).toHaveCount(SEED_LABELS.length + rows.length)

    for (const [index, label] of SEED_LABELS.entries()) {
      await expect(cards.nth(index).getByTestId('address-label')).toHaveText(label)
    }

    for (const [index, row] of rows.entries()) {
      const imported = cards.nth(SEED_LABELS.length + index)

      await expect(imported).toHaveAttribute('data-default', 'false')
      await expect(imported.getByTestId('address-label')).toHaveText(row.label)
      await expect(imported.getByTestId('address-text')).toHaveText(addressText(row))
      await expect(imported.getByTestId('address-set-default')).toBeVisible()
    }

    const defaults = page.locator('[data-test="address-card"][data-default="true"]')

    await expect(defaults).toHaveCount(1)
    await expect(defaults.getByTestId('address-label')).toHaveText('Home')
  })

  test('reports invalid rows with their line numbers', async ({ page }) => {
    const imported = importResponse(page)

    await page.getByTestId('addresses-import-input').setInputFiles(ERRORS_CSV)

    const body: ImportResult = await (await imported).json()

    expect(body.imported).toBe(2)
    expect(body.errors).toEqual(EXPECTED_ERRORS)

    const result = page.getByTestId('addresses-import-result')

    await expect(result).toHaveAttribute('data-imported', '2')
    await expect(result).toHaveAttribute('data-errors', String(EXPECTED_ERRORS.length))
    await expect(page.getByTestId('addresses-import-summary')).toHaveText('Imported 2 addresses, 4 rows skipped')

    const items = page.getByTestId('addresses-import-errors').getByTestId('addresses-import-error')

    await expect(items).toHaveCount(EXPECTED_ERRORS.length)

    for (const [index, { line, message }] of EXPECTED_ERRORS.entries()) {
      await expect(items.nth(index)).toHaveAttribute('data-id', String(line))
      await expect(items.nth(index)).toHaveText(`Line ${line}: ${message}`)
    }

    await expect(page.getByTestId('address-card')).toHaveCount(SEED_LABELS.length + 2)
  })

  test('imports exactly the valid rows of the file it read', async ({ page, baseURL }) => {
    const lines = fs.readFileSync(ERRORS_CSV, 'utf8').split('\r\n')
    const imported = importResponse(page)

    await page.getByTestId('addresses-import-input').setInputFiles(ERRORS_CSV)

    const { imported: count, errors }: ImportResult = await (await imported).json()
    const failed = new Set(errors.map((error) => error.line))
    // Line 1 is the header; blank lines are skipped but still counted.
    const valid = lines
      .map((content, index) => ({ line: index + 1, content }))
      .filter(({ line, content }) => line > 1 && content.trim() !== '' && !failed.has(line))
    const validLabels = valid.map(({ content }) => content.split(',')[0])

    expect(count, 'imported rows').toBe(valid.length)

    for (const { line } of errors) expect(lines[line - 1].trim(), `line ${line}`).not.toBe('')

    await expect(page.getByTestId('addresses-import-result')).toHaveAttribute('data-imported', String(valid.length))
    await expect(page.getByTestId('address-label')).toHaveCount(SEED_LABELS.length + valid.length)
    await expect(page.getByTestId('address-label')).toHaveText([...SEED_LABELS, ...validLabels])

    const saved = await page.request.get(`${baseURL}/api/me/addresses`)

    expect((await saved.json()).items).toHaveLength(SEED_LABELS.length + valid.length)
  })

  test('deletes an address after confirming', async ({ page }) => {
    const deletes: Request[] = []

    page.on('request', (req) => {
      if (req.method() === 'DELETE' && new URL(req.url()).pathname.startsWith('/api/me/addresses/')) deletes.push(req)
    })

    const home = card(page, 1)

    await expect(home).toHaveAttribute('data-default', 'true')
    await expect(home.getByTestId('address-label')).toHaveText('Home')
    await home.getByTestId('address-delete').click()
    await home.getByTestId('address-delete-cancel').click()
    await expect(home.getByTestId('address-delete-confirm')).toHaveCount(0)
    await home.getByTestId('address-delete').click()

    const deleted = page.waitForResponse((res) => res.request().method() === 'DELETE' && new URL(res.url()).pathname.startsWith('/api/me/addresses/'))

    await home.getByTestId('address-delete-confirm').click()

    const response = await deleted

    expect(new URL(response.url()).pathname).toBe('/api/me/addresses/1')
    expect(response.status()).toBe(204)
    await expect(page.getByTestId('toast-message')).toHaveText('Deleted “Home”')
    await expect(page.getByTestId('address-card')).toHaveCount(1)

    // Deleting the default makes the next address the default.
    const work = card(page, 2)

    await expect(work).toHaveAttribute('data-default', 'true')
    await expect(work.getByTestId('address-default-badge')).toHaveText('Default')
    await expect(work.getByTestId('address-set-default')).toHaveCount(0)
    expect(deletes).toHaveLength(1)
  })

  test('sets another address as the default', async ({ page }) => {
    const work = card(page, 2)

    await expect(work.getByTestId('address-label')).toHaveText('Work')
    await expect(work.getByTestId('address-default-badge')).toHaveCount(0)

    const updated = page.waitForResponse((res) => res.request().method() === 'POST' && /^\/api\/me\/addresses\/[^/]+\/default$/.test(new URL(res.url()).pathname))

    await work.getByTestId('address-set-default').click()

    const response = await updated
    const { items } = await response.json()

    expect(new URL(response.url()).pathname).toBe('/api/me/addresses/2/default')
    expect(response.status()).toBe(200)
    expect(items.filter((a: { isDefault: boolean }) => a.isDefault).map((a: { id: number }) => a.id)).toEqual([2])
    await expect(page.getByTestId('toast-message')).toHaveText('“Work” is now your default address')
    await expect(work).toHaveAttribute('data-default', 'true')
    await expect(work.getByTestId('address-default-badge')).toBeVisible()
    await expect(card(page, 1)).toHaveAttribute('data-default', 'false')
    await expect(card(page, 1).getByTestId('address-set-default')).toBeVisible()

    await page.reload()
    await expect(work).toHaveAttribute('data-default', 'true')
    await expect(page.locator('[data-test="address-card"][data-default="true"]')).toHaveCount(1)
  })
})
