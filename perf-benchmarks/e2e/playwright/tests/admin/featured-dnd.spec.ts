// bench-tags: dom, intercept, typing, navigation
import type { Page, Request } from '@playwright/test'
import { expect, test } from '../../fixtures'
import { FEATURED_IDS, dataIds, pathnameOf, resetAfterSpec } from './admin-helpers'

const isSave = (request: Request) => request.method() === 'PUT' && pathnameOf(request.url()) === '/api/admin/featured'

const item = (page: Page, id: number) => page.locator(`[data-test="admin-featured-item"][data-id="${id}"]`)

const expectOrder = (page: Page, ids: number[]) => expect.poll(() => dataIds(page.getByTestId('admin-featured-item'))).toEqual(ids)

// Drags one item onto another with a real mouse drag, which Chromium turns
// into the HTML5 drag-and-drop events. The drags in this spec stay within the
// first five items, which fit in the 660 px viewport: Chromium drops a pending
// drag when the page scrolls to reach the target, so dragTo can't cross the fold.
const dragOnto = (page: Page, fromId: number, toId: number) => item(page, fromId).dragTo(item(page, toId))

test.describe('Admin featured products', () => {
  test.beforeEach(async ({ page, resetDb, loginAs }) => {
    await resetDb()
    await loginAs('admin')
    await page.goto('/admin/featured')
    await expect(page.getByTestId('admin-featured-item')).toHaveCount(8)
  })

  test.afterAll(async ({}, testInfo) => {
    // The home page specs expect the seeded featured order.
    await resetAfterSpec(testInfo)
  })

  test('reorders the list with HTML5 drag and drop', async ({ page }) => {
    await expect(page).toHaveTitle('Featured products · Back office · Fernhill Outfitters')
    await expectOrder(page, FEATURED_IDS)
    for (const draggable of await page.getByTestId('admin-featured-item').all()) await expect(draggable).toHaveAttribute('draggable', 'true')
    await expect(page.getByTestId('admin-featured-status')).toHaveCount(0)
    await expect(page.getByTestId('admin-featured-save')).toBeDisabled()
    await expect(page.getByTestId('admin-featured-reset')).toBeDisabled()

    // Dropping the first item on the third moves it there; the others shift up.
    await dragOnto(page, 1, 27)
    await expectOrder(page, [14, 27, 1, 101, 233, 342, 518, 777])
    await expect(item(page, 1)).toHaveAttribute('data-dragging', 'false')
    await expect(item(page, 1).getByTestId('admin-featured-position')).toHaveText('3')
    await expect(page.getByTestId('admin-featured-position')).toHaveText(['1', '2', '3', '4', '5', '6', '7', '8'])
    await expect(page.getByTestId('admin-featured-announce')).toHaveText('Summit Ridge Shell Jacket moved to position 3 of 8')
    await expect(page.getByTestId('admin-featured-status')).toHaveText('Unsaved changes')
    await expect(page.getByTestId('admin-featured-save')).toBeEnabled()

    // Dragging upwards works the same way.
    await dragOnto(page, 233, 14)
    await expectOrder(page, [233, 14, 27, 1, 101, 342, 518, 777])
    await expect(page.getByTestId('admin-featured-name').first()).toHaveText('Alpine Crest Down Sleeping Bag')

    await page.getByTestId('admin-featured-reset').click()
    await expectOrder(page, FEATURED_IDS)
    await expect(page.getByTestId('admin-featured-status')).toHaveCount(0)
  })

  test('saves the new order with a PUT', async ({ page, baseURL }) => {
    const reordered = [233, 1, 14, 27, 101, 342, 518, 777]
    const save = page.getByTestId('admin-featured-save')

    await dragOnto(page, 233, 1)
    await expectOrder(page, reordered)

    await expect(save).toBeEnabled()
    await expect(save).toHaveText('Save order')

    const [request] = await Promise.all([page.waitForRequest(isSave), save.click()])
    const response = (await request.response())!
    const body = await response.json()

    expect(request.postDataJSON()).toEqual({ ids: reordered })
    expect(response.status()).toBe(200)
    expect(body.ids).toEqual(reordered)
    expect(body.items[0]).toMatchObject({ id: 233, name: 'Alpine Crest Down Sleeping Bag' })
    await expect(page.locator('[data-test="toast"][data-variant="success"]').getByTestId('toast-message')).toHaveText('Featured order saved')
    await expect(page.getByTestId('admin-featured-status')).toHaveCount(0)
    await expect(save).toBeDisabled()

    const { items }: { items: Array<{ id: number }> } = await (await page.request.get(`${baseURL}/api/featured`)).json()

    expect(items.map((product) => product.id)).toEqual(reordered)
  })

  test('shows the saved order after a reload', async ({ page }) => {
    const reordered = [101, 1, 14, 27, 233, 342, 518, 777]

    await dragOnto(page, 101, 1)

    const [request] = await Promise.all([page.waitForRequest(isSave), page.getByTestId('admin-featured-save').click()])

    expect((await request.response())!.status()).toBe(200)

    await page.reload()
    await expect(page.getByTestId('admin-featured-item')).toHaveCount(8)
    await expectOrder(page, reordered)
    await expect(page.getByTestId('admin-featured-name').first()).toHaveText('Cedar Notch Helmet')
    await expect(page.getByTestId('admin-featured-status')).toHaveCount(0)

    // The storefront uses the saved order too.
    await page.goto('/')
    await expect.poll(() => dataIds(page.getByTestId('home-featured-grid').getByTestId('product-card'))).toEqual(reordered)
  })

  test('reorders with Alt+ArrowUp and Alt+ArrowDown', async ({ page }) => {
    const daypack = item(page, 27)

    await daypack.focus()
    await page.keyboard.press('Alt+ArrowUp')
    await expectOrder(page, [1, 27, 14, 101, 233, 342, 518, 777])
    await expect(daypack).toBeFocused()
    await expect(page.getByTestId('admin-featured-announce')).toHaveText('Driftwood Divide Daypack moved to position 2 of 8')

    await page.keyboard.press('Alt+ArrowUp')
    await expectOrder(page, [27, 1, 14, 101, 233, 342, 518, 777])
    await expect(daypack).toBeFocused()

    // The first item can't move further up.
    await page.keyboard.press('Alt+ArrowUp')
    await expectOrder(page, [27, 1, 14, 101, 233, 342, 518, 777])

    await page.keyboard.press('Alt+ArrowDown')
    await expectOrder(page, [1, 27, 14, 101, 233, 342, 518, 777])
    await expect(daypack).toBeFocused()
    await expect(page.getByTestId('admin-featured-announce')).toHaveText('Driftwood Divide Daypack moved to position 2 of 8')

    // Without Alt, the arrow keys leave the order alone.
    await page.keyboard.press('ArrowDown')
    await expectOrder(page, [1, 27, 14, 101, 233, 342, 518, 777])
    await expect(page.getByTestId('admin-featured-status')).toHaveText('Unsaved changes')
  })
})
