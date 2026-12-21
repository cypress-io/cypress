import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { createRequire } from 'module'

const requireCjs = createRequire(import.meta.url)
const sutPath = requireCjs.resolve('../../../gulp/tasks/gulpMakePackage')
const inquirerPath = requireCjs.resolve('inquirer')

describe('gulpMakePackage', () => {
  describe('packageName validation', () => {
    let validate: (val: string) => true | string

    beforeAll(async () => {
      const prompt = vi.fn<(...args: any[]) => Promise<never>>(() => Promise.reject(new Error('stop after prompting')))

      delete requireCjs.cache[sutPath]
      // Safe because require() only reads `exports` from a cache entry
      requireCjs.cache[inquirerPath] = { exports: { prompt } } as NodeModule

      const { makePackage } = requireCjs(sutPath)

      const err = await makePackage().catch((e: Error) => e)

      expect(err).toHaveProperty('message', 'stop after prompting')

      validate = prompt.mock.calls[0][0].find(({ name }) => name === 'packageName').validate
    })

    afterAll(() => {
      delete requireCjs.cache[sutPath]
      delete requireCjs.cache[inquirerPath]
    })

    it('accepts valid package names', () => {
      for (const name of ['release-notes', 'source-maps', 'http2-proxy', 'es6']) {
        expect(validate(name), name).toBe(true)
      }
    })

    it('rejects names that break the naming rule', () => {
      const invalidNames = [
        '', 'my package', 'my package!', 'my_package', 'my.package', 'scope/name', '@@@a',
        'ABC', 'MyPackage', 'my-Package',
        '1-', '8-ball', '-package', '-',
        'my-', 'my--package',
      ]

      for (const name of invalidNames) {
        expect(validate(name), name).toBeTypeOf('string')
        expect(validate(name), name).toContain('lowercase letters, digits and single hyphens')
      }
    })

    it('rejects the name of an existing package', () => {
      for (const name of ['server', 'ts', 'telemetry']) {
        expect(validate(name), name).toBe(`packages/${name} already exists. Choose a different name.`)
      }
    })
  })
})
