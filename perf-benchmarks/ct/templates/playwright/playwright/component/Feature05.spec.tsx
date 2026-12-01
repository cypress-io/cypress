// bench-tags: dom
import { expect, test } from '@playwright/experimental-ct-react'
import { Feature05 } from '../../src/features/Feature05'

test.describe('Feature05 · Notification preferences', () => {
  test('starts from the saved defaults', async ({ mount }) => {
    const component = await mount(<Feature05 />)

    await expect(component.getByTestId('prefs-channel-email')).toBeChecked()
    await expect(component.getByTestId('prefs-channel-sms')).not.toBeChecked()
    await expect(component.getByTestId('prefs-channel-push')).toBeChecked()
    await expect(component.getByTestId('prefs-frequency')).toHaveValue('daily')
    await expect(component.getByTestId('prefs-summary')).toHaveText('Email, Push · Daily digest')
    await expect(component.getByTestId('prefs-save')).toBeDisabled()
  })

  test('enables Save once something changes', async ({ mount }) => {
    const component = await mount(<Feature05 />)

    await component.getByTestId('prefs-channel-sms').check()
    await expect(component.getByTestId('prefs-save')).toBeEnabled()
  })

  test('reveals quiet hours when they are switched on', async ({ mount }) => {
    const component = await mount(<Feature05 />)

    await expect(component.getByTestId('prefs-quiet-from')).toHaveCount(0)
    await component.getByTestId('prefs-quiet-toggle').check()
    await expect(component.getByTestId('prefs-quiet-from')).toHaveValue('22:00')
    await component.getByTestId('prefs-quiet-to').selectOption('06:00')
    await component.getByTestId('prefs-save').click()
    await expect(component.getByTestId('prefs-summary')).toHaveText('Email, Push · Daily digest · Quiet 22:00–06:00')
  })

  test('saves the new preferences', async ({ mount }) => {
    const saved: unknown[] = []
    const component = await mount(<Feature05 onSave={(prefs) => saved.push(prefs)} />)

    await component.getByTestId('prefs-channel-sms').check()
    await component.getByTestId('prefs-frequency').selectOption('Weekly digest')
    await component.getByTestId('prefs-save').click()
    await expect.poll(() => saved).toEqual([{
      channels: { email: true, sms: true, push: true },
      frequency: 'weekly',
      quietHours: null,
    }])
    await expect(component.getByTestId('prefs-summary')).toHaveText('Email, SMS, Push · Weekly digest')
    await expect(component.getByTestId('prefs-status')).toHaveText('Preferences saved')
    await expect(component.getByTestId('prefs-save')).toBeDisabled()
  })

  test('warns when every channel is off and can reset', async ({ mount }) => {
    const component = await mount(<Feature05 />)

    await component.getByTestId('prefs-channel-email').uncheck()
    await component.getByTestId('prefs-channel-push').uncheck()
    await expect(component.getByTestId('prefs-warning')).toHaveText('Turn on at least one channel')
    await expect(component.getByTestId('prefs-save')).toBeDisabled()
    await component.getByTestId('prefs-reset').click()
    await expect(component.getByTestId('prefs-channel-email')).toBeChecked()
    await expect(component.getByTestId('prefs-warning')).toHaveCount(0)
  })
})
