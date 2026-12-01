// bench-tags: typing, dom
import { expect, test } from '@playwright/experimental-ct-react'
import { Feature08 } from '../../src/features/Feature08'

const row = (sku: string) => `[data-test=inventory-row][data-id=${sku}]`

test.describe('Feature08 · Inventory manager', () => {
  test('flags products that are low on stock', async ({ mount }) => {
    const component = await mount(<Feature08 />)

    await expect(component.getByTestId('inventory-row')).toHaveCount(5)
    await expect(component.getByTestId('inventory-low-count')).toHaveText('2 items low on stock')
    await expect(component.locator(`${row('SB-1180')} [data-test=inventory-low]`)).toBeVisible()
    await expect(component.locator(`${row('TR-2041')} [data-test=inventory-low]`)).toHaveCount(0)
  })

  test('opens and closes the add-product dialog', async ({ mount }) => {
    const component = await mount(<Feature08 />)

    await component.getByTestId('inventory-open-add').click()
    await expect(component.getByTestId('inventory-modal')).toBeVisible()
    await expect(component.getByTestId('inventory-modal')).toHaveAttribute('role', 'dialog')
    await component.getByTestId('inventory-cancel').click()
    await expect(component.getByTestId('inventory-modal')).toHaveCount(0)
  })

  test('validates the SKU format', async ({ mount }) => {
    const component = await mount(<Feature08 />)

    await component.getByTestId('inventory-open-add').click()
    await component.getByTestId('inventory-name').fill('Canyon Rain Shell')
    await component.getByTestId('inventory-sku').fill('canyon-1')
    await component.getByTestId('inventory-save').click()
    await expect(component.getByTestId('inventory-error-sku')).toHaveText('Use the format ABC-1234')
    await expect(component.getByTestId('inventory-modal')).toBeVisible()
  })

  test('adds a product from the dialog', async ({ mount }) => {
    const component = await mount(<Feature08 />)

    await component.getByTestId('inventory-open-add').click()
    await component.getByTestId('inventory-name').fill('Canyon Rain Shell')
    await component.getByTestId('inventory-sku').fill('JK-5520')
    await component.getByTestId('inventory-category').selectOption('Jackets')
    await component.getByTestId('inventory-stock-input').fill('2')
    await component.getByTestId('inventory-price').fill('219')
    await component.getByTestId('inventory-save').click()
    await expect(component.getByTestId('inventory-modal')).toHaveCount(0)
    await expect(component.getByTestId('inventory-row')).toHaveCount(6)
    await expect(component.locator(row('JK-5520'))).toContainText('Canyon Rain Shell')
    await expect(component.locator(`${row('JK-5520')} [data-test=inventory-low]`)).toHaveCount(1)
    await expect(component.getByTestId('inventory-low-count')).toHaveText('3 items low on stock')
  })

  test('restocks an item with the stepper', async ({ mount }) => {
    const component = await mount(<Feature08 />)
    const headlamp = component.locator(row('AC-0457'))

    await headlamp.getByTestId('inventory-increment').click()
    await expect(headlamp.getByTestId('inventory-stock')).toHaveText('5')
    await expect(headlamp.getByTestId('inventory-low')).toHaveCount(0)
    await expect(component.getByTestId('inventory-low-count')).toHaveText('1 item low on stock')
  })
})
