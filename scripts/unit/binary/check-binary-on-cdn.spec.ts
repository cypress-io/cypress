import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import crypto from 'crypto'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'

const { checkIfBinaryExistsOnCdn } = require('../../binary/check-binary-on-cdn')
const uploadUtils = require('../../binary/util/upload')

const sha512 = (body) => crypto.createHash('sha512').update(body).digest('hex')

describe('check-binary-on-cdn', () => {
  const zip = Buffer.from('PK\u0003\u0004 cypress linux-x64 binary')
  const tgz = Buffer.from('\u001f\u008b cypress npm package')
  let out
  let cdn

  const binaryUrl = 'https://cdn.cypress.io/beta/binary/16.4.0/linux-x64/develop-74ade5bf12fcbb67daf597dd38781936b6663417/cypress.zip'
  const npmUrl = 'https://cdn.cypress.io/beta/npm/16.4.0/linux-x64/develop-74ade5bf12fcbb67daf597dd38781936b6663417/cypress.tgz'

  const run = () => checkIfBinaryExistsOnCdn(['--version', '16.4.0', '--out', out])

  beforeEach(async () => {
    out = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'check-binary-on-cdn-')), 'cypress')
    cdn = {}

    vi.stubEnv('CIRCLECI', 'true')
    vi.stubEnv('CIRCLE_BRANCH', 'develop')
    vi.stubEnv('CIRCLE_SHA1', '74ade5bf12fcbb67daf597dd38781936b6663417')

    vi.spyOn(uploadUtils, 'getUploadNameByOsAndArch').mockReturnValue('linux-x64')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, { method } = {}) => {
      const file = cdn[url]

      if (!file) {
        return new Response(null, { status: 404 })
      }

      if (method === 'HEAD' && file.headError) {
        throw file.headError
      }

      if (method !== 'HEAD' && file.downloadError) {
        throw file.downloadError
      }

      return new Response(method === 'HEAD' ? null : file.served, {
        status: 200,
        headers: { 'x-amz-meta-checksum': file.checksum },
      })
    })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    await fs.remove(path.dirname(out))
  })

  it('downloads both artifacts and their url files when the CDN has both', async () => {
    cdn[binaryUrl] = { served: zip, checksum: sha512(zip) }
    cdn[npmUrl] = { served: tgz, checksum: sha512(tgz) }

    expect(await run()).toBe(true)

    expect(await fs.readFile(path.join(out, 'cypress.zip'))).toStrictEqual(zip)
    expect(await fs.readFile(path.join(out, 'cypress.tgz'))).toStrictEqual(tgz)
    expect(await fs.readJson(path.join(out, 'binary-url.json'))).toStrictEqual({ url: binaryUrl })
    expect(await fs.readJson(path.join(out, 'npm-package-url.json'))).toStrictEqual({ url: npmUrl })
    expect(await fs.readJson(path.join(out, 'binary-reuse.json'))).toStrictEqual({ reused: true })
  })

  it('downloads nothing when the CDN has only the binary', async () => {
    cdn[binaryUrl] = { served: zip, checksum: sha512(zip) }

    expect(await run()).toBe(false)

    expect(await fs.readdir(out)).toStrictEqual(['binary-reuse.json'])
    expect(await fs.readJson(path.join(out, 'binary-reuse.json'))).toStrictEqual({ reused: false })
  })

  it('writes binary-reuse.json when the CDN has neither', async () => {
    expect(await run()).toBe(false)

    expect(await fs.readdir(out)).toStrictEqual(['binary-reuse.json'])
  })

  it('falls back to building when a download does not match its recorded checksum', async () => {
    cdn[binaryUrl] = { served: zip, checksum: sha512(zip) }
    cdn[npmUrl] = { served: Buffer.from('\u001f\u008b truncated'), checksum: sha512(tgz) }

    expect(await run()).toBe(false)

    expect(await fs.readdir(out)).toStrictEqual(['binary-reuse.json'])
    expect(await fs.readJson(path.join(out, 'binary-reuse.json'))).toStrictEqual({ reused: false })
  })

  it('falls back to building when checking the CDN fails', async () => {
    cdn[binaryUrl] = { served: zip, checksum: sha512(zip) }
    cdn[npmUrl] = { served: tgz, checksum: sha512(tgz), headError: new TypeError('fetch failed') }

    expect(await run()).toBe(false)

    expect(await fs.readdir(out)).toStrictEqual(['binary-reuse.json'])
    expect(await fs.readJson(path.join(out, 'binary-reuse.json'))).toStrictEqual({ reused: false })
  })

  it('falls back to building when a download fails', async () => {
    cdn[binaryUrl] = { served: zip, checksum: sha512(zip) }
    cdn[npmUrl] = { served: tgz, checksum: sha512(tgz), downloadError: new TypeError('fetch failed') }

    expect(await run()).toBe(false)

    expect(await fs.readdir(out)).toStrictEqual(['binary-reuse.json'])
  })
})
