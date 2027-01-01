import { describe, expect, it, vi } from 'vitest'
import type { FoundBrowser } from '@packages/types'
import { createTestDataContext } from '../helper'

const browser: FoundBrowser = { name: 'firefox', family: 'firefox', channel: 'stable', displayName: 'Firefox', path: '', version: '' }

function createDataContext (mode: 'run' | 'open') {
  const ctx = createTestDataContext(mode)

  ctx._apis.projectApi.insertProjectPreferencesToCache = vi.fn()
  // @ts-expect-error - `_projectRoot` is private
  ctx.lifecycleManager._projectRoot = '/path/to/my-project'

  return ctx
}

describe('BrowserActions', () => {
  describe('#setActiveBrowser', () => {
    it('sets the active browser without writing lastBrowser to the cache in run mode', () => {
      const ctx = createDataContext('run')

      ctx.actions.browser.setActiveBrowser(browser)

      expect(ctx.coreData.activeBrowser).toBe(browser)
      expect(ctx._apis.projectApi.insertProjectPreferencesToCache).not.toHaveBeenCalled()
    })

    it('sets the active browser and writes lastBrowser to the cache in open mode', () => {
      const ctx = createDataContext('open')

      ctx.actions.browser.setActiveBrowser(browser)

      expect(ctx.coreData.activeBrowser).toBe(browser)
      expect(ctx._apis.projectApi.insertProjectPreferencesToCache).toHaveBeenCalledWith('my-project', {
        lastBrowser: { name: 'firefox', channel: 'stable' },
      })
    })
  })

  describe('#setActiveBrowserById', () => {
    it('sets the configured browser the id names', () => {
      const ctx = createDataContext('open')

      vi.spyOn(ctx.lifecycleManager, 'browsers', 'get').mockReturnValue([browser])

      ctx.actions.browser.setActiveBrowserById(ctx.makeId('Browser', 'firefox-firefox-stable'))

      expect(ctx.coreData.activeBrowser).toBe(browser)
    })

    it('throws for an id that names no configured browser', () => {
      const ctx = createDataContext('open')

      vi.spyOn(ctx.lifecycleManager, 'browsers', 'get').mockReturnValue([browser])

      expect(() => ctx.actions.browser.setActiveBrowserById(ctx.makeId('Browser', 'chrome-chromium-stable'))).toThrow('no browser in setActiveBrowserById')
    })
  })
})
