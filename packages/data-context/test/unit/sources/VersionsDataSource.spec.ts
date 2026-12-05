import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import type { Mock } from 'vitest'
import os from 'os'
import { Response } from 'cross-fetch'

import type { DataContext } from '../../../src'
import { VersionsDataSource } from '../../../src/sources'
import { createTestDataContext } from '../helper'
import type { AllowedState } from '@packages/types'
import { CYPRESS_REMOTE_MANIFEST_URL, NPM_CYPRESS_REGISTRY_URL } from '@packages/types'
import pkg from '@packages/root'

describe('VersionsDataSource', () => {
  describe('.versions', () => {
    let ctx: DataContext
    let fetchMock: Mock
    let isDependencyInstalledByNameStub: Mock
    const mockNow: Date = new Date()
    const currentCypressVersion: string = pkg.version
    // Machine ids are sha256 hex digests
    const machineId = '98f78bef15769d3e05eb27d5de0e4c568a14eda2c2541eb01d00703bd70d1e24'

    beforeEach(() => {
      ctx = createTestDataContext('open')

      // @ts-expect-error - `_cachedInitialConfig` is private
      ctx.lifecycleManager._cachedInitialConfig = {
        component: {
          devServer: {
            framework: 'react',
            bundler: 'vite',
          },
        },
      }

      ctx.coreData.machineId = Promise.resolve(machineId)
      ctx.coreData.machineIdSource = Promise.resolve('os')
      ctx.coreData.currentProject = '/abc'
      ctx.coreData.currentTestingType = 'e2e'

      fetchMock = vi.fn()

      isDependencyInstalledByNameStub = vi.fn()

      // @ts-expect-error - a bare `vi.fn()` doesn't match the `fetch` signature
      vi.spyOn(ctx.util, 'fetch').mockImplementation(fetchMock)
      // @ts-expect-error - a bare `vi.fn()` doesn't match the `isDependencyInstalledByName` signature
      vi.spyOn(ctx.util, 'isDependencyInstalledByName').mockImplementation(isDependencyInstalledByNameStub)
      vi.spyOn(os, 'platform').mockReturnValue('darwin')
      vi.spyOn(os, 'arch').mockReturnValue('x64')
      vi.useFakeTimers({ now: mockNow })
    })

    afterEach(() => {
      vi.useRealTimers()
      vi.unstubAllEnvs()
    })

    it('loads the manifest for the latest version with all headers and queries npm for release dates', async () => {
      fetchMock.mockImplementation((url: string, options: { headers: Record<string, string> }) => {
        if (url === NPM_CYPRESS_REGISTRY_URL) {
          return Promise.resolve({
            // @ts-expect-error - a bare `vi.fn()` resolves `never`
            json: vi.fn().mockResolvedValue({
              'time': {
                modified: '2022-01-31T21:14:41.593Z',
                created: '2014-03-09T01:07:35.219Z',
                [currentCypressVersion]: '2014-03-09T01:07:37.369Z',
                '18.0.0': '2015-05-07T00:09:41.109Z',
              },
            }),
          })
        }

        if (
          url === CYPRESS_REMOTE_MANIFEST_URL &&
          options.headers['Content-Type'] === 'application/json' &&
          options.headers['x-cypress-version'] === currentCypressVersion &&
          options.headers['x-os-name'] === 'darwin' &&
          options.headers['x-arch'] === 'x64' &&
          options.headers['x-initial-launch'] === String(true) &&
          options.headers['x-machine-id'] === machineId &&
          options.headers['x-machine-id-source'] === 'os' &&
          options.headers['x-testing-type'] === 'e2e' &&
          options.headers['x-logged-in'] === 'false') {
          return Promise.resolve({
            // @ts-expect-error - a bare `vi.fn()` resolves `never`
            json: vi.fn().mockResolvedValue({
              name: 'Cypress',
              version: '18.0.0',
            }),
          })
        }

        throw new Error('not found')
      })

      const versionsDataSource = new VersionsDataSource(ctx)

      const versionInfo = await versionsDataSource.versionData()

      expect(versionInfo).toEqual({
        current: {
          id: currentCypressVersion,
          version: currentCypressVersion,
          released: '2014-03-09T01:07:37.369Z',
        },
        latest: {
          id: '18.0.0',
          version: '18.0.0',
          released: '2015-05-07T00:09:41.109Z',
        },
      })
    })

    it('resets telemetry data triggering a new call to get the latest version', async () => {
      ctx.coreData.machineId = Promise.resolve(null)
      ctx.coreData.machineIdSource = Promise.resolve('none')
      ctx.coreData.currentTestingType = 'component'

      fetchMock.mockImplementation((url: string, options: { headers: Record<string, string> }) => {
        if (url === NPM_CYPRESS_REGISTRY_URL) {
          return Promise.resolve({
            // @ts-expect-error - a bare `vi.fn()` resolves `never`
            json: vi.fn().mockResolvedValue({
              'time': {
                modified: '2022-01-31T21:14:41.593Z',
                created: '2014-03-09T01:07:35.219Z',
                [currentCypressVersion]: '2014-03-09T01:07:37.369Z',
                '18.0.0': '2015-05-07T00:09:41.109Z',
              },
            }),
          })
        }

        // first mocked response
        if (
          url === CYPRESS_REMOTE_MANIFEST_URL &&
          options.headers['Content-Type'] === 'application/json' &&
          options.headers['x-cypress-version'] === currentCypressVersion &&
          options.headers['x-os-name'] === 'darwin' &&
          options.headers['x-arch'] === 'x64' &&
          options.headers['x-initial-launch'] === String(true) &&
          options.headers['x-testing-type'] === 'component' &&
          !('x-machine-id' in options.headers) &&
          options.headers['x-machine-id-source'] === 'none' &&
          options.headers['x-logged-in'] === 'false') {
          return Promise.resolve({
            // @ts-expect-error - a bare `vi.fn()` resolves `never`
            json: vi.fn().mockResolvedValue({
              name: 'Cypress',
              version: '15.0.0',
            }),
          })
        }

        // second mocked response
        if (
          url === CYPRESS_REMOTE_MANIFEST_URL &&
          options.headers['Content-Type'] === 'application/json' &&
          options.headers['x-cypress-version'] === currentCypressVersion &&
          options.headers['x-os-name'] === 'darwin' &&
          options.headers['x-arch'] === 'x64' &&
          options.headers['x-initial-launch'] === String(false) &&
          options.headers['x-testing-type'] === 'e2e' &&
          options.headers['x-logged-in'] === 'false' &&
          options.headers['x-initial-launch'] === String(false)) {
          return Promise.resolve({
            // @ts-expect-error - a bare `vi.fn()` resolves `never`
            json: vi.fn().mockResolvedValue({
              name: 'Cypress',
              version: '16.0.0',
            }),
          })
        }

        throw new Error('not found')
      })

      const versionsDataSource = new VersionsDataSource(ctx)

      await versionsDataSource.versionData()

      expect(await ctx.coreData.versionData?.latestVersion).toEqual('15.0.0')

      ctx.coreData.currentTestingType = 'e2e'

      versionsDataSource.resetLatestVersionTelemetry()

      expect(await ctx.coreData.versionData?.latestVersion).toEqual('16.0.0')
    })

    it('handles errors fetching version data', async () => {
      fetchMock.mockImplementation((url: string, options: { headers: Record<string, string> }) => {
        if (url === NPM_CYPRESS_REGISTRY_URL) {
          return Promise.reject(new Error('NPM_CYPRESS_REGISTRY_URL mocked response failed'))
        }

        if (
          url === CYPRESS_REMOTE_MANIFEST_URL &&
          options.headers['Content-Type'] === 'application/json' &&
          options.headers['x-cypress-version'] === currentCypressVersion &&
          options.headers['x-os-name'] === 'darwin' &&
          options.headers['x-arch'] === 'x64' &&
          options.headers['x-initial-launch'] === String(true) &&
          options.headers['x-testing-type'] === 'e2e' &&
          options.headers['x-logged-in'] === 'false') {
          return Promise.reject(new Error('CYPRESS_REMOTE_MANIFEST_URL mocked response failed'))
        }

        throw new Error('not found')
      })

      const versionsDataSource = new VersionsDataSource(ctx)

      const versionInfo = await versionsDataSource.versionData()

      expect(versionInfo.current.version).toEqual(currentCypressVersion)
    })

    it('handles invalid response errors', async () => {
      fetchMock.mockImplementation((url: string, options: { headers: Record<string, string> }) => {
        if (url === NPM_CYPRESS_REGISTRY_URL) {
          return Promise.reject(new Response('Error'))
        }

        if (
          url === CYPRESS_REMOTE_MANIFEST_URL &&
          options.headers['Content-Type'] === 'application/json' &&
          options.headers['x-cypress-version'] === currentCypressVersion &&
          options.headers['x-os-name'] === 'darwin' &&
          options.headers['x-arch'] === 'x64' &&
          options.headers['x-initial-launch'] === String(true) &&
          options.headers['x-machine-id'] === machineId &&
          options.headers['x-testing-type'] === 'e2e' &&
          options.headers['x-logged-in'] === 'false') {
          return Promise.reject(new Response('Error'))
        }

        throw new Error('not found')
      })

      const versionsDataSource = new VersionsDataSource(ctx)

      const versionInfo = await versionsDataSource.versionData()

      // Reset the testing type in the class
      // @ts-expect-error - `_currentTestingType` is private
      versionsDataSource._currentTestingType = null

      versionsDataSource.resetLatestVersionTelemetry()

      await ctx.coreData.versionData?.latestVersion

      expect(versionInfo.current.version).toEqual(currentCypressVersion)
    })

    it('generates x-framework, x-bundler, and x-dependencies headers', async () => {
      isDependencyInstalledByNameStub.mockImplementation(async (packageName) => {
        // Should include any resolved dependency with a valid version
        if (packageName === 'react') {
          return {
            dependency: packageName,
            detectedVersion: '1.2.3',
          } as unknown as Cypress.DependencyToInstall
        }

        if (packageName === 'vue') {
          return {
            dependency: packageName,
            detectedVersion: '4.5.6',
          }
        }

        if (packageName === '@builder.io/qwik') {
          return {
            dependency: packageName,
            detectedVersion: '1.1.4',
          }
        }

        if (packageName === '@playwright/experimental-ct-core') {
          return {
            dependency: packageName,
            detectedVersion: '1.33.0',
          }
        }

        // Dependency without resolved version should be excluded
        if (packageName === 'typescript') {
          return {
            dependency: packageName,
            detectedVersion: null,
          }
        }

        // Any dependencies that error while resolving should be excluded
        throw new Error('Failed check')
      })

      ctx.coreData.currentTestingType = 'component'
      const versionsDataSource = new VersionsDataSource(ctx)

      ctx.coreData.currentTestingType = 'e2e'
      versionsDataSource.resetLatestVersionTelemetry()
      await versionsDataSource.versionData()

      expect(fetchMock).toHaveBeenCalledWith(
        CYPRESS_REMOTE_MANIFEST_URL,
        {
          headers: expect.objectContaining({
            'x-framework': 'react',
            'x-dev-server': 'vite',
            'x-dependencies': 'react@1.2.3,vue@4.5.6,@builder.io/qwik@1.1.4,@playwright/experimental-ct-core@1.33.0',
          }),
        },
      )
    })

    it('generates x-notifications header', async () => {
      (ctx.config.localSettingsApi.getPreferences as Mock<typeof ctx.config.localSettingsApi.getPreferences>).mockImplementation(() => {
        return Promise.resolve({
          notifyWhenRunCompletes: ['errored'],
          notifyWhenRunStarts: true,
          notifyWhenRunStartsFailing: true,
        } as unknown as AllowedState)
      })

      const versionsDataSource = new VersionsDataSource(ctx)

      await versionsDataSource.versionData()

      expect(fetchMock).toHaveBeenCalledWith(
        CYPRESS_REMOTE_MANIFEST_URL,
        {
          headers: expect.objectContaining({
            'x-notifications': 'errored,started,failing',
          }),
        },
      )
    })

    it('checks for updates without telemetry headers, asking not to be recorded, when guest telemetry is disabled', async () => {
      vi.stubEnv('CYPRESS_DISABLE_GUEST_TELEMETRY', '1')

      fetchMock.mockImplementation((url: string) => {
        return Promise.resolve({
          // @ts-expect-error - a bare `vi.fn()` resolves `never`
          json: vi.fn().mockResolvedValue(url === CYPRESS_REMOTE_MANIFEST_URL ? { name: 'Cypress', version: '18.0.0' } : {}),
        })
      })

      const versionsDataSource = new VersionsDataSource(ctx)
      const versionInfo = await versionsDataSource.versionData()

      expect(versionInfo.latest.version).toBe('18.0.0')
      expect(fetchMock).toHaveBeenCalledWith(CYPRESS_REMOTE_MANIFEST_URL, {
        headers: { 'Content-Type': 'application/json', 'x-disable-guest-telemetry': 'true' },
      })

      expect(isDependencyInstalledByNameStub).not.toHaveBeenCalled()
    })
  })
})
