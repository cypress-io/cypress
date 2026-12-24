import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import FirefoxUtil from '../../../lib/browsers/firefox-util'
import type { Automation } from '../../../lib/automation'
import type { Client as WebDriverClient } from 'webdriver'
import { BidiAutomation } from '../../../lib/browsers/bidi_automation'

describe('Firefox-Util', () => {
  let automation: { use: Mock }
  let url: string
  let webdriverClient: Partial<WebDriverClient>
  let stubbedBiDiAutomation: {
    automationMiddleware: unknown
    setTopLevelContextId: Mock
  }

  beforeEach(() => {
    automation = { use: vi.fn() }
    url = 'http://some-url'
    webdriverClient = {
      sessionSubscribe: vi.fn().mockResolvedValue(undefined),
      browsingContextGetTree: vi.fn().mockResolvedValue({ contexts: [{
        context: 'abc',
        children: [],
        url: 'http://some-url',
        userContext: 'user-context',
      }] }),
      browsingContextNavigate: vi.fn().mockResolvedValue(undefined),
    }

    stubbedBiDiAutomation = {
      automationMiddleware: {},
      setTopLevelContextId: vi.fn(),
    }

    vi.spyOn(BidiAutomation, 'create').mockReturnValue(stubbedBiDiAutomation as unknown as BidiAutomation)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('.setup()', () => {
    describe('when using bidi', () => {
      it('registers the automation middleware with the automation system', async () => {
        // Safe because `setup` only calls the methods stubbed above
        await FirefoxUtil.setup({ automation: automation as unknown as Automation, url, webdriverClient: webdriverClient as WebDriverClient })

        expect(automation.use).toHaveBeenCalledWith(stubbedBiDiAutomation.automationMiddleware)
      })
    })
  })
})
