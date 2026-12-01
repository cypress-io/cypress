// bench-tags: dom
import { expect, test } from '@playwright/experimental-ct-react'
import { Feature12 } from '../../src/features/Feature12'

const stat = (id: string) => `[data-test=analytics-stat][data-id=${id}]`

test.describe('Feature12 · Analytics dashboard', () => {
  test('shows the last 7 days by default', async ({ mount }) => {
    const component = await mount(<Feature12 />)

    await expect(component.locator(`${stat('visitors')} [data-test=analytics-stat-value]`)).toHaveText('9,184')
    await expect(component.locator(`${stat('revenue')} [data-test=analytics-stat-value]`)).toHaveText('$14,660.00')
    await expect(component.getByTestId('analytics-bar')).toHaveCount(7)
  })

  test('updates the totals for the last 30 days', async ({ mount }) => {
    const component = await mount(<Feature12 />)

    await component.getByTestId('analytics-range').selectOption('Last 30 days')
    await expect(component.locator(`${stat('visitors')} [data-test=analytics-stat-value]`)).toHaveText('41,795')
    await expect(component.locator(`${stat('revenue')} [data-test=analytics-stat-value]`)).toHaveText('$64,268.00')
    await expect(component.getByTestId('analytics-bar')).toHaveCount(30)
  })

  test('compares against the previous period', async ({ mount }) => {
    const component = await mount(<Feature12 />)

    await expect(component.getByTestId('analytics-stat-delta')).toHaveCount(0)
    await component.getByTestId('analytics-compare').check()
    await expect(component.locator(`${stat('visitors')} [data-test=analytics-stat-delta]`)).toHaveText('−9.7%')
    await expect(component.locator(`${stat('conversions')} [data-test=analytics-stat-delta]`)).toHaveText('−3.7%')
  })

  test('switches the chart metric', async ({ mount }) => {
    const component = await mount(<Feature12 />)

    await component.locator('[data-test=analytics-metric][data-id=revenue]').click()
    await expect(component.locator('[data-test=analytics-metric][data-id=revenue]')).toHaveAttribute('aria-pressed', 'true')
    await expect(component.locator('[data-test=analytics-metric][data-id=visitors]')).toHaveAttribute('aria-pressed', 'false')
    await expect(component.getByTestId('analytics-chart-label')).toHaveText('Daily revenue')
    await expect(component.getByTestId('analytics-bar').last()).toHaveAttribute('aria-label', 'Oct 31: $2,548.00')
  })

  test('expands the top pages section', async ({ mount }) => {
    const component = await mount(<Feature12 />)

    await expect(component.getByTestId('analytics-top-pages')).toHaveCount(0)
    await component.getByTestId('analytics-top-pages-toggle').click()
    await expect(component.getByTestId('analytics-top-pages-toggle')).toHaveAttribute('aria-expanded', 'true')
    await expect(component.getByTestId('analytics-page-row')).toHaveCount(5)
    await expect(component.getByTestId('analytics-page-row').first()).toContainText('Summit Ridge Shell Jacket')
    await component.getByTestId('analytics-top-pages-toggle').click()
    await expect(component.getByTestId('analytics-top-pages')).toHaveCount(0)
  })
})
