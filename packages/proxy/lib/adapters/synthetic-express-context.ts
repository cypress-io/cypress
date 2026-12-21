import { IncomingMessage } from 'http'
import { Socket } from 'net'
import { Readable, Writable } from 'stream'
import qs from 'qs'
import type { CookieOptions } from 'express'
import type { HttpHeaders, HttpRequest, HttpResponse } from '@packages/network-interception'
import type {
  CypressHeaderValue,
  CypressIncomingRequest,
  CypressOutgoingResponseLike,
} from '../types'

type HeaderValue = CypressHeaderValue

function normalizeHeaderName (name: string): string {
  return name.toLowerCase()
}

/**
 * Node lowercases IncomingMessage header keys; legacy proxy middleware looks
 * them up that way (cookie, content-encoding, content-type, set-cookie, …).
 * CDP Fetch preserves the browser's original casing, so normalize here when
 * synthesizing Express-like req/incomingRes objects. Values for the same
 * lowercased key are concatenated (Set-Cookie must not drop siblings).
 */
function lowercaseHeaders (headers: HttpHeaders): HttpHeaders {
  return Object.entries(headers).reduce<HttpHeaders>((memo, [name, value]) => {
    if (typeof value === 'undefined') {
      return memo
    }

    const key = normalizeHeaderName(name)
    const existing = memo[key]

    if (existing) {
      memo[key] = ([] as string[]).concat(existing, value)
    } else {
      memo[key] = value
    }

    return memo
  }, {})
}

function parseCookieHeader (header?: string | string[]): Record<string, string> {
  const raw = Array.isArray(header) ? header.join('; ') : header

  if (!raw) {
    return {}
  }

  return raw.split(';').reduce<Record<string, string>>((memo, part) => {
    const [name, ...value] = part.trim().split('=')

    if (name) {
      const rawValue = value.join('=') || ''

      try {
        memo[name] = decodeURIComponent(rawValue)
      } catch {
        memo[name] = rawValue
      }
    }

    return memo
  }, {})
}

/**
 * `?filter=a&filter=b&page[size]=10` becomes `{ filter: ['a', 'b'], page: { size: '10' } }`,
 * which is what Express's default query parser gives the MITM path.
 */
function parseUrlQuery (url: string): qs.ParsedQs {
  try {
    return qs.parse(new URL(url, 'http://127.0.0.1').search, { ignoreQueryPrefix: true, plainObjects: true })
  } catch {
    return {}
  }
}

function serializeCookie (name: string, value: string, options: CookieOptions = {}): string {
  const parts = [`${name}=${encodeURIComponent(value)}`]
  const path = options.path == null ? '/' : options.path

  parts.push(`Path=${path}`)

  if (options.domain) {
    parts.push(`Domain=${options.domain}`)
  }

  if (options.maxAge != null) {
    const maxAgeMs = Number(options.maxAge)

    if (!Number.isNaN(maxAgeMs)) {
      parts.push(`Max-Age=${Math.floor(maxAgeMs / 1000)}`)
      parts.push(`Expires=${new Date(Date.now() + maxAgeMs).toUTCString()}`)
    }
  } else if (options.expires) {
    parts.push(`Expires=${options.expires.toUTCString()}`)
  }

  if (options.httpOnly) {
    parts.push('HttpOnly')
  }

  if (options.secure) {
    parts.push('Secure')
  }

  if (options.sameSite) {
    parts.push(`SameSite=${options.sameSite === true ? 'Strict' : options.sameSite}`)
  }

  return parts.join('; ')
}

export function createRequestBodyStream (body?: string | Buffer): Readable {
  if (typeof body === 'undefined') {
    return Readable.from([])
  }

  return Readable.from([body])
}

export type SyntheticCypressResponse = CypressOutgoingResponseLike & {
  getCapturedBody (): Buffer
  getCapturedHeaders (): HttpHeaders
  getCapturedStatusCode (): number
}

export type SyntheticExpressContext = {
  req: CypressIncomingRequest
  res: SyntheticCypressResponse
}

class SyntheticResponse extends Writable {
  private readonly kOutHeaders = Symbol('kOutHeaders')
  isInitial: null | boolean = null
  // null = undecided. SetInjectionLevel skips its determination for any
  // non-null value, so defaulting to false silently disables injection for
  // every synthetic response.
  wantsInjection: CypressOutgoingResponseLike['wantsInjection'] = null
  wantsSecurityRemoved: null | boolean = null
  body?: string | Readable
  statusCode = 200
  statusMessage = ''
  headersSent = false

  private readonly headers: Record<string, { name: string, value: HeaderValue }> = {}
  private readonly chunks: Buffer[] = []

  constructor () {
    super()
    Object.defineProperty(this, this.kOutHeaders, {
      value: Object.create(null),
      writable: true,
    })
  }

  _write (chunk: any, _encoding: BufferEncoding, callback: (error?: Error | null) => void) {
    this.headersSent = true
    this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    callback()
  }

