// bench-tags: dom
import { expect, test } from '@playwright/experimental-ct-react'
import { Feature03 } from '../../src/features/Feature03'

test.describe('Feature03 · Order table', () => {
  test('renders the first page of orders', async ({ mount }) => {
    const component = await mount(<Feature03 />)

    await expect(component.getByTestId('orders-row')).toHaveCount(5)
    await expect(component.getByTestId('orders-row').first()).toHaveAttribute('data-id', 'FH-1041')
    await expect(component.getByTestId('orders-page')).toHaveText('Page 1 of 3')
    await expect(component.getByTestId('orders-prev')).toBeDisabled()
  })

  test('sorts by total when the header is clicked', async ({ mount }) => {
    const component = await mount(<Feature03 />)

    await component.getByTestId('orders-sort-total').click()
    await expect(component.getByTestId('orders-header-total')).toHaveAttribute('aria-sort', 'ascending')
    await expect(component.getByTestId('orders-cell-total').first()).toHaveText('$18.25')
    await component.getByTestId('orders-sort-total').click()
    await expect(component.getByTestId('orders-header-total')).toHaveAttribute('aria-sort', 'descending')
    await expect(component.getByTestId('orders-cell-total').first()).toHaveText('$1,204.10')
  })

  test('filters by status', async ({ mount }) => {
    const component = await mount(<Feature03 />)

    await component.getByTestId('orders-status').selectOption('Shipped')
    await expect(component.getByTestId('orders-row')).toHaveCount(4)
    await expect(component.getByTestId('orders-cell-status')).toHaveText(['Shipped', 'Shipped', 'Shipped', 'Shipped'])
    await expect(component.getByTestId('orders-page')).toHaveText('Page 1 of 1')
  })

  test('pages through the results', async ({ mount }) => {
    const component = await mount(<Feature03 />)

    await component.getByTestId('orders-next').click()
    await expect(component.getByTestId('orders-page')).toHaveText('Page 2 of 3')
    await expect(component.getByTestId('orders-row').first()).toHaveAttribute('data-id', 'FH-1046')
    await component.getByTestId('orders-next').click()
    await expect(component.getByTestId('orders-row')).toHaveCount(2)
    await expect(component.getByTestId('orders-next')).toBeDisabled()
    await component.getByTestId('orders-prev').click()
    await expect(component.getByTestId('orders-page')).toHaveText('Page 2 of 3')
  })

  test('sorts by placed date, newest first', async ({ mount }) => {
    const component = await mount(<Feature03 />)

    await component.getByTestId('orders-sort-placed').click()
    await component.getByTestId('orders-sort-placed').click()
    await expect(component.getByTestId('orders-header-placed')).toHaveAttribute('aria-sort', 'descending')
    await expect(component.getByTestId('orders-row').first()).toHaveAttribute('data-id', 'FH-1052')
    await expect(component.getByTestId('orders-cell-placed').first()).toHaveText('Oct 30, 2026')
  })
})
