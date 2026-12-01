// bench-tags: typing, dom
import { expect, test } from '@playwright/experimental-ct-react'
import { Feature01 } from '../../src/features/Feature01'

test.describe('Feature01 · Customer directory', () => {
  test('renders every customer with a count', async ({ mount }) => {
    const component = await mount(<Feature01 />)

    await expect(component.getByTestId('customers-row')).toHaveCount(8)
    await expect(component.getByTestId('customers-count')).toHaveText('8 customers')
  })

  test('filters by name as the user types', async ({ mount }) => {
    const component = await mount(<Feature01 />)

    await component.getByTestId('customers-search').fill('okafor')
    await expect(component.getByTestId('customers-row')).toHaveCount(1)
    await expect(component.getByTestId('customers-row')).toContainText('Liam Okafor')
    await expect(component.getByTestId('customers-count')).toHaveText('1 customer')
  })

  test('filters by plan', async ({ mount }) => {
    const component = await mount(<Feature01 />)

    await component.getByTestId('customers-plan').selectOption('Enterprise')
    await expect(component.getByTestId('customers-row')).toHaveCount(3)
    await expect(component.getByTestId('customers-row-plan')).toHaveText(['Enterprise', 'Enterprise', 'Enterprise'])
  })

  test('shows an empty state when nothing matches', async ({ mount }) => {
    const component = await mount(<Feature01 />)

    await component.getByTestId('customers-search').fill('Zanzibar')
    await expect(component.getByTestId('customers-row')).toHaveCount(0)
    await expect(component.getByTestId('customers-empty')).toHaveText('No customers match “Zanzibar”.')
  })

  test('opens the details of the selected customer', async ({ mount }) => {
    const component = await mount(<Feature01 />)

    await component.locator('[data-test=customers-row][data-id=c-1005]').click()

    const detail = component.getByTestId('customers-detail')

    await expect(detail.getByTestId('customers-detail-name')).toHaveText('Priya Raman')
    await expect(detail.locator('dd', { hasText: 'priya.raman@example.com' })).toBeVisible()
    await expect(detail.locator('dd', { hasText: 'Enterprise · 320 seats' })).toBeVisible()
    await expect(detail).toContainText('Customer since June 30, 2022')
    await component.getByTestId('customers-detail-close').click()
    await expect(detail).toHaveCount(0)
  })
})
