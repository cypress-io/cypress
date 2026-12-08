import { beforeEach, describe, expect, it, vi } from 'vitest'
import { execute, parse } from 'graphql'
import type { DataContext } from '../../../src'
import { graphqlSchema } from '../../../graphql/schema'
import { createTestDataContext } from '../helper'

describe('Mutation', () => {
  let ctx: DataContext

  beforeEach(() => {
    ctx = createTestDataContext('open')
  })

  describe('showSystemNotification', () => {
    let showSystemNotification: ReturnType<typeof vi.spyOn>

    const showNotificationAndClick = async () => {
      const result = await execute({
        schema: graphqlSchema,
        document: parse('mutation { showSystemNotification(title: "cypress-example-kitchensink", body: "Run #4521 failed") }'),
        contextValue: ctx,
      })

      expect(result).toEqual({ data: { showSystemNotification: true } })
      expect(showSystemNotification).toHaveBeenCalledExactlyOnceWith('cypress-example-kitchensink', 'Run #4521 failed', expect.any(Function))

      const [, , onClick] = showSystemNotification.mock.calls[0]

      onClick()
    }

    beforeEach(() => {
      showSystemNotification = vi.spyOn(ctx.actions.electron, 'showSystemNotification').mockImplementation(() => {})
    })

    it('focuses the active browser window when the notification is clicked', async () => {
      const focusActiveBrowserWindow = vi.spyOn(ctx.actions.browser, 'focusActiveBrowserWindow').mockResolvedValue(undefined)

      await showNotificationAndClick()

      expect(focusActiveBrowserWindow).toHaveBeenCalledOnce()
    })

    it('logs a failure to focus the browser window', async () => {
      const err = new Error('Could not find a browser window to focus')

      vi.spyOn(ctx.actions.browser, 'focusActiveBrowserWindow').mockRejectedValue(err)
      const logTraceError = vi.spyOn(ctx, 'logTraceError').mockImplementation(() => {})

      await showNotificationAndClick()

      await vi.waitFor(() => {
        expect(logTraceError).toHaveBeenCalledExactlyOnceWith(err)
      })
    })
  })
})
