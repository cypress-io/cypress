// bench-tags: typing, dom
import { expect, test, type MountResult } from '@playwright/experimental-ct-react'
import { Feature06 } from '../../src/features/Feature06'

async function fillAccountStep (component: MountResult) {
  await component.getByTestId('signup-name').fill('Ava Thompson')
  await component.getByTestId('signup-email').fill('ava.thompson@example.com')
  await component.getByTestId('signup-password').fill('Fernhill!2024')
}

test.describe('Feature06 · Signup wizard', () => {
  test('shows errors when the first step is empty', async ({ mount }) => {
    const component = await mount(<Feature06 />)

    await component.getByTestId('signup-next').click()
    await expect(component.getByTestId('signup-error-name')).toHaveText('Enter your full name')
    await expect(component.getByTestId('signup-error-email')).toHaveText('Enter your work email')
    await expect(component.getByTestId('signup-error-password')).toHaveText('Use at least 8 characters')
    await expect(component.getByTestId('signup-step')).toHaveText('Step 1 of 3 · Account')
  })

  test('rejects an invalid email address', async ({ mount }) => {
    const component = await mount(<Feature06 />)

    await component.getByTestId('signup-name').fill('Ava Thompson')
    await component.getByTestId('signup-email').fill('ava.thompson@example')
    await component.getByTestId('signup-password').fill('Fernhill!2024')
    await component.getByTestId('signup-next').click()
    await expect(component.getByTestId('signup-error-email')).toHaveText('Enter a valid email address')
    await expect(component.getByTestId('signup-error-name')).toHaveCount(0)
  })

  test('moves to the workspace step with valid details', async ({ mount }) => {
    const component = await mount(<Feature06 />)

    await fillAccountStep(component)
    await component.getByTestId('signup-next').click()
    await expect(component.getByTestId('signup-step')).toHaveText('Step 2 of 3 · Workspace')
    await expect(component.getByTestId('signup-company')).toBeVisible()
  })

  test('keeps what was entered when going back', async ({ mount }) => {
    const component = await mount(<Feature06 />)

    await fillAccountStep(component)
    await component.getByTestId('signup-next').click()
    await component.getByTestId('signup-company').fill('Fernhill Outfitters')
    await component.getByTestId('signup-back').click()
    await expect(component.getByTestId('signup-name')).toHaveValue('Ava Thompson')
    await component.getByTestId('signup-next').click()
    await expect(component.getByTestId('signup-company')).toHaveValue('Fernhill Outfitters')
  })

  test('reviews the details and creates the account', async ({ mount }) => {
    const completed: unknown[] = []
    const component = await mount(<Feature06 onComplete={(values) => completed.push(values)} />)

    await fillAccountStep(component)
    await component.getByTestId('signup-next').click()
    await component.getByTestId('signup-company').fill('Fernhill Outfitters')
    await component.getByTestId('signup-team-size').selectOption('11–50')
    await component.getByTestId('signup-next').click()
    await expect(component.getByTestId('signup-review')).toContainText('ava.thompson@example.com')
    await expect(component.getByTestId('signup-review')).toContainText('11–50')
    await expect(component.getByTestId('signup-submit')).toBeDisabled()
    await component.getByTestId('signup-terms').check()
    await component.getByTestId('signup-submit').click()
    await expect(component.getByTestId('signup-done')).toContainText('Welcome aboard, Ava!')
    await expect.poll(() => completed).toEqual([{
      name: 'Ava Thompson',
      email: 'ava.thompson@example.com',
      company: 'Fernhill Outfitters',
      teamSize: '11–50',
      role: 'Engineering',
    }])
  })
})
