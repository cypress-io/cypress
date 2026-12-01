import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'module'

const requireCjs = createRequire(import.meta.url)
const sutPath = requireCjs.resolve('../../../gulp/tasks/gulpSyncValidations')
const fsExtraPath = requireCjs.resolve('fs-extra')

const VALIDATIONS_URL = 'https://api.cypress.io/cypress-app/validations'
const TYPES_URL = 'https://api.cypress.io/cypress-app/validations/types'

const VALIDATIONS_BODY = 'export const postRunRequest = { type: \'object\', required: [\'specs\'] }\n'
const TYPES_BODY = 'export interface PostRunRequest { specs: string[] }\n'
const BAD_GATEWAY_BODY = '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center></body></html>\n'
const UNAVAILABLE_BODY = '<html><head><title>503 Service Temporarily Unavailable</title></head><body><center><h1>503 Service Temporarily Unavailable</h1></center></body></html>\n'

describe('gulpSyncValidations', () => {
  describe('syncCloudValidations', () => {
    let writeFile: ReturnType<typeof vi.fn>
    let ensureDir: ReturnType<typeof vi.fn>
    let syncCloudValidations: () => Promise<void>

    const stubResponses = (responses: Record<string, Response>) => {
      vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(responses[url])))
    }

    beforeEach(() => {
      writeFile = vi.fn(() => Promise.resolve())
      ensureDir = vi.fn(() => Promise.resolve())

      delete requireCjs.cache[sutPath]
      // Safe because require() only reads `exports` from a cache entry
      requireCjs.cache[fsExtraPath] = { exports: { ensureDir, existsSync: () => false, promises: { writeFile } } } as unknown as NodeModule

      vi.stubEnv('CYPRESS_INTERNAL_ENV', 'production')

      ;({ syncCloudValidations } = requireCjs(sutPath))
    })

    afterEach(() => {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
      delete requireCjs.cache[sutPath]
      delete requireCjs.cache[fsExtraPath]
    })

    it('writes both files when both responses are ok', async () => {
      stubResponses({
        [VALIDATIONS_URL]: new Response(VALIDATIONS_BODY, { status: 200 }),
        [TYPES_URL]: new Response(TYPES_BODY, { status: 200 }),
      })

      await syncCloudValidations()

      expect(writeFile).toHaveBeenCalledTimes(2)
      expect(writeFile).toHaveBeenCalledWith(expect.stringMatching(/cloudValidations\.js$/), VALIDATIONS_BODY)
      expect(writeFile).toHaveBeenCalledWith(expect.stringMatching(/cloudValidations\.d\.ts$/), TYPES_BODY)
    })

    it('writes neither file when both responses are errors', async () => {
      stubResponses({
        [VALIDATIONS_URL]: new Response(UNAVAILABLE_BODY, { status: 503, statusText: 'Service Unavailable' }),
        [TYPES_URL]: new Response(UNAVAILABLE_BODY, { status: 503, statusText: 'Service Unavailable' }),
      })

      await expect(syncCloudValidations()).rejects.toThrow('503 Service Unavailable')

      expect(ensureDir).not.toHaveBeenCalled()
      expect(writeFile).not.toHaveBeenCalled()
    })

    it('writes neither file when only the validations response is an error', async () => {
      stubResponses({
        [VALIDATIONS_URL]: new Response(BAD_GATEWAY_BODY, { status: 502, statusText: 'Bad Gateway' }),
        [TYPES_URL]: new Response(TYPES_BODY, { status: 200 }),
      })

      await expect(syncCloudValidations()).rejects.toThrow(`Failed to download ${VALIDATIONS_URL}: 502 Bad Gateway`)

      expect(writeFile).not.toHaveBeenCalled()
    })

    it('writes neither file when only the types response is an error', async () => {
      stubResponses({
        [VALIDATIONS_URL]: new Response(VALIDATIONS_BODY, { status: 200 }),
        [TYPES_URL]: Response.json({ error: 'Internal Server Error' }, { status: 500, statusText: 'Internal Server Error' }),
      })

      await expect(syncCloudValidations()).rejects.toThrow(`Failed to download ${TYPES_URL}: 500 Internal Server Error`)

      expect(writeFile).not.toHaveBeenCalled()
    })

    it('names the URL and the reason when the request itself fails', async () => {
      const cause = Object.assign(new Error(`connect ECONNREFUSED 127.0.0.1:443`), { code: 'ECONNREFUSED' })

      vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('fetch failed', { cause }))))

      await expect(syncCloudValidations()).rejects.toThrow(/request to https:\/\/api\.cypress\.io\/cypress-app\/validations(\/types)? failed, reason: connect ECONNREFUSED/)

      expect(writeFile).not.toHaveBeenCalled()
    })
  })
})
