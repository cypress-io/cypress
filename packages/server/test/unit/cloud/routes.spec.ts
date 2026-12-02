import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'

const processEnv = process.env

describe('lib/cloud/routes', () => {
  const routes = async () => {
    vi.resetModules()

    return import('../../../lib/cloud/routes')
  }

  // A plain-object env keeps `undefined` as-is; the real process.env would coerce it to 'undefined'
  beforeEach(() => {
    process.env = { ...processEnv }
    delete process.env.CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM
  })

  afterEach(() => {
    process.env = processEnv
  })

  describe('api routes', () => {
    let apiRoutes: Awaited<ReturnType<typeof routes>>['apiRoutes']

    beforeAll(async () => {
      apiRoutes = (await routes()).apiRoutes
    })

    it('api', () => {
      expect(apiRoutes.api()).toBe('http://localhost:1234/')
    })

    it('auth', () => {
      expect(apiRoutes.auth()).toBe('http://localhost:1234/auth')
    })

    it('ping', () => {
      expect(apiRoutes.ping()).toBe('http://localhost:1234/ping')
    })

    it('runs', () => {
      expect(apiRoutes.runs()).toBe('http://localhost:1234/runs')
    })

    it('instances', () => {
      expect(apiRoutes.instances(123)).toBe('http://localhost:1234/runs/123/instances')
    })

    it('instanceTests', () => {
      expect(apiRoutes.instanceTests(123)).toBe('http://localhost:1234/instances/123/tests')
    })

    it('instanceResults', () => {
      expect(apiRoutes.instanceResults(123)).toBe('http://localhost:1234/instances/123/results')
    })

    it('exceptions', () => {
      expect(apiRoutes.exceptions()).toBe('http://localhost:1234/exceptions')
    })
  })

  describe('makeRoutes', () => {
    const runId = '0d4f2c8e-5b7a-4e1f-9a3c-6b2d8e4f1a7c'

    it('replaces the path of the base URL', async () => {
      const built = (await routes()).makeRoutes('https://cypress-cloud.example.com/cloud-api')

      expect(built.api()).toBe('https://cypress-cloud.example.com/cloud-api')
      expect(built.instances(runId)).toBe(`https://cypress-cloud.example.com/runs/${runId}/instances`)
    })

    it('adds query objects to the route', async () => {
      const built = (await routes()).makeRoutes('https://api.cypress.io/')

      expect(built.instances(runId, { attempt: 2 })).toBe(`https://api.cypress.io/runs/${runId}/instances?attempt=2`)
      expect(built.runs({ platform: 'linux' }, { platform: 'darwin', arch: 'arm64' })).toBe('https://api.cypress.io/runs?platform=darwin&arch=arm64')
      expect(built.runs({ ciBuildId: null })).toBe('https://api.cypress.io/runs?ciBuildId=')
    })
  })

  describe('api url', () => {
    let oldCypressInternalEnv

    beforeEach(() => {
      oldCypressInternalEnv = process.env.CYPRESS_INTERNAL_ENV
    })

    afterEach(() => {
      if (oldCypressInternalEnv) {
        process.env.CYPRESS_INTERNAL_ENV = oldCypressInternalEnv
      } else {
        delete process.env.CYPRESS_INTERNAL_ENV
      }
    })

    it('supports development environment', async () => {
      process.env.CYPRESS_INTERNAL_ENV = 'development'

      expect((await routes()).apiRoutes.api()).toBe('http://localhost:1234/')
    })

    it.each([0, 1, 2, 3, 4, 5])('targets the API in development workspace %s', async (workspace) => {
      process.env.CYPRESS_INTERNAL_ENV = 'development'
      delete process.env.CYPRESS_CONFIG_ENV
      process.env.CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM = String(workspace)

      const loaded = await routes()

      expect(loaded.apiUrl).toBe(`http://localhost:${workspace * 10000 + 1234}/`)
      expect(loaded.apiRoutes.instances(123)).toBe(`http://localhost:${workspace * 10000 + 1234}/runs/123/instances`)
    })

    it('uses the workspace when development is selected by default', async () => {
      delete process.env.CYPRESS_CONFIG_ENV
      delete process.env.CYPRESS_INTERNAL_ENV
      process.env.CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM = '4'

      expect((await routes()).apiUrl).toBe('http://localhost:41234/')
    })

    it.each(['production', 'staging', 'test'])('ignores the workspace when CYPRESS_CONFIG_ENV selects %s', async (environment) => {
      process.env.CYPRESS_INTERNAL_ENV = 'development'
      process.env.CYPRESS_CONFIG_ENV = environment
      process.env.CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM = 'invalid'

      const expected = {
        production: 'https://api.cypress.io/',
        staging: 'https://api-staging.cypress.io/',
        test: 'http://localhost:1234/',
      }

      expect((await routes()).apiUrl).toBe(expected[environment])
    })

    it.each(['', '6', '7'])('rejects an invalid workspace %j in development', async (workspace) => {
      process.env.CYPRESS_INTERNAL_ENV = 'development'
      delete process.env.CYPRESS_CONFIG_ENV
      process.env.CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM = workspace

      await expect(routes()).rejects.toThrow('CYPRESS_INTERNAL_CLOUD_WORKSPACE_NUM must be an integer from 0 to 5')
    })

    it('supports staging environment', async () => {
      process.env['CYPRESS_INTERNAL_ENV'] = 'staging'

      expect((await routes()).apiRoutes.api()).toBe('https://api-staging.cypress.io/')
    })

    it('supports production environment', async () => {
      process.env.CYPRESS_INTERNAL_ENV = 'production'

      expect((await routes()).apiRoutes.api()).toBe('https://api.cypress.io/')
    })

    it('supports test environment', async () => {
      ;(process.env as Record<string, string | undefined>)['CYPRESS_INTERNAL_ENV'] = 'test'

      expect((await routes()).apiRoutes.api()).toBe('http://localhost:1234/')
    })

    it('defaults to development', async () => {
      process.env.CYPRESS_CONFIG_ENV = undefined
      process.env.CYPRESS_INTERNAL_ENV = undefined

      expect((await routes()).apiRoutes.api()).toBe('http://localhost:1234/')
    })

    it('honors CYPRESS_CONFIG_ENV', async () => {
      process.env.CYPRESS_CONFIG_ENV = 'staging'

      ;(process.env as Record<string, string | undefined>)['CYPRESS_INTERNAL_ENV'] = 'test'

      expect((await routes()).apiRoutes.api()).toBe('https://api-staging.cypress.io/')
    })
  })
})
