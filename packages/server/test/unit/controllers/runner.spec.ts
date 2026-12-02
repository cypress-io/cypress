import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import compression from 'compression'
import express from 'express'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import supertest from 'supertest'
import zlib from 'zlib'

const dist = await fs.mkdtemp(path.join(os.tmpdir(), 'runner-dist-'))

vi.mock('@packages/resolve-dist', () => {
  return { getPathToDist: () => dist }
})

const { runner } = await import('../../../lib/controllers/runner')

const bundle = `${'window.UnifiedRunner = { start () { return "runner started" } }\n'.repeat(200)}`
const binaryParser = (res, callback) => {
  const chunks: Buffer[] = []

  res.on('data', (chunk) => chunks.push(chunk))
  res.on('end', () => callback(null, Buffer.concat(chunks)))
}

describe('controllers/runner', () => {
  const app = express()

  app.use(compression())
  app.get('/__cypress/runner/*', (req, res) => runner.handle(req, res))

  beforeAll(async () => {
    await fs.writeFile(path.join(dist, 'cypress_runner.js'), bundle)
    await fs.writeFile(path.join(dist, 'cypress_runner.js.br'), zlib.brotliCompressSync(bundle))
    await fs.writeFile(path.join(dist, 'cypress_runner.js.gz'), zlib.gzipSync(bundle))
    await fs.writeFile(path.join(dist, 'cypress_cross_origin_runner.js'), bundle)
  })

  afterAll(async () => {
    await fs.rm(dist, { recursive: true, force: true })
  })

  it('serves the Brotli file when the browser accepts br', async () => {
    const res = await supertest(app).get('/__cypress/runner/cypress_runner.js')
    .set('Accept-Encoding', 'gzip, deflate, br, zstd')
    .buffer(true).parse(binaryParser)

    expect(res.status).toBe(200)
    expect(res.headers['content-encoding']).toBe('br')
    expect(res.headers['content-type']).toBe('application/javascript; charset=UTF-8')
    expect(res.headers['vary']).toContain('Accept-Encoding')
    expect(zlib.brotliDecompressSync(res.body).toString()).toBe(bundle)
  })

  it('serves the gzip file when the browser does not accept br', async () => {
    const res = await supertest(app).get('/__cypress/runner/cypress_runner.js')
    .set('Accept-Encoding', 'gzip, deflate')

    // superagent gunzips the body itself
    expect(res.headers['content-encoding']).toBe('gzip')
    expect(res.text).toBe(bundle)
  })

  it('serves the uncompressed file when the browser refuses both encodings', async () => {
    const res = await supertest(app).get('/__cypress/runner/cypress_runner.js')
    .set('Accept-Encoding', 'identity')

    expect(res.headers['content-encoding']).toBeUndefined()
    expect(res.text).toBe(bundle)
  })

  it('falls back to on-the-fly compression when there is no precompressed file', async () => {
    const res = await supertest(app).get('/__cypress/runner/cypress_cross_origin_runner.js')
    .set('Accept-Encoding', 'gzip')

    expect(res.headers['content-encoding']).toBe('gzip')
    expect(res.text).toBe(bundle)
  })

  it('answers a revalidation of the precompressed file with 304', async () => {
    const first = await supertest(app).get('/__cypress/runner/cypress_runner.js').set('Accept-Encoding', 'br')
    const res = await supertest(app).get('/__cypress/runner/cypress_runner.js')
    .set('Accept-Encoding', 'br')
    .set('If-None-Match', first.headers['etag'])

    expect(res.status).toBe(304)
  })
})
