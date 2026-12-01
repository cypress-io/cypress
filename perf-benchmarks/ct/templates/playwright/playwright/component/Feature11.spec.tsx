// bench-tags: typing, dom
import { expect, test } from '@playwright/experimental-ct-react'
import { Feature11 } from '../../src/features/Feature11'

const reply = 'We are shipping a replacement pole today.'

test.describe('Feature11 · Support ticket', () => {
  test('renders the conversation history', async ({ mount }) => {
    const component = await mount(<Feature11 />)

    await expect(component.getByTestId('ticket-message')).toHaveCount(3)
    await expect(component.getByTestId('ticket-message-author').first()).toHaveText('Grace Adeyemi')
    await expect(component.getByTestId('ticket-message-time').last()).toHaveText('3 hours ago')
    await expect(component.getByTestId('ticket-priority')).toHaveText('High')
  })

  test('counts characters as the agent types', async ({ mount }) => {
    const component = await mount(<Feature11 />)

    await expect(component.getByTestId('ticket-counter')).toHaveText('0 / 280')
    await component.getByTestId('ticket-reply').fill(reply)
    await expect(component.getByTestId('ticket-counter')).toHaveText(`${reply.length} / 280`)
  })

  test('sends a reply', async ({ mount }) => {
    const component = await mount(<Feature11 />)

    await expect(component.getByTestId('ticket-send')).toBeDisabled()
    await component.getByTestId('ticket-reply').fill(reply)
    await component.getByTestId('ticket-send').click()
    await expect(component.getByTestId('ticket-message')).toHaveCount(4)

    const last = component.getByTestId('ticket-message').last()

    await expect(last.getByTestId('ticket-message-author')).toHaveText('Morgan Reyes')
    await expect(last.getByTestId('ticket-message-body')).toHaveText(reply)
    await expect(last.getByTestId('ticket-message-time')).toHaveText('just now')
    await expect(component.getByTestId('ticket-reply')).toHaveValue('')
    await expect(component.getByTestId('ticket-counter')).toHaveText('0 / 280')
  })

  test('marks a reply as an internal note', async ({ mount }) => {
    const component = await mount(<Feature11 />)

    await component.getByTestId('ticket-internal').check()
    await component.getByTestId('ticket-reply').fill('Order FH-1041 confirmed; warranty covers the pole.')
    await component.getByTestId('ticket-send').click()
    await expect(component.getByTestId('ticket-message').last().getByTestId('ticket-message-internal')).toHaveText('Internal note')
    await expect(component.getByTestId('ticket-internal')).not.toBeChecked()
  })

  test('locks the reply box when the ticket is resolved', async ({ mount }) => {
    const component = await mount(<Feature11 />)

    await component.getByTestId('ticket-status').selectOption('Resolved')
    await expect(component.getByTestId('ticket-reply')).toBeDisabled()
    await expect(component.getByTestId('ticket-locked')).toHaveText('This ticket is resolved. Reopen it to reply.')
    await component.getByTestId('ticket-status').selectOption('Open')
    await expect(component.getByTestId('ticket-reply')).toBeEnabled()
    await expect(component.getByTestId('ticket-locked')).toHaveCount(0)
  })
})
