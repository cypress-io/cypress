// bench-tags: dom
import { expect, test } from '@playwright/experimental-ct-react'
import { Feature04 } from '../../src/features/Feature04'

const slot = (time: string) => `[data-test=booking-slot][data-id="${time}"]`

test.describe('Feature04 · Booking scheduler', () => {
  test('lists the next seven days', async ({ mount }) => {
    const component = await mount(<Feature04 />)
    const days = component.getByTestId('booking-day')

    await expect(days).toHaveCount(7)
    await expect(days.first()).toHaveText('Mon 2')
    await expect(days.first()).toHaveAttribute('aria-pressed', 'true')
    await expect(days.last()).toHaveText('Sun 8')
  })

  test('disables slots that are already booked', async ({ mount }) => {
    const component = await mount(<Feature04 />)

    await expect(component.locator(slot('09:00'))).toBeDisabled()
    await expect(component.locator(slot('13:30'))).toBeDisabled()
    await expect(component.locator(slot('10:30'))).toBeEnabled()
  })

  test('enables booking once a slot is picked', async ({ mount }) => {
    const component = await mount(<Feature04 />)

    await expect(component.getByTestId('booking-submit')).toBeDisabled()
    await component.locator(slot('10:30')).click()
    await expect(component.locator(slot('10:30'))).toHaveAttribute('aria-pressed', 'true')
    await expect(component.getByTestId('booking-submit')).toBeEnabled()
  })

  test('confirms a booking in the dialog', async ({ mount }) => {
    const component = await mount(<Feature04 />)

    await component.locator('[data-test=booking-day][data-id="2026-11-03"]').click()
    await component.getByTestId('booking-party').selectOption('4')
    await component.locator(slot('10:30')).click()
    await component.getByTestId('booking-submit').click()
    await expect(component.getByTestId('booking-modal')).toBeVisible()
    await expect(component.getByTestId('booking-summary')).toHaveText('Tuesday, November 3 at 10:30 for 4 guests')
    await component.getByTestId('booking-confirm').click()
    await expect(component.getByTestId('booking-modal')).toHaveCount(0)
    await expect(component.getByTestId('booking-confirmation')).toHaveText('Booked Tuesday, November 3 at 10:30')
    await expect(component.locator(slot('10:30'))).toBeDisabled()
  })

  test('keeps the slot free when the dialog is cancelled', async ({ mount }) => {
    const component = await mount(<Feature04 />)

    await component.locator(slot('15:00')).click()
    await component.getByTestId('booking-submit').click()
    await component.getByTestId('booking-cancel').click()
    await expect(component.getByTestId('booking-modal')).toHaveCount(0)
    await expect(component.getByTestId('booking-confirmation')).toHaveCount(0)
    await expect(component.locator(slot('15:00'))).toBeEnabled()
    await expect(component.locator(slot('15:00'))).toHaveAttribute('aria-pressed', 'true')
  })
})
