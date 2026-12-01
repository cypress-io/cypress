// bench-tags: typing, dom
import { expect, test } from '@playwright/experimental-ct-react'
import { Feature02 } from '../../src/features/Feature02'

test.describe('Feature02 · Invoice editor', () => {
  test('shows the starting line items and totals', async ({ mount }) => {
    const component = await mount(<Feature02 />)

    await expect(component.getByTestId('invoice-line')).toHaveCount(2)
    await expect(component.getByTestId('invoice-subtotal')).toHaveText('$1,380.00')
    await expect(component.getByTestId('invoice-tax')).toHaveText('$113.85')
    await expect(component.getByTestId('invoice-total')).toHaveText('$1,493.85')
  })

  test('recalculates when a quantity changes', async ({ mount }) => {
    const component = await mount(<Feature02 />)
    const line = component.locator('[data-test=invoice-line][data-id=line-1]')

    await line.getByTestId('invoice-line-quantity').fill('3')
    await expect(line.getByTestId('invoice-line-total')).toHaveText('$1,350.00')
    await expect(component.getByTestId('invoice-subtotal')).toHaveText('$1,830.00')
  })

  test('adds a new line item', async ({ mount }) => {
    const component = await mount(<Feature02 />)

    await component.getByTestId('invoice-add-line').click()
    await expect(component.getByTestId('invoice-line')).toHaveCount(3)

    const line = component.getByTestId('invoice-line').last()

    await line.getByTestId('invoice-line-description').fill('Photography licence')
    await line.getByTestId('invoice-line-price').fill('125')
    await expect(line.getByTestId('invoice-line-total')).toHaveText('$125.00')
    await expect(component.getByTestId('invoice-subtotal')).toHaveText('$1,505.00')
  })

  test('removes a line item', async ({ mount }) => {
    const component = await mount(<Feature02 />)

    await component.locator('[data-test=invoice-line][data-id=line-1] [data-test=invoice-line-remove]').click()
    await expect(component.getByTestId('invoice-line')).toHaveCount(1)
    await expect(component.getByTestId('invoice-subtotal')).toHaveText('$480.00')
  })

  test('applies the selected tax rate and payment terms', async ({ mount }) => {
    const component = await mount(<Feature02 />)

    await expect(component.getByTestId('invoice-due')).toHaveText('Due December 1, 2026')
    await component.getByTestId('invoice-tax-rate').selectOption('VAT (20%)')
    await expect(component.getByTestId('invoice-tax')).toHaveText('$276.00')
    await expect(component.getByTestId('invoice-total')).toHaveText('$1,656.00')
    await component.getByTestId('invoice-terms').selectOption('Net 60')
    await expect(component.getByTestId('invoice-due')).toHaveText('Due December 31, 2026')
  })
})
