// bench-tags: typing, dom
import { expect, test } from '@playwright/experimental-ct-react'
import { Feature10 } from '../../src/features/Feature10'

test.describe('Feature10 · Expense tracker', () => {
  test('lists the expenses with the monthly total', async ({ mount }) => {
    const component = await mount(<Feature10 />)

    await expect(component.getByTestId('expenses-row')).toHaveCount(4)
    await expect(component.getByTestId('expenses-total')).toHaveText('$1,369.58')
    await expect(component.getByTestId('expenses-remaining')).toHaveText('$130.42 left of $1,500.00')
  })

  test('adds an expense', async ({ mount }) => {
    const component = await mount(<Feature10 />)

    await component.getByTestId('expenses-description').fill('Printer toner')
    await component.getByTestId('expenses-amount').fill('48.99')
    await component.getByTestId('expenses-category').selectOption('Office')
    await component.getByTestId('expenses-add').click()
    await expect(component.getByTestId('expenses-row')).toHaveCount(5)
    await expect(component.getByTestId('expenses-row').last()).toContainText('Printer toner')
    await expect(component.getByTestId('expenses-row').last()).toContainText('Sun, Nov 15')
    await expect(component.getByTestId('expenses-total')).toHaveText('$1,418.57')
    await expect(component.getByTestId('expenses-description')).toHaveValue('')
  })

  test('requires a positive amount', async ({ mount }) => {
    const component = await mount(<Feature10 />)

    await component.getByTestId('expenses-description').fill('Courier fees')
    await component.getByTestId('expenses-amount').fill('0')
    await component.getByTestId('expenses-add').click()
    await expect(component.getByTestId('expenses-error')).toHaveText('Enter an amount greater than zero')
    await expect(component.getByTestId('expenses-row')).toHaveCount(4)
  })

  test('filters the list by category', async ({ mount }) => {
    const component = await mount(<Feature10 />)

    await component.getByTestId('expenses-filter').selectOption('Travel')
    await expect(component.getByTestId('expenses-row')).toHaveCount(1)
    await expect(component.getByTestId('expenses-row')).toContainText('Flights to Denver')
    await expect(component.getByTestId('expenses-filter-total')).toHaveText('$312.18')
  })

  test('warns when the month goes over budget', async ({ mount }) => {
    const component = await mount(<Feature10 />)

    await component.getByTestId('expenses-description').fill('Conference tickets')
    await component.getByTestId('expenses-amount').fill('400')
    await component.getByTestId('expenses-add').click()
    await expect(component.getByTestId('expenses-over')).toHaveText('Over budget by $269.58')
    await component.locator('[data-test=expenses-row][data-id=e1] [data-test=expenses-delete]').click()
    await expect(component.getByTestId('expenses-over')).toHaveCount(0)
    await expect(component.getByTestId('expenses-remaining')).toHaveText('$380.42 left of $1,500.00')
  })
})