  set (nameOrHeaders: string | Record<string, HeaderValue>, value?: HeaderValue) {
    if (typeof nameOrHeaders === 'string') {
      this.setHeader(nameOrHeaders, value!)

      return this
    }

    Object.entries(nameOrHeaders).forEach(([name, headerValue]) => {
      this.setHeader(name, headerValue)
    })

    return this
  }

  status (statusCode: number) {
    this.statusCode = statusCode

    return this
  }

  redirect (statusOrUrl: number | string, maybeUrl?: string) {
    const statusCode = typeof statusOrUrl === 'number' ? statusOrUrl : 302
    const url = typeof statusOrUrl === 'number' ? maybeUrl! : statusOrUrl

    this.status(statusCode)
    this.setHeader('Location', url)
    this.end()

    return this
  }

  cookie (name: string, value: string, options?: CookieOptions) {
    const serialized = serializeCookie(name, value, options)
    const existing = this.getHeader('Set-Cookie')

    this.setHeader('Set-Cookie', existing ? ([] as string[]).concat(existing as any, serialized) : serialized)

    return this
  }

  writeHead (statusCode: number, headers?: Record<string, HeaderValue>) {
    this.status(statusCode)

    if (headers) {
      this.set(headers)
    }

    return this
  }

  setHeader (name: string, value: HeaderValue) {
    if (typeof value === 'undefined') {
      this.removeHeader(name)

      return this
    }

    this.headers[normalizeHeaderName(name)] = { name, value }

    return this
  }

  append (name: string, value: HeaderValue) {
    const existing = this.getHeader(name)

    this.setHeader(name, existing ? ([] as string[]).concat(existing as any, value as any) : value)

    return this
  }

  getHeader (name: string) {
    return this.headers[normalizeHeaderName(name)]?.value
  }

  getHeaders () {
    return Object.entries(this.headers).reduce<Record<string, HeaderValue>>((memo, [name, { value }]) => {
      memo[name] = value

      return memo
    }, {})
  }

  getHeaderNames () {
    return Object.keys(this.headers)
  }

  removeHeader (name: string) {
    delete this.headers[normalizeHeaderName(name)]
  }

  end (chunk?: any, encoding?: BufferEncoding | (() => void), cb?: () => void): this {
    this.headersSent = true

    return super.end(chunk, encoding as BufferEncoding, cb)
  }

  getCapturedBody (): Buffer {
    return Buffer.concat(this.chunks)
  }

  getCapturedHeaders (): HttpHeaders {
    return Object.values(this.headers).reduce<HttpHeaders>((memo, { name, value }) => {
      memo[name] = Array.isArray(value) ? value.map(String) : String(value)

      return memo
    }, {})
  }

  getCapturedStatusCode (): number {
    return this.statusCode
  }
}

export function createSyntheticIncomingResponse (response: HttpResponse): IncomingMessage {
  const incomingRes = new IncomingMessage(new Socket())

  incomingRes.statusCode = response.statusCode ?? 200
  incomingRes.statusMessage = response.statusMessage ?? ''
  // Match Node IncomingMessage: response middleware looks up content-encoding,
  // content-type, set-cookie, etc. with lowercase keys.
  incomingRes.headers = lowercaseHeaders(response.headers ?? {})
  // The browser negotiates the protocol with the origin directly, so there is no
  // httpVersion to report. Node already leaves it null on an unparsed IncomingMessage.

  return incomingRes
}

/**
 * Reproduces what a browser-canceled request leaves behind on the MITM path,
 * where the proxy socket dies: `req` destroyed and `res` closed. The legacy
 * pipeline keys its cancellation handling on exactly those two signals
 * (CorrelateBrowserPreRequest's `close` listener, and the `res.destroyed`
 * check after the request stage), so nothing else has to know this transport
 * has no socket to close.
 */
export function abortSyntheticExpressContext ({ req, res }: SyntheticExpressContext): void {
  if (res.destroyed) {
    return
  }

  req.destroy()
  res.destroy()
}

export function createSyntheticExpressContext (request: HttpRequest): SyntheticExpressContext {
  const req = createRequestBodyStream(request.body) as CypressIncomingRequest
  const headers = lowercaseHeaders(request.headers ?? {})

  req.method = request.method ?? 'GET'
  req.headers = headers
  req.cookies = parseCookieHeader(headers.cookie)
  req.proxiedUrl = request.url
  req.originalUrl = request.url
  req.url = request.url
  req.body = request.body
  req.requestId = request.id
  req.resourceType = request.resourceType
  req.isAUTFrame = false
  req.isFromExtraTarget = false
  req.isSyncRequest = false
  // cy.intercept's request message picks `query` off this req (SERIALIZABLE_REQ_PROPS).
  // Express provides it on the MITM path; without it the driver-side merge re-derives
  // it and falsely flags the request as modified.
  req.query = parseUrlQuery(request.url)
  // httpVersion is deliberately left unset. There is no browser→proxy hop to report
  // here, and the protocol the browser negotiates with the origin is not knowable
  // while the request is paused.

  return {
    req,
    res: new SyntheticResponse(),
  }
}
