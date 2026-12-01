// bench-tags: dom
import { expect, test } from '@playwright/experimental-ct-react'
import { Feature09 } from '../../src/features/Feature09'

const item = (id: string) => `[data-test=notifications-item][data-id=${id}]`
const tab = (id: string) => `[data-test=notifications-tab][data-id=${id}]`

test.describe('Feature09 · Notification center', () => {
  test('shows the unread count', async ({ mount }) => {
    const component = await mount(<Feature09 />)

    await expect(component.getByTestId('notifications-unread-badge')).toHaveText('3')
    await expect(component.getByTestId('notifications-item')).toHaveCount(7)
    await expect(component.locator(tab('unread'))).toHaveText('Unread (3)')
    await expect(component.locator(`${item('n1')} [data-test=notifications-time]`)).toHaveText('2 hours ago')
  })

  test('filters to unread notifications', async ({ mount }) => {
    const component = await mount(<Feature09 />)

    await component.locator(tab('unread')).click()
    await expect(component.locator(tab('unread'))).toHaveAttribute('aria-selected', 'true')
    await expect(component.getByTestId('notifications-item')).toHaveCount(3)
    await expect(component.locator(tab('all'))).toHaveAttribute('aria-selected', 'false')
  })

  test('marks a single notification as read', async ({ mount }) => {
    const component = await mount(<Feature09 />)

    await component.locator(`${item('n1')} [data-test=notifications-mark-read]`).click()
    await expect(component.getByTestId('notifications-unread-badge')).toHaveText('2')
    await expect(component.locator(`${item('n1')} [data-test=notifications-mark-read]`)).toHaveCount(0)
  })

  test('marks everything as read', async ({ mount }) => {
    const component = await mount(<Feature09 />)

    await component.getByTestId('notifications-mark-all').click()
    await expect(component.getByTestId('notifications-unread-badge')).toHaveCount(0)
    await expect(component.getByTestId('notifications-mark-all')).toBeDisabled()
    await component.locator(tab('unread')).click()
    await expect(component.getByTestId('notifications-empty')).toHaveText('You’re all caught up')
  })

  test('dismisses a notification', async ({ mount }) => {
    const component = await mount(<Feature09 />)

    await component.locator(`${item('n5')} [data-test=notifications-dismiss]`).click()
    await expect(component.getByTestId('notifications-item')).toHaveCount(6)
    await expect(component.locator(item('n5'))).toHaveCount(0)
    await expect(component.locator(tab('all'))).toHaveText('All (6)')
  })
})
