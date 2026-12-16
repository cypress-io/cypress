import { describe, it, expect } from 'vitest'

describe('s3-api', () => {
  describe('hasOnlyStringValues', () => {
    const { hasOnlyStringValues } = require('../../binary/s3-api')

    it('returns true if object has only string values', () => {
      const o = {
        foo: 'bar',
        baz: 'baz',
      }

      expect(hasOnlyStringValues(o)).toBe(true)
    })

    it('returns false if object has non-string value', () => {
      const o = {
        foo: 'bar',
        baz: 42,
      }

      expect(hasOnlyStringValues(o)).toBe(false)
    })
  })

  describe('s3helpers.listS3Objects', () => {
    const { s3helpers } = require('../../binary/s3-api')

    const s3Returning = (result) => {
      return {
        listObjectsV2 (params, cb) {
          setImmediate(() => cb(null, result))
        },
      }
    }

    it('lists the sub-folders under the upload dir', async () => {
      const list = await s3helpers.listS3Objects('beta/binary/15.21.2/darwin-x64', 'bucket', s3Returning({
        CommonPrefixes: [{ Prefix: 'beta/binary/15.21.2/darwin-x64/v15-abc/' }],
      }))

      expect(list).toStrictEqual(['beta/binary/15.21.2/darwin-x64/v15-abc/'])
    })

    it('resolves an empty list when nothing was uploaded under the upload dir', async () => {
      const list = await s3helpers.listS3Objects('beta/binary/15.21.2/win32-x64', 'bucket', s3Returning({}))

      expect(list).toStrictEqual([])
    })
  })

  describe('s3helpers.findUserMetadata', () => {
    const { s3helpers } = require('../../binary/s3-api')

    const s3Answering = (err, data?) => {
      return {
        headObject (params, cb) {
          setImmediate(() => cb(err, data))
        },
      }
    }

    it('resolves the object\'s user metadata', async () => {
      const metadata = { checksum: 'a3f1c9e2', size: '209402916', commit: '455046b928c861d4457b2ec5426a51de1fda74fd' }

      expect(await s3helpers.findUserMetadata('cdn.cypress.io', 'desktop/16.5.1/darwin-arm64/cypress.zip', s3Answering(null, { Metadata: metadata }))).toStrictEqual(metadata)
    })

    it('resolves an empty object for an object without user metadata', async () => {
      expect(await s3helpers.findUserMetadata('cdn.cypress.io', 'desktop/16.5.1/darwin-arm64/cypress.zip', s3Answering(null, {}))).toStrictEqual({})
    })

    it('resolves null when the object does not exist', async () => {
      const err = Object.assign(new Error('UnknownError'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } })

      expect(await s3helpers.findUserMetadata('cdn.cypress.io', 'desktop/16.5.1/darwin-arm64/cypress.zip', s3Answering(err))).toBeNull()
    })

    it('rejects with the permissions it needs when access is denied', async () => {
      const err = Object.assign(new Error('UnknownError'), { name: 'Forbidden', $metadata: { httpStatusCode: 403 } })

      await expect(s3helpers.findUserMetadata('cdn.cypress.io', 'desktop/16.5.1/darwin-arm64/cypress.zip', s3Answering(err))).rejects.toThrow('Access denied checking cdn.cypress.io/desktop/16.5.1/darwin-arm64/cypress.zip. Telling an existing object from a missing one needs s3:GetObject on it and s3:ListBucket on cdn.cypress.io.')
    })

    it('rejects on any other error', async () => {
      const err = Object.assign(new Error('SlowDown'), { name: 'SlowDown', $metadata: { httpStatusCode: 503 } })

      await expect(s3helpers.findUserMetadata('cdn.cypress.io', 'desktop/16.5.1/darwin-arm64/cypress.zip', s3Answering(err))).rejects.toThrow('SlowDown')
    })
  })

  describe('s3helpers.copyS3', () => {
    const { s3helpers } = require('../../binary/s3-api')

    const recordingS3 = () => {
      const calls: any[] = []

      return {
        calls,
        async headObject (params) {
          calls.push({ head: params })

          return { Metadata: { checksum: 'a3f1c9e2', size: '209402916' }, CacheControl: 'no-cache', ContentType: 'application/zip' }
        },
        async copyObject (params) {
          calls.push(params)

          return {}
        },
      }
    }

    it('copies the source metadata by default', async () => {
      const s3 = recordingS3()

      await s3helpers.copyS3('beta/a.zip', 'desktop/a.zip', 'cdn.cypress.io', 'application/zip', 'public-read', s3)

      expect(s3.calls).toHaveLength(1)
      expect(s3.calls[0]).toMatchObject({ MetadataDirective: 'COPY' })
      expect(s3.calls[0]).not.toHaveProperty('Metadata')
    })

    it('adds to the source metadata and keeps its Cache-Control', async () => {
      const s3 = recordingS3()

      await s3helpers.copyS3('beta/a.zip', 'desktop/a.zip', 'cdn.cypress.io', 'application/zip', 'public-read', s3, { commit: '455046b928c861d4457b2ec5426a51de1fda74fd' })

      expect(s3.calls[0]).toEqual({ head: { Bucket: 'cdn.cypress.io', Key: 'beta/a.zip' } })
      expect(s3.calls[1]).toMatchObject({
        MetadataDirective: 'REPLACE',
        Metadata: { checksum: 'a3f1c9e2', size: '209402916', commit: '455046b928c861d4457b2ec5426a51de1fda74fd' },
        CacheControl: 'no-cache',
        ContentType: 'application/zip',
      })
    })
  })
})
