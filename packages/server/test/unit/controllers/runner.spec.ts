import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import compression from 'compression'
import express from 'express'
import fs from 'fs/promises'
import http from 'http'
import os from 'os'
import path from 'path'
import zlib from 'zlib'

const dist = await fs.mkdtemp(path.join(os.tmpdir(), 'runner-dist-'))

vi.mock('@packages/resolve-dist', () => {
  return { getPathToDist: () => dist }
})

const { runner } = await import('../../../lib/controllers/runner')

const bundle = 'window.UnifiedRunner = { start () { return "runner started" } }\n'.repeat(200)
const styles = '.reporter { display: flex; flex-direction: column; }\n'.repeat(200)

interface RawResponse {
  status: number
  headers: http.IncomingHttpHeaders
  body: Buffer
}

describe('controllers/runner', () => {
  let server: http.Server

  // Uses `http` rather than a client that decodes the body, so each test sees
  // the bytes the browser receives.
  const request = (file: string, headers: Record<string, string> = {}, method = 'GET') => {
    const address = server.address()

    if (!address || typeof address === 'string') {
      throw new Error(`Expected the server to listen on a TCP port, got ${address}`)
    }

    return new Promise<RawResponse>((resolve, reject) => {
      http.request({ port: address.port, path: `/__cypress/runner/${file}`, method, headers }, (res) => {
        const chunks: Buffer[] = []

        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }))
      }).on('error', reject).end()
    })
  }

  beforeAll(async () => {
    await fs.writeFile(path.join(dist, 'cypress_runner.js'), bundle)
    await fs.writeFile(path.join(dist, 'cypress_runner.js.br'), zlib.brotliCompressSync(bundle))
    await fs.writeFile(path.join(dist, 'cypress_runner.js.gz'), zlib.gzipSync(bundle))
    await fs.writeFile(path.join(dist, 'cypress_runner.css'), styles)
    await fs.writeFile(path.join(dist, 'cypress_runner.css.br'), zlib.brotliCompressSync(styles))
    // Without siblings, as a development build leaves it
    await fs.writeFile(path.join(dist, 'cypress_cross_origin_runner.js'), bundle)
    await fs.writeFile(path.join(dist, 'favicon.ico'), Buffer.from([0, 0, 1, 0]))

    const app = express()

    // Puts the compression middleware in front of the route, as server-base
    // does, so a test fails if it compresses a precompressed response again.
    app.use(compression())
    app.get('/__cypress/runner/*', (req, res) => runner.handle(req, res))

    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
  })

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve))
    await fs.rm(dist, { recursive: true, force: true })
  })

  it('serves the Brotli file when the browser accepts br', async () => {
    const res = await request('cypress_runner.js', { 'Accept-Encoding': 'gzip, deflate, br, zstd' })

    expect(res.status).toBe(200)
    expect(res.headers['content-encoding']).toBe('br')
    expect(res.headers['content-type']).toBe('application/javascript; charset=UTF-8')
    expect(res.headers['vary']).toBe('Accept-Encoding')
    expect(Number(res.headers['content-length'])).toBe(res.body.length)
    expect(zlib.brotliDecompressSync(res.body).toString()).toBe(bundle)
  })

  it('serves the gzip file when the browser does not accept br', async () => {
    const res = await request('cypress_runner.js', { 'Accept-Encoding': 'gzip, deflate' })

    expect(res.headers['content-encoding']).toBe('gzip')
    expect(res.headers['content-type']).toBe('application/javascript; charset=UTF-8')
    expect(res.headers['vary']).toBe('Accept-Encoding')
    expect(zlib.gunzipSync(res.body).toString()).toBe(bundle)
  })

  it('serves the uncompressed file when the request has no Accept-Encoding', async () => {
    const res = await request('cypress_runner.js')

    expect(res.status).toBe(200)
    expect(res.headers['content-encoding']).toBeUndefined()
    expect(res.headers['content-type']).toBe('application/javascript; charset=UTF-8')
    expect(res.headers['vary']).toBe('Accept-Encoding')
    expect(res.body.toString()).toBe(bundle)
  })

  it('serves the uncompressed file when the browser accepts only identity', async () => {
    const res = await request('cypress_runner.js', { 'Accept-Encoding': 'identity' })

    expect(res.headers['content-encoding']).toBeUndefined()
    expect(res.body.toString()).toBe(bundle)
  })

  it('serves the Brotli file for CSS', async () => {
    const res = await request('cypress_runner.css', { 'Accept-Encoding': 'gzip, deflate, br, zstd' })

    expect(res.headers['content-encoding']).toBe('br')
    expect(res.headers['content-type']).toBe('text/css; charset=UTF-8')
    expect(zlib.brotliDecompressSync(res.body).toString()).toBe(styles)
  })

  it('leaves the middleware to compress a file whose sibling for that encoding is missing', async () => {
    const res = await request('cypress_runner.css', { 'Accept-Encoding': 'gzip' })

    expect(res.headers['content-encoding']).toBe('gzip')
    expect(res.headers['content-type']).toBe('text/css; charset=UTF-8')
    expect(zlib.gunzipSync(res.body).toString()).toBe(styles)
  })

  it('leaves the middleware to compress a file that a development build left without siblings', async () => {
    const res = await request('cypress_cross_origin_runner.js', { 'Accept-Encoding': 'gzip, deflate, br, zstd' })

    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe('application/javascript; charset=UTF-8')
    expect(zlib.brotliDecompressSync(res.body).toString()).toBe(bundle)
  })

  it('serves other files as they are', async () => {
    const res = await request('favicon.ico', { 'Accept-Encoding': 'gzip, deflate, br, zstd' })

    expect(res.status).toBe(200)
    expect(res.headers['content-encoding']).toBeUndefined()
    expect(res.body).toEqual(Buffer.from([0, 0, 1, 0]))
  })

  it('answers HEAD for the Brotli file with its headers and no body', async () => {
    const brotli = await fs.readFile(path.join(dist, 'cypress_runner.js.br'))
    const res = await request('cypress_runner.js', { 'Accept-Encoding': 'br' }, 'HEAD')

    expect(res.status).toBe(200)
    expect(res.headers['content-encoding']).toBe('br')
    expect(Number(res.headers['content-length'])).toBe(brotli.length)
    expect(res.body.length).toBe(0)
  })

  it('gives each encoding its own ETag and answers a revalidation with 304', async () => {
    const brotli = await request('cypress_runner.js', { 'Accept-Encoding': 'br' })
    const gzip = await request('cypress_runner.js', { 'Accept-Encoding': 'gzip' })
    const revalidated = await request('cypress_runner.js', { 'Accept-Encoding': 'br', 'If-None-Match': String(brotli.headers['etag']) })

    expect(brotli.headers['etag']).not.toBe(gzip.headers['etag'])
    expect(revalidated.status).toBe(304)
  })

  it('refuses a path that escapes the runner dist, even when it has a sibling', async () => {
    const outside = path.join(path.dirname(dist), `${path.basename(dist)}-outside.js`)

    await fs.writeFile(`${outside}.br`, zlib.brotliCompressSync(bundle))

    try {
      const res = await request(`..%2F${path.basename(outside)}`, { 'Accept-Encoding': 'br' })

      expect(res.status).toBe(403)
      expect(res.headers['content-encoding']).toBeUndefined()
    } finally {
      await fs.rm(`${outside}.br`, { force: true })
    }
  })
})
