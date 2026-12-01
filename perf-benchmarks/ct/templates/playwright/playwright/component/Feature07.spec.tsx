// bench-tags: typing, dom
import { expect, test } from '@playwright/experimental-ct-react'
import { Feature07 } from '../../src/features/Feature07'

const column = (id: string) => `[data-test=board-column][data-id=${id}]`

test.describe('Feature07 · Project board', () => {
  test('renders each column with its card count', async ({ mount }) => {
    const component = await mount(<Feature07 />)

    await expect(component.locator(`${column('todo')} [data-test=board-count]`)).toHaveText('3')
    await expect(component.locator(`${column('doing')} [data-test=board-count]`)).toHaveText('2')
    await expect(component.locator(`${column('done')} [data-test=board-count]`)).toHaveText('1')
  })

  test('moves a card to the next column', async ({ mount }) => {
    const component = await mount(<Feature07 />)

    await component.locator('[data-test=board-card][data-id=t1] [data-test=board-card-forward]').click()
    await expect(component.locator(`${column('doing')} [data-test=board-card][data-id=t1]`)).toHaveCount(1)
    await expect(component.locator(`${column('todo')} [data-test=board-count]`)).toHaveText('2')
    await expect(component.locator(`${column('doing')} [data-test=board-count]`)).toHaveText('3')
  })

  test('moves a card back', async ({ mount }) => {
    const component = await mount(<Feature07 />)

    await component.locator('[data-test=board-card][data-id=t6] [data-test=board-card-back]').click()
    await expect(component.locator(`${column('doing')} [data-test=board-card][data-id=t6]`)).toContainText('Launch referral program')
    await expect(component.locator(`${column('done')} [data-test=board-count]`)).toHaveText('0')
  })

  test('adds a card to To do', async ({ mount }) => {
    const component = await mount(<Feature07 />)

    await expect(component.getByTestId('board-add')).toBeDisabled()
    await component.getByTestId('board-new-title').fill('Plan winter clearance sale')
    await component.getByTestId('board-add').click()

    const todoCards = component.locator(`${column('todo')} [data-test=board-card]`)

    await expect(todoCards).toHaveCount(4)
    await expect(todoCards.last()).toContainText('Plan winter clearance sale')
    await expect(component.getByTestId('board-new-title')).toHaveValue('')
  })

  test('enforces the in-progress limit', async ({ mount }) => {
    const component = await mount(<Feature07 />)

    await expect(component.getByTestId('board-wip')).toHaveCount(0)
    await component.locator('[data-test=board-card][data-id=t1] [data-test=board-card-forward]').click()
    await expect(component.getByTestId('board-wip')).toHaveText('In progress is at its limit (3)')
    await expect(component.locator('[data-test=board-card][data-id=t2] [data-test=board-card-forward]')).toBeDisabled()
  })
})
