import { describe, expect, it, vi } from 'vitest'
import utils from '../../../lib/browsers/utils'
import { DISABLE_NAVIGATION_PRELOAD_WINDOW_EXPRESSION } from '@packages/proxy/lib/http/util/disable-navigation-preload.injected'

describe('lib/browsers/utils', () => {
  describe('#initializeCDP', () => {
    function createCriClient () {
      return {
        send: vi.fn().mockResolvedValue(undefined),
        on: vi.fn(),
      }
    }

    it('keeps the page focused when the browser window loses focus', async () => {
      const criClient = createCriClient()

      await utils.initializeCDP(criClient as any, {} as any, false)

      expect(criClient.send).toHaveBeenCalledWith('Emulation.setFocusEmulationEnabled', { enabled: true })
    })

    it('stops V8 capturing stack traces for thrown exceptions right after Runtime is enabled', async () => {
      const criClient = createCriClient()

      await utils.initializeCDP(criClient as any, {} as any, false)

      const commands = criClient.send.mock.calls.map((c) => c[0])

      expect(commands.indexOf('Runtime.setMaxCallStackSizeToCapture')).toBe(commands.indexOf('Runtime.enable') + 1)
      expect(criClient.send).toHaveBeenCalledWith('Runtime.setMaxCallStackSizeToCapture', { size: 0 })
    })

    it('carries on when the browser rejects Runtime.setMaxCallStackSizeToCapture', async () => {
      const criClient = createCriClient()

      // The error Chromium returns for an unknown CDP method
      criClient.send.mockImplementation(async (command: string) => {
        if (command === 'Runtime.setMaxCallStackSizeToCapture') {
          throw new Error(`'Runtime.setMaxCallStackSizeToCapture' wasn't found`)
        }
      })

      await utils.initializeCDP(criClient as any, {} as any, false)

      expect(criClient.send).toHaveBeenCalledWith('Runtime.setMaxCallStackSizeToCapture', { size: 0 })
      expect(criClient.send).toHaveBeenCalledWith('Runtime.addBinding', { name: 'cypressUtilityBinding' })
    })

    it('includes the window navigation-preload expression in the new-document bootstrap script when useBrowserNetworkInterception is true', async () => {
      const criClient = createCriClient()

      await utils.initializeCDP(criClient as any, {} as any, true)

      const call = criClient.send.mock.calls.find((c) => c[0] === 'Page.addScriptToEvaluateOnNewDocument')

      expect(call).toBeDefined()
      expect(call![1].source).toContain(DISABLE_NAVIGATION_PRELOAD_WINDOW_EXPRESSION)
      // The assembled source concatenates several independently-authored
      // blocks; confirm the result still parses as a script.
      expect(() => new Function(call![1].source)).not.toThrow()
    })

    it('excludes the window navigation-preload expression from the new-document bootstrap script when useBrowserNetworkInterception is false', async () => {
      const criClient = createCriClient()

      await utils.initializeCDP(criClient as any, {} as any, false)

      const call = criClient.send.mock.calls.find((c) => c[0] === 'Page.addScriptToEvaluateOnNewDocument')

      expect(call).toBeDefined()
      expect(call![1].source).not.toContain(DISABLE_NAVIGATION_PRELOAD_WINDOW_EXPRESSION)
      expect(() => new Function(call![1].source)).not.toThrow()
    })
  })
})
