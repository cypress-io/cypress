import { isDeepStrictEqual } from 'util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Mock, MockInstance } from 'vitest'
import { Readable } from 'stream'
import type { Protocol } from 'devtools-protocol'
import { HttpIntercept } from '@packages/network-interception'
import { digestBody } from '../../../lib/browsers/cdp-protocol/body-digest'
import { createCdpFetchCodec } from '../../../lib/browsers/cdp-protocol/cdp-fetch-codec'
import { CdpFetchTransport } from '../../../lib/browsers/cdp-protocol/cdp-fetch-transport'
import { BODY_READ_CHUNK_BYTES } from '../../../lib/browsers/cdp-protocol/read-response-body'
import type { CdpFetchTransportRequest } from '../../../lib/browsers/cdp-protocol/cdp-fetch-transport'
import type { ChromeStoreCookie } from '../../../lib/browsers/cdp-protocol/cdp-set-cookie-sync'
import { CdpBodyCapture } from '../../../lib/browsers/cdp-protocol/cdp-body-capture'
import { toNetworkError } from '../../../lib/browsers/cdp-protocol/cdp-network-error'
import { shouldStreamResponseBody } from '../../../lib/browsers/cdp-protocol/should-stream-response-body'
import { getMetadataHeaderValue } from '../../../lib/browsers/constants'

function createPausedRequest (options: {
  requestId: string
  networkId?: string
  url?: string
  resourceType?: Protocol.Network.ResourceType
  responseStatusCode?: number
  responseStatusText?: string
  responseErrorReason?: Protocol.Network.ErrorReason
  requestHeaders?: Protocol.Network.Headers
}): Protocol.Fetch.RequestPausedEvent {
  return {
    requestId: options.requestId,
    networkId: options.networkId,
    frameId: 'frame-1',
    resourceType: options.resourceType ?? 'Document',
    request: {
      url: options.url ?? 'https://example.test/',
      method: 'GET',
      headers: options.requestHeaders ?? {},
    },
    responseStatusCode: options.responseStatusCode,
    responseStatusText: options.responseStatusText,
    responseErrorReason: options.responseErrorReason,
  } as Protocol.Fetch.RequestPausedEvent
}

const requestPolicyFields: Pick<CdpFetchTransportRequest, 'initialPriority' | 'referrerPolicy'> = {
  initialPriority: 'High',
  referrerPolicy: 'strict-origin-when-cross-origin',
}

const anyArg = Symbol('anyArg')

// expected arguments match a prefix of the call, so trailing arguments (e.g. a sessionId) are ignored
function argsMatch (args: unknown[], expected: unknown[]) {
  return expected.length <= args.length && expected.every((value, i) => value === anyArg || isDeepStrictEqual(args[i], value))
}

const callsMatching = (mock: MockInstance, expected: unknown[]) => mock.mock.calls.filter((call) => argsMatch(call, expected))

const expectCalledWith = (mock: MockInstance, ...expected: unknown[]) => {
  expect(callsMatching(mock, expected), `calls matching ${String(expected[0])}`).not.toHaveLength(0)
}

const expectNotCalledWith = (mock: MockInstance, ...expected: unknown[]) => {
  expect(callsMatching(mock, expected), `calls matching ${String(expected[0])}`).toHaveLength(0)
}

const expectCalledOnceWith = (mock: MockInstance, ...expected: unknown[]) => {
  expect(mock).toHaveBeenCalledOnce()
  expectCalledWith(mock, ...expected)
}

type SendRule = { args: unknown[], respond: () => unknown }

// Every client a test creates, so afterEach can check what each was sent.
const createdClients: Array<{ send: Mock }> = []

// Chrome rejects a Fetch.continueResponse that overrides the status without
// the headers, or the headers without the status ("Cannot override only
// status or headers, both should be provided"). The fake client answers every
// command, so this finds the ones Chrome would have refused.
function continueResponsesChromeRejects (send: Mock) {
  return callsMatching(send, ['Fetch.continueResponse']).filter(([, params]) => {
    const { responseCode, responseHeaders, binaryResponseHeaders } = params

    return (responseCode !== undefined) !== (responseHeaders !== undefined || binaryResponseHeaders !== undefined)
  })
}

function createClient () {
  const rules: SendRule[] = []

  // the most specific matching rule answers; among equally specific rules the latest one wins
  const send = vi.fn((...args: unknown[]) => {
    const rule = rules.filter((candidate) => argsMatch(args, candidate.args)).sort((a, b) => a.args.length - b.args.length).at(-1)

    return rule ? rule.respond() : Promise.resolve({})
  })

  const sendWithArgs = (...args: unknown[]) => {
    const define = (respond: () => unknown) => {
      rules.push({ args, respond })
    }

    return {
      resolves: (value: unknown) => define(() => Promise.resolve(value)),
      rejects: (error: Error) => define(() => Promise.reject(error)),
      returns: (value: unknown) => define(() => value),
      callsFake: (respond: () => unknown) => define(respond),
    }
  }

  // resolveResponse eagerly fetches the body for every response pause;
  // give it a decodable default so tests that don't care about body content
  // don't have to stub it themselves
  sendWithArgs('Fetch.getResponseBody').resolves({ body: '', base64Encoded: false })

  createdClients.push({ send })

  return {
    send,
    sendWithArgs,
    clearSendRules: () => {
      rules.length = 0
    },
    on: vi.fn(),
    off: vi.fn(),
  }
}

function handlersFor (client: ReturnType<typeof createClient>, event: string) {
  return client.on.mock.calls.filter((call) => call[0] === event).map((call) => call[1])
}

// CDPNetworkExtraInfo (the Network.* extraInfo correlation) has its own spec;
// the transport is tested against a stub of its interface.
function createNetworkExtraInfo () {
  return {
    start: vi.fn(),
    stop: vi.fn(),
    flush: vi.fn(),
    clear: vi.fn(),
    responseExtraInfo: vi.fn(async (): Promise<Partial<Protocol.Network.ResponseReceivedExtraInfoEvent> | undefined> => undefined),
  }
}

function createTransport (client: ReturnType<typeof createClient>, options: {
  httpIntercept?: HttpIntercept<any, any>
  isAUTFrame?: (frameId: string) => Promise<boolean>
  isFromExtraTarget?: boolean
  addPendingUrlWithoutPreRequest?: (url: string) => void
  onRequestCanceled?: (requestId: string) => void
  shouldStreamBody?: (event: Protocol.Fetch.RequestPausedEvent, context: { hasMatchingRoute: boolean, isSyncRequest: boolean }) => boolean
  shouldCaptureBody?: () => boolean
  readBodyInChunks?: (event: Protocol.Fetch.RequestPausedEvent) => boolean
  bodyCapture?: CdpBodyCapture
} = {}) {
  const networkExtraInfo = createNetworkExtraInfo()
  const bodyCapture = options.bodyCapture ?? new CdpBodyCapture(client as any)
  // JS rewriting is assumed on and the route match is threaded straight
  // through from the pause's own hadMatchingRoutes (nothing in this fake
  // pipeline sets it unless a test's middleware does, so it defaults to
  // false) — mirrors network-runtime's real composition instead of the
  // retired always-true stand-in.
  const defaultShouldStreamBody = (event: Protocol.Fetch.RequestPausedEvent, { hasMatchingRoute }: { hasMatchingRoute: boolean }): boolean => {
    return shouldStreamResponseBody(event, { modifyObstructiveCode: true, hasMatchingRoute: () => hasMatchingRoute })
  }
  const transport = new CdpFetchTransport(client as any, options.httpIntercept, {
    isAUTFrame: options.isAUTFrame,
    isFromExtraTarget: options.isFromExtraTarget,
    addPendingUrlWithoutPreRequest: options.addPendingUrlWithoutPreRequest,
    onRequestCanceled: options.onRequestCanceled,
    shouldStreamBody: options.shouldStreamBody ?? defaultShouldStreamBody,
    shouldCaptureBody: options.shouldCaptureBody,
    readBodyInChunks: options.readBodyInChunks,
  }, networkExtraInfo as any, bodyCapture)

  return { transport, networkExtraInfo, bodyCapture }
}

function onLoadingFailed (client: ReturnType<typeof createClient>, event: {
  requestId: string
  canceled?: boolean
  errorText?: string
}, sessionId?: string) {
  handlersFor(client, 'Network.loadingFailed').forEach((handler) => {
    handler({
      canceled: false,
      errorText: 'net::ERR_ABORTED',
      type: 'Fetch',
      ...event,
    } as Protocol.Network.LoadingFailedEvent, sessionId)
  })
}

async function startTransport (transport: CdpFetchTransport, client: ReturnType<typeof createClient>) {
  await transport.start()
  client.send.mockClear()

  return (event: Protocol.Fetch.RequestPausedEvent, sessionId?: string) => {
    return Promise.all(handlersFor(client, 'Fetch.requestPaused').map((handler: (event: Protocol.Fetch.RequestPausedEvent, sessionId?: string) => void) => {
      return handler(event, sessionId)
    }))
  }
}

async function tick () {
  await Promise.resolve()
}

async function readStream (stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = []

  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }

  return Buffer.concat(chunks).toString()
}

// Drives the paired request-stage/response-stage Fetch.requestPaused pauses
// shared by the stream-classification and capture-arming tests below.
async function driveResponsePause (
  onRequestPaused: (event: Protocol.Fetch.RequestPausedEvent, sessionId?: string) => Promise<unknown>,
  requestOptions: Parameters<typeof createPausedRequest>[0],
  response: { statusCode?: number, headers?: Protocol.Fetch.HeaderEntry[] } = {},
  sessionId?: string,
) {
  const handled = onRequestPaused(createPausedRequest(requestOptions), sessionId)

  await tick()

  const responseEvent = createPausedRequest({ ...requestOptions, responseStatusCode: response.statusCode ?? 200 })

  if (response.headers) {
    responseEvent.responseHeaders = response.headers
  }

  await onRequestPaused(responseEvent, sessionId)
  await handled

  return responseEvent
}

// Captures the response HttpIntercept.handle hands back, for tests that need
// to inspect the outbound response object (e.g. its captureStream) rather
// than just the resulting CDP calls.
function captureRawResponseIntercept () {
  let response: any

  return {
    httpIntercept: {
      handle: async (req: any, next: (outbound: any) => Promise<any>) => {
        response = await next(req)

        return response
      },
    } as any,
    getResponse: () => response,
  }
}

describe('CdpFetchTransport', () => {
  afterEach(() => {
    vi.useRealTimers()

    for (const { send } of createdClients.splice(0)) {
      expect(continueResponsesChromeRejects(send), 'Fetch.continueResponse calls Chrome rejects').toEqual([])
    }
  })

  describe('toNetworkError', () => {
    it('reports a refused connection the way Node does', () => {
      const err = toNetworkError('http://127.0.0.1:3333/should-err?_=1', 'ConnectionRefused') as Error & { code: string }

      expect(err.message).toBe('connect ECONNREFUSED 127.0.0.1:3333')
      expect(err.code).toBe('ECONNREFUSED')
    })

    it('infers the default port from the scheme when the URL omits it', () => {
      expect(toNetworkError('https://example.test/thing', 'ConnectionRefused').message).toBe('connect ECONNREFUSED example.test:443')

      expect(toNetworkError('http://example.test/thing', 'ConnectionRefused').message).toBe('connect ECONNREFUSED example.test:80')
    })

    it('unbrackets an IPv6 literal, matching Node', () => {
      expect(toNetworkError('http://[::1]:3333/x', 'ConnectionRefused').message).toBe('connect ECONNREFUSED ::1:3333')
    })

    it('carries a timeout code the driver classifies as a responseTimeout failure', () => {
      const err = toNetworkError('http://example.test:8080/x', 'TimedOut') as Error & { code: string }

      expect(err.message).toBe('connect ETIMEDOUT example.test:8080')
      expect(err.code).toBe('ETIMEDOUT')
    })

    it('reports a DNS failure against the host alone', () => {
      const err = toNetworkError('http://nope.invalid/x', 'NameNotResolved') as Error & { code: string }

      expect(err.message).toBe('getaddrinfo ENOTFOUND nope.invalid')
      expect(err.code).toBe('ENOTFOUND')
    })

    it('omits the address for reasons Node reports without one', () => {
      const err = toNetworkError('http://example.test/x', 'ConnectionReset') as Error & { code: string }

      expect(err.message).toBe('read ECONNRESET')
      expect(err.code).toBe('ECONNRESET')
    })

    // Inventing a Node code for these would misreport what the browser saw.
    it('falls back to naming the CDP reason when there is no Node equivalent', () => {
      const err = toNetworkError('http://example.test/x', 'BlockedByClient') as Error & { code?: string }

      expect(err.message).toBe('CDP Fetch response failed for http://example.test/x: BlockedByClient')
      expect(err.code).toBeUndefined()
    })

    it('still produces a coded error when the URL cannot be parsed', () => {
      const err = toNetworkError('not a url', 'ConnectionRefused') as Error & { code: string }

      expect(err.message).toBe('connect ECONNREFUSED')
      expect(err.code).toBe('ECONNREFUSED')
    })
  })

  describe('createCdpFetchCodec', () => {
    it('decodes CDP request pauses to the neutral request shape', () => {
      const codec = createCdpFetchCodec()
      const transportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
      }

      const request = codec.decodeRequest(transportRequest)

      expect(request).toStrictEqual({
        body: undefined,
        headers: {},
        id: 'network-1',
        method: 'GET',
        url: 'https://example.test/',
        resourceType: undefined,
      })
    })

    it('copies transport resourceType onto the neutral request', () => {
      const codec = createCdpFetchCodec()
      const transportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
        resourceType: 'xhr' as const,
      }

      expect(codec.decodeRequest(transportRequest).resourceType).toBe('xhr')
    })

    it('encodes neutral request URL mutations onto the CDP transport context', () => {
      const codec = createCdpFetchCodec()
      const transportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
      }

      const request = codec.decodeRequest(transportRequest)

      codec.encodeRequest({
        ...request,
        url: 'https://example.test/mutated',
      })

      expect(transportRequest.url).toBe('https://example.test/mutated')
    })

    it('encodes neutral request header, method, and body mutations onto the CDP transport context', () => {
      const codec = createCdpFetchCodec()
      const transportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {
          accept: '*/*',
        },
      }

      const request = codec.decodeRequest(transportRequest)

      codec.encodeRequest({
        ...request,
        method: 'POST',
        headers: {
          accept: '*/*',
          'accept-encoding': 'gzip, deflate',
          authorization: 'Basic abc123',
          cookie: 'a=1; b=2',
        },
        body: 'name=value',
      })

      expect(transportRequest).toEqual(expect.objectContaining({
        method: 'POST',
        postData: 'name=value',
        headers: {
          accept: '*/*',
          'accept-encoding': 'gzip, deflate',
          authorization: 'Basic abc123',
          cookie: 'a=1; b=2',
        },
      }))
    })

    // The net-stubbing pipeline hands every request back with a string body, so
    // a bodyless GET returns as ''. Forwarding that as postData would make
    // Chrome attach `Content-Length: 0` to a request that never had a body.
    it('does not encode an empty body onto a request the browser paused without one', () => {
      const codec = createCdpFetchCodec()
      const transportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
      }

      const request = codec.decodeRequest(transportRequest)

      codec.encodeRequest({
        ...request,
        headers: { foo: 'bar' },
        body: '',
      })

      expect(transportRequest).not.toHaveProperty('postData')
    })

    it('encodes an emptied body when the pause carried one, so the change reaches the origin', () => {
      const codec = createCdpFetchCodec()
      const transportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'POST',
        ...requestPolicyFields,
        headers: {},
        postData: 'original',
      }

      const request = codec.decodeRequest(transportRequest)

      codec.encodeRequest({
        ...request,
        body: '',
      })

      expect(transportRequest.postData).toBe('')
    })

    it('encodes a non-empty body onto a request the browser paused without one', () => {
      const codec = createCdpFetchCodec()
      const transportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
      }

      const request = codec.decodeRequest(transportRequest)

      codec.encodeRequest({
        ...request,
        body: 'added',
      })

      expect(transportRequest).toHaveProperty('postData', 'added')
    })

    it('decodes the body from postDataEntries so binary payloads keep their bytes', () => {
      const codec = createCdpFetchCodec()
      const body = Buffer.from([0x80, 0x81, 0x82, 0x83])
      const transportRequest: CdpFetchTransportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'POST',
        ...requestPolicyFields,
        headers: {},
        postData: body.toString('utf8'),
        postDataEntries: [{ bytes: body.toString('base64') }],
      }

      expect(codec.decodeRequest(transportRequest).body).toStrictEqual(body)
    })

    it('concatenates every postDataEntries entry, as a multipart body arrives split', () => {
      const codec = createCdpFetchCodec()
      const parts = [Buffer.from('--boundary\r\n'), Buffer.from([0x80, 0x81]), Buffer.from('\r\n--boundary--')]
      const transportRequest: CdpFetchTransportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'POST',
        ...requestPolicyFields,
        headers: {},
        postDataEntries: parts.map((part) => ({ bytes: part.toString('base64') })),
      }

      expect(codec.decodeRequest(transportRequest).body).toStrictEqual(Buffer.concat(parts))
    })

    it('falls back to postData when the pause carries no entries', () => {
      const codec = createCdpFetchCodec()
      const transportRequest: CdpFetchTransportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'POST',
        ...requestPolicyFields,
        headers: {},
        postData: 'name=value',
      }

      expect(codec.decodeRequest(transportRequest).body).toBe('name=value')
    })

    // Chrome describes a body it never materialized (a ReadableStream upload)
    // with entries that carry no bytes. Concatenating those would forge an empty
    // body and upload nothing in place of the real one.
    it('does not decode a body from entries the browser left without bytes', () => {
      const codec = createCdpFetchCodec()
      const transportRequest: CdpFetchTransportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'POST',
        ...requestPolicyFields,
        headers: {},
        hasPostData: true,
        postDataEntries: [{}],
      }

      expect(codec.decodeRequest(transportRequest).body).toBeUndefined()
    })

    it('does not re-encode a body the pipeline handed back untouched', () => {
      const codec = createCdpFetchCodec()
      const body = Buffer.from([0x80, 0x81, 0x82, 0x83])
      const transportRequest: CdpFetchTransportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'POST',
        ...requestPolicyFields,
        headers: {},
        postData: body.toString('utf8'),
        postDataEntries: [{ bytes: body.toString('base64') }],
      }

      const request = codec.decodeRequest(transportRequest)

      codec.encodeRequest({ ...request, headers: { foo: 'bar' } })

      expect(transportRequest).not.toHaveProperty('postDataBuffer')
      expect(transportRequest.postData).toBe(body.toString('utf8'))
    })

    // net-stubbing hands a body back as a string whenever the content-type
    // claims utf8, even for bytes that are not. Re-encoding that string would
    // upload replacement characters in place of the body the browser holds.
    it('does not re-encode a binary body the pipeline stringified but left untouched', () => {
      const codec = createCdpFetchCodec()
      const body = Buffer.from([0x80, 0x81, 0x82, 0x83])
      const transportRequest: CdpFetchTransportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'POST',
        ...requestPolicyFields,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        postData: 'chrome-lossy-view',
        postDataEntries: [{ bytes: body.toString('base64') }],
      }

      const request = codec.decodeRequest(transportRequest)

      // what handle-intercept-request does for a body it classifies as utf8
      codec.encodeRequest({ ...request, body: (request.body as Buffer).toString('utf8') })

      expect(transportRequest).not.toHaveProperty('postDataBuffer')
      expect(transportRequest.postData).toBe('chrome-lossy-view')
    })

    it('encodes an edited binary body as bytes', () => {
      const codec = createCdpFetchCodec()
      const body = Buffer.from([0x80, 0x81, 0x82, 0x83])
      const edited = Buffer.from([0x84, 0x85, 0x86, 0x87])
      const transportRequest: CdpFetchTransportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'POST',
        ...requestPolicyFields,
        headers: {},
        postData: body.toString('utf8'),
        postDataEntries: [{ bytes: body.toString('base64') }],
      }

      const request = codec.decodeRequest(transportRequest)

      codec.encodeRequest({ ...request, body: edited })

      expect(transportRequest.postDataBuffer).toStrictEqual(edited)
    })

    it('encodes an emptied body when only the entries recorded the pause body', () => {
      const codec = createCdpFetchCodec()
      const body = Buffer.from([0x80, 0x81, 0x82, 0x83])
      const transportRequest: CdpFetchTransportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'POST',
        ...requestPolicyFields,
        headers: {},
        hasPostData: true,
        postDataEntries: [{ bytes: body.toString('base64') }],
      }

      const request = codec.decodeRequest(transportRequest)

      codec.encodeRequest({ ...request, body: '' })

      expect(transportRequest.postData).toBe('')
    })

    it('encodes a binary body a handler emptied', () => {
      const codec = createCdpFetchCodec()
      const body = Buffer.from([0x80, 0x81, 0x82, 0x83])
      const transportRequest: CdpFetchTransportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'POST',
        ...requestPolicyFields,
        headers: {},
        postData: body.toString('utf8'),
        postDataEntries: [{ bytes: body.toString('base64') }],
      }

      const request = codec.decodeRequest(transportRequest)

      codec.encodeRequest({ ...request, body: Buffer.alloc(0) })

      expect(transportRequest.postDataBuffer).toStrictEqual(Buffer.alloc(0))
      expect(transportRequest.postData).toBe('')
    })

    it('round trips CDP response pauses through the neutral response shape', () => {
      const codec = createCdpFetchCodec()
      const transportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
      }
      const transportResponse = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
        requestId: 'fetch-request',
        responseCode: 200,
        responseStatusText: 'OK',
        responseHeaders: [{
          name: 'content-type',
          value: 'text/plain',
        }],
      }

      codec.decodeRequest(transportRequest)

      const response = codec.decodeResponse(transportResponse)

      expect(response).toStrictEqual({
        bodyStream: undefined,
        headers: {
          'content-type': 'text/plain',
        },
        id: 'network-1',
        statusCode: 200,
        statusMessage: 'OK',
        url: 'https://example.test/',
      })

      const encoded = codec.encodeResponse({
        ...response,
        url: 'https://example.test/response',
      })

      expect(encoded.url).toBe('https://example.test/response')
    })

    it('copies bodySkipped from the transport response onto the neutral response', () => {
      const codec = createCdpFetchCodec()

      codec.decodeRequest({
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
      })

      const response = codec.decodeResponse({
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
        requestId: 'fetch-request',
        responseCode: 200,
        responseStatusText: 'OK',
        responseHeaders: [{ name: 'content-type', value: 'text/event-stream' }],
        bodySkipped: true,
      })

      expect(response.bodySkipped).toBe(true)
    })

    // Shared by both cases below: decode a request/network-1 pair, then decode
    // its response with the given overrides layered on top of the same base.
    function decodeNetworkOneResponse (overrides: Record<string, any>) {
      const codec = createCdpFetchCodec()

      codec.decodeRequest({
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
      })

      return codec.decodeResponse({
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
        requestId: 'fetch-request',
        responseCode: 200,
        responseStatusText: 'OK',
        ...overrides,
      })
    }

    it('copies captureStream from the transport response onto the neutral response', () => {
      const captureStream = new Readable({ read () {} })

      const response = decodeNetworkOneResponse({
        responseHeaders: [{ name: 'content-type', value: 'text/event-stream' }],
        bodySkipped: true,
        captureStream,
      })

      expect(response.captureStream).toBe(captureStream)
    })

    it('leaves captureStream unset on the neutral response when the transport response has none', () => {
      const response = decodeNetworkOneResponse({
        responseHeaders: [{ name: 'content-type', value: 'text/html' }],
      })

      // pins the conditional spread — a `captureStream: undefined` key would
      // pass a bare undefined check
      expect(response).not.toHaveProperty('captureStream')
    })

    // SSE relies on this: an unchanged empty body must digest-match the empty
    // origin body a skipped fetch produced, or every stream response would be
    // (wrongly) fulfilled instead of released to the browser untouched.
    it('continues (does not fulfill) a skipped response whose body was left untouched', () => {
      const codec = createCdpFetchCodec()

      codec.decodeRequest({
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
      })

      const response = codec.decodeResponse({
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
        requestId: 'fetch-request',
        responseCode: 200,
        responseStatusText: 'OK',
        responseHeaders: [{ name: 'content-type', value: 'text/event-stream' }],
        bodySkipped: true,
        originalBodyDigest: digestBody(Buffer.alloc(0)),
      })

      const encoded = codec.encodeResponse(response)

      expect(encoded.fulfilled).toBe(false)
      expect(encoded.body).toBeUndefined()
      // Unchanged headers are omitted so CDP keeps the browser's original set
      // rather than a reconstruction of it (same rule continueRequestHeaders
      // applies at the request stage).
      expect(encoded.responseHeaders).toBeUndefined()
    })

    // https://github.com/cypress-io/cypress/issues/35256
    describe('a skipped (stream-shaped) response', () => {
      const decodeSkippedResponse = (codec: ReturnType<typeof createCdpFetchCodec>) => {
        const request: CdpFetchTransportRequest = {
          id: 'network-1',
          url: 'https://example.test/',
          method: 'GET',
          headers: {},
          initialPriority: 'High',
          referrerPolicy: 'strict-origin-when-cross-origin',
        }

        codec.decodeRequest(request)

        return codec.decodeResponse({
          ...request,
          requestId: 'fetch-request',
          responseCode: 200,
          responseStatusText: 'OK',
          responseHeaders: [{ name: 'content-type', value: 'text/event-stream' }],
          bodySkipped: true,
          originalBodyDigest: digestBody(Buffer.alloc(0)),
        })
      }

      it('continues when middleware changes only the content-type', () => {
        const codec = createCdpFetchCodec()
        const response = decodeSkippedResponse(codec)

        const encoded = codec.encodeResponse({
          ...response,
          body: Buffer.alloc(0),
          headers: { ...response.headers, 'content-type': 'text/event-stream; charset=utf-8' },
        })

        expect(encoded.fulfilled).toBe(false)
        expect(encoded.body).toBeUndefined()
        expect(encoded.responseHeaders).toEqual([{ name: 'content-type', value: 'text/event-stream; charset=utf-8' }])
      })

      it('fulfills when middleware sets a body', () => {
        const codec = createCdpFetchCodec()
        const response = decodeSkippedResponse(codec)

        const encoded = codec.encodeResponse({
          ...response,
          body: Buffer.from('data: stubbed\n\n'),
          headers: { ...response.headers, 'content-type': 'text/event-stream; charset=utf-8' },
        })

        expect(encoded.fulfilled).toBe(true)
        expect(encoded.body).toBe(Buffer.from('data: stubbed\n\n').toString('base64'))
      })
    })

    describe('deciding whether a continued response overrides its headers', () => {
      const decodePausedResponse = (codec: ReturnType<typeof createCdpFetchCodec>, responseHeaders: Protocol.Fetch.HeaderEntry[]) => {
        const request: CdpFetchTransportRequest = {
          id: 'network-1',
          url: 'https://example.test/',
          method: 'GET',
          headers: {},
          initialPriority: 'High',
          referrerPolicy: 'strict-origin-when-cross-origin',
        }

        codec.decodeRequest(request)

        return codec.decodeResponse({
          ...request,
          requestId: 'fetch-request',
          responseCode: 200,
          responseStatusText: 'OK',
          responseHeaders,
          originalBodyDigest: digestBody(Buffer.from('origin')),
        })
      }

      it('omits the headers when only their order and casing changed', () => {
        const codec = createCdpFetchCodec()
        const response = decodePausedResponse(codec, [
          { name: 'Content-Type', value: 'text/plain' },
          { name: 'X-Foo', value: 'bar' },
        ])

        const encoded = codec.encodeResponse({
          ...response,
          body: 'origin',
          headers: { 'x-foo': 'bar', 'content-type': 'text/plain' },
        })

        expect(encoded.fulfilled).toBe(false)
        expect(encoded.responseHeaders).toBeUndefined()
      })

      // the pipeline drops Connection from every response it passes on
      it('omits the headers when the middleware view lacks only the Connection header', () => {
        const codec = createCdpFetchCodec()
        const response = decodePausedResponse(codec, [
          { name: 'Content-Type', value: 'text/javascript' },
          { name: 'Content-Length', value: '6' },
          { name: 'Connection', value: 'keep-alive' },
          { name: 'Keep-Alive', value: 'timeout=5' },
        ])

        const encoded = codec.encodeResponse({
          ...response,
          body: 'origin',
          headers: { 'content-type': 'text/javascript', 'keep-alive': 'timeout=5' },
        })

        expect(encoded.fulfilled).toBe(false)
        expect(encoded.responseHeaders).toBeUndefined()
      })

      it('keeps the origin Connection header when other headers changed', () => {
        const codec = createCdpFetchCodec()
        const response = decodePausedResponse(codec, [
          { name: 'Content-Type', value: 'text/javascript' },
          { name: 'Connection', value: 'keep-alive' },
        ])

        const encoded = codec.encodeResponse({
          ...response,
          body: 'origin',
          headers: { 'content-type': 'text/javascript', 'x-request-id': '7f3c2a91-5d4e-4b8a-9c61-2e0f8d3b6a45' },
        })

        expect(encoded.fulfilled).toBe(false)
        expect(encoded.responseHeaders).toStrictEqual([
          { name: 'content-type', value: 'text/javascript' },
          { name: 'x-request-id', value: '7f3c2a91-5d4e-4b8a-9c61-2e0f8d3b6a45' },
          { name: 'Connection', value: 'keep-alive' },
        ])
      })

      // the later of two lines for the same cookie is the one stored, so the
      // reorder has to reach the set-cookie sync
      it('sends the headers when Set-Cookie lines were reordered', () => {
        const codec = createCdpFetchCodec()
        const response = decodePausedResponse(codec, [
          { name: 'content-type', value: 'text/plain' },
          { name: 'set-cookie', value: 'a=1' },
          { name: 'set-cookie', value: 'a=2' },
        ])

        const encoded = codec.encodeResponse({
          ...response,
          body: 'origin',
          headers: { 'content-type': 'text/plain', 'set-cookie': ['a=2', 'a=1'] },
        })

        expect(encoded.fulfilled).toBe(false)
        expect(encoded.responseHeaders).toStrictEqual([
          { name: 'content-type', value: 'text/plain' },
          { name: 'set-cookie', value: 'a=2' },
          { name: 'set-cookie', value: 'a=1' },
        ])
      })
    })

    it('fulfills a skipped response when middleware sets a body', () => {
      const codec = createCdpFetchCodec()

      codec.decodeRequest({
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
      })

      const response = codec.decodeResponse({
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
        requestId: 'fetch-request',
        responseCode: 200,
        responseStatusText: 'OK',
        responseHeaders: [{ name: 'content-type', value: 'text/event-stream' }],
        bodySkipped: true,
        originalBodyDigest: digestBody(Buffer.alloc(0)),
      })

      const encoded = codec.encodeResponse({
        ...response,
        body: 'stubbed',
      })

      expect(encoded.fulfilled).toBe(true)
      expect(encoded.body).toBe(Buffer.from('stubbed').toString('base64'))
    })

    // https://github.com/cypress-io/cypress/issues/34704
    // At a redirect pause Chrome follows the redirect as the origin sent it even
    // when continueResponse overrides its headers, so a changed location or
    // referrer-policy has to be fulfilled.
    describe('encoding a redirect', () => {
      const decodePausedResponse = (codec: ReturnType<typeof createCdpFetchCodec>, options: {
        responseHeaders?: Protocol.Fetch.HeaderEntry[]
        redirectPause?: boolean
      } = {}) => {
        const request: CdpFetchTransportRequest = {
          id: 'network-1',
          url: 'https://example.test/redirect',
          method: 'GET',
          headers: {},
          initialPriority: 'High',
          referrerPolicy: 'strict-origin-when-cross-origin',
        }

        codec.decodeRequest(request)

        return codec.decodeResponse({
          ...request,
          requestId: 'fetch-request',
          responseCode: 302,
          responseStatusText: 'Found',
          responseHeaders: options.responseHeaders ?? [
            { name: 'Location', value: '/original' },
            { name: 'Date', value: 'today' },
          ],
          ...(options.redirectPause ?? true ? { redirectPause: true } : {}),
          originalBodyDigest: digestBody(Buffer.alloc(0)),
        })
      }

      const toHeaderEntries = (headers: Record<string, string>) => Object.entries(headers).map(([name, value]) => ({ name, value }))

      it.each<{ change: string, headers: Record<string, string> }>([
        { change: 'changed', headers: { location: '/rewritten', date: 'today' } },
        { change: 'removed', headers: { date: 'today' } },
      ])('fulfills a redirect whose location middleware $change', ({ headers }) => {
        const codec = createCdpFetchCodec()
        const response = decodePausedResponse(codec)

        expect(response.headers).toStrictEqual({ location: '/original', date: 'today' })

        const encoded = codec.encodeResponse({ ...response, body: '', headers })

        expect(encoded.fulfilled).toBe(true)
        expect(encoded.responseCode).toBe(302)
        expect(encoded.responseHeaders).toStrictEqual(toHeaderEntries(headers))
        expect(encoded.body).toBe('')
      })

      // Chrome applies a redirect's Referrer-Policy to the request it follows
      // the redirect with, and ignores a continueResponse override of it.
      it.each([
        { change: 'added', originPolicy: undefined, policy: 'no-referrer' },
        { change: 'changed', originPolicy: 'unsafe-url', policy: 'no-referrer' },
        { change: 'removed', originPolicy: 'no-referrer', policy: undefined },
      ])('fulfills a redirect whose referrer-policy middleware $change', ({ originPolicy, policy }) => {
        const codec = createCdpFetchCodec()
        const response = decodePausedResponse(codec, {
          responseHeaders: [
            { name: 'Location', value: '/original' },
            ...(originPolicy ? [{ name: 'Referrer-Policy', value: originPolicy }] : []),
          ],
        })

        const headers = { location: '/original', ...(policy ? { 'referrer-policy': policy } : {}) }
        const encoded = codec.encodeResponse({ ...response, body: '', headers })

        expect(encoded.fulfilled).toBe(true)
        expect(encoded.responseHeaders).toStrictEqual(toHeaderEntries(headers))
        expect(encoded.body).toBe('')
      })

      // The origin's casing differs from the middleware view, which a plain
      // string comparison of the header lists would mistake for a change.
      it('continues a redirect that middleware passed through untouched', () => {
        const codec = createCdpFetchCodec()
        const response = decodePausedResponse(codec)

        const encoded = codec.encodeResponse({ ...response, body: '' })

        expect(encoded.fulfilled).toBe(false)
        expect(encoded.responseHeaders).toBeUndefined()
      })

      it('continues a redirect when middleware changed a header that does not affect how it is followed', () => {
        const codec = createCdpFetchCodec()
        const response = decodePausedResponse(codec)

        const headers = { 'location': '/original', 'date': 'today', 'x-custom': 'yes' }
        const encoded = codec.encodeResponse({ ...response, body: '', headers })

        expect(encoded.fulfilled).toBe(false)
        expect(encoded.responseHeaders).toStrictEqual(toHeaderEntries(headers))
      })

      it('continues a redirect when middleware reported no headers', () => {
        const codec = createCdpFetchCodec()
        const response = decodePausedResponse(codec)

        const encoded = codec.encodeResponse({
          ...response,
          body: '',
          headers: undefined,
        })

        expect(encoded.fulfilled).toBe(false)
      })

      // Outside the redirect-received state Chrome applies continueResponse's
      // headers before it decides whether to redirect. The transport decides
      // which state a pause is in.
      it('continues a response not paused as a redirect when middleware changes its location', () => {
        const codec = createCdpFetchCodec()
        const response = decodePausedResponse(codec, { redirectPause: false })

        const headers = { location: '/rewritten', date: 'today' }
        const encoded = codec.encodeResponse({ ...response, body: '', headers })

        expect(encoded.fulfilled).toBe(false)
        expect(encoded.responseHeaders).toStrictEqual(toHeaderEntries(headers))
      })
    })

    // Chrome decides whether a document may load in a frame from the headers the
    // origin sent, even when continueResponse overrides them, so removing a
    // frame-blocking header has to be fulfilled.
    // https://github.com/cypress-io/cypress/issues/35666
    describe('encoding a document whose frame-blocking headers middleware changed', () => {
      const decodePausedDocument = (codec: ReturnType<typeof createCdpFetchCodec>, options: {
        responseHeaders: Protocol.Fetch.HeaderEntry[]
        originalBody?: Buffer
        documentPause?: boolean
        bodySkipped?: boolean
        responseCode?: number
        redirectPause?: boolean
      }) => {
        const request: CdpFetchTransportRequest = {
          id: 'network-1',
          url: 'https://app.example.test/login?error',
          method: 'GET',
          headers: {},
          initialPriority: 'VeryHigh',
          referrerPolicy: 'strict-origin-when-cross-origin',
        }

        codec.decodeRequest(request)

        return codec.decodeResponse({
          ...request,
          requestId: 'fetch-request',
          responseCode: options.responseCode ?? 403,
          responseStatusText: '',
          responseHeaders: options.responseHeaders,
          ...(options.documentPause ?? true ? { documentPause: true } : {}),
          ...(options.redirectPause ? { redirectPause: true } : {}),
          originalBodyDigest: digestBody(options.originalBody ?? Buffer.alloc(0)),
          ...(options.bodySkipped ? { bodySkipped: true } : {}),
        })
      }

      it('fulfills an empty document whose X-Frame-Options middleware removed', () => {
        const codec = createCdpFetchCodec()
        const response = decodePausedDocument(codec, {
          responseHeaders: [
            { name: 'X-Frame-Options', value: 'DENY' },
            { name: 'Date', value: 'Wed, 09 Dec 2026 16:29:02 GMT' },
          ],
        })

        const encoded = codec.encodeResponse({
          ...response,
          body: undefined,
          headers: { date: 'Wed, 09 Dec 2026 16:29:02 GMT' },
        })

        expect(encoded.fulfilled).toBe(true)
        expect(encoded.responseCode).toBe(403)
        expect(encoded.responseHeaders).toStrictEqual([{ name: 'date', value: 'Wed, 09 Dec 2026 16:29:02 GMT' }])
        expect(encoded.body).toBeUndefined()
      })

      it('fulfills a document with its origin body when middleware stripped frame-ancestors from its CSP', () => {
        const codec = createCdpFetchCodec()
        const originalBody = Buffer.from('{"error":"invalid_state"}')
        const response = decodePausedDocument(codec, {
          originalBody,
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Content-Security-Policy', value: 'default-src \'self\'; frame-ancestors \'none\'' },
          ],
        })

        const encoded = codec.encodeResponse({
          ...response,
          body: originalBody,
          headers: { 'content-type': 'application/json', 'content-security-policy': 'default-src \'self\'' },
        })

        expect(encoded.fulfilled).toBe(true)
        expect(encoded.body).toBe(originalBody.toString('base64'))
      })

      it('fulfills a 304 that a handler changed to a 200 when middleware removed X-Frame-Options', () => {
        const codec = createCdpFetchCodec()
        const response = decodePausedDocument(codec, {
          responseCode: 304,
          responseHeaders: [{ name: 'X-Frame-Options', value: 'DENY' }],
        })

        const encoded = codec.encodeResponse({ ...response, statusCode: 200, body: undefined, headers: {} })

        expect(encoded.fulfilled).toBe(true)
        expect(encoded.responseCode).toBe(200)
      })

      it('continues a document whose frame-blocking headers middleware left alone', () => {
        const codec = createCdpFetchCodec()
        const response = decodePausedDocument(codec, {
          responseHeaders: [{ name: 'Date', value: 'Wed, 09 Dec 2026 16:29:02 GMT' }],
        })

        const encoded = codec.encodeResponse({
          ...response,
          body: undefined,
          headers: { 'date': 'Wed, 09 Dec 2026 16:29:02 GMT', 'x-custom': 'yes' },
        })

        expect(encoded.fulfilled).toBe(false)
      })

      it.each([
        {
          pause: 'a response that is not a document',
          options: { documentPause: false },
          body: Buffer.alloc(0),
        },
        {
          pause: 'a document whose body was never read',
          options: { bodySkipped: true },
          body: Buffer.alloc(0),
        },
        {
          pause: 'a document whose non-empty origin body middleware did not hand back',
          options: { originalBody: Buffer.from('<p>denied</p>') },
          body: undefined,
        },
        // Chrome fills a 304 from its cache, which a fulfilled response would
        // replace with an empty body.
        {
          pause: 'a 304 for a cached document',
          options: { responseCode: 304 },
          body: undefined,
        },
        {
          pause: 'a document redirect',
          options: { responseCode: 302, redirectPause: true },
          body: '',
        },
      ])('continues $pause even when middleware removed X-Frame-Options', ({ options, body }) => {
        const codec = createCdpFetchCodec()
        const response = decodePausedDocument(codec, {
          ...options,
          responseHeaders: [{ name: 'X-Frame-Options', value: 'DENY' }],
        })

        const encoded = codec.encodeResponse({ ...response, body, headers: {} })

        expect(encoded.fulfilled).toBe(false)
      })
    })

    // A body we cannot prove came from the origin has to be fulfilled, or a
    // rewrite would be silently dropped in favor of the origin bytes.
    it('fulfills a response pause with no origin body digest to compare against', () => {
      const codec = createCdpFetchCodec()

      codec.decodeRequest({
        id: 'network-1',
        requestId: 'fetch-request',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
      })

      const response = codec.decodeResponse({
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
        requestId: 'fetch-request',
        responseCode: 200,
        responseStatusText: 'OK',
        responseHeaders: [{
          name: 'content-type',
          value: 'text/plain',
        }],
      })

      const encoded = codec.encodeResponse({
        ...response,
        body: 'origin',
      })

      expect(encoded).toEqual(expect.objectContaining({
        body: Buffer.from('origin').toString('base64'),
        fulfilled: true,
        responseCode: 200,
        responseStatusText: 'OK',
      }))
    })

    it('encodes middleware short-circuits as fulfilled CDP responses', () => {
      const codec = createCdpFetchCodec()
      const transportRequest = {
        id: 'network-1',
        requestId: 'fetch-request',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
      }

      codec.decodeRequest(transportRequest)

      const encoded = codec.encodeResponse({
        id: 'network-1',
        url: 'https://example.test/stubbed',
        statusCode: 201,
        headers: {
          'content-type': 'text/plain',
          'set-cookie': ['a=1', 'b=2'],
        },
        body: 'created',
      })

      expect(encoded).toEqual(expect.objectContaining({
        body: Buffer.from('created').toString('base64'),
        fulfilled: true,
        id: 'network-1',
        requestId: 'fetch-request',
        responseCode: 201,
        url: 'https://example.test/stubbed',
      }))

      expect(encoded.responseHeaders).toStrictEqual([{
        name: 'content-type',
        value: 'text/plain',
      }, {
        name: 'set-cookie',
        value: 'a=1',
      }, {
        name: 'set-cookie',
        value: 'b=2',
      }])
    })

    it('releases CDP request state when the intercept pipeline fails', async () => {
      const codec = createCdpFetchCodec()
      const transportRequest = {
        id: 'network-1',
        url: 'https://example.test/',
        method: 'GET',
        ...requestPolicyFields,
        headers: {},
      }

      codec.decodeRequest(transportRequest)
      codec.releaseRequest?.('network-1')

      expect(() => {
        codec.encodeRequest({
          id: 'network-1',
          url: 'https://example.test/mutated',
        })
      }).toThrow()
    })
  })

  // Fetch.enable is scoped to the session it is sent on, so every session
  // whose traffic must run the middleware onion needs its own enable — with
  // one shared pattern list, since a session pausing a different set of stages
  // than its siblings would silently skip middleware for that traffic.
  describe('session-scoped Fetch interception', () => {
    const FETCH_PATTERNS = {
      patterns: [{
        requestStage: 'Request',
      }, {
        requestStage: 'Response',
      }],
    }

    it('enables Fetch on its own session at start', async () => {
      const client = createClient()
      const { transport } = createTransport(client)

      await transport.start()

      expectCalledWith(client.send, 'Fetch.enable', FETCH_PATTERNS, undefined)
    })

    it('enables a service worker session with the same patterns as its own session', async () => {
      const client = createClient()
      const { transport } = createTransport(client)

      await transport.start()
      await transport.attachChildSession('sw-session')

      const enableCalls = client.send.mock.calls.filter((call) => call[0] === 'Fetch.enable')

      expect(enableCalls).toHaveLength(2)
      expect(enableCalls.map((call) => call[2])).toStrictEqual([undefined, 'sw-session'])
      // one pattern list for every session — not two that can drift apart
      expect(enableCalls[1][1]).toBe(enableCalls[0][1])
      expect(enableCalls[1][1]).toStrictEqual(FETCH_PATTERNS)
    })

    // The caller (CriClient) wires onChildTargetAttached before awaiting
    // transport.start() (network-runtime.ts), so a service worker/iframe
    // attach can land in that window. Resolving here instead of rejecting
    // would let the caller commit a confirmation with no Fetch.enable behind
    // it - the caller already treats a rejected hook as no-commit, so
    // rejecting is what actually surfaces this as a failure rather than a
    // silent, unearned success.
    it('rejects, without enabling Fetch, when attached before the transport has started', async () => {
      const client = createClient()
      const { transport } = createTransport(client)

      await expect(transport.attachChildSession('sw-session')).rejects.toThrow()

      expectNotCalledWith(client.send, 'Fetch.enable')
    })

    // The window above isn't the only shape this race takes: start() can
    // already be running (not merely never begun) when the attach lands.
    // Rejecting outright here would treat that window as a hard failure when
    // it's really just early - awaiting the in-flight start instead lets the
    // attach succeed once it resolves.
    it('awaits an in-flight start() before enabling Fetch on a child session', async () => {
      const client = createClient()
      const { transport } = createTransport(client)

      const ownEnable = Promise.withResolvers<any>()

      client.sendWithArgs('Fetch.enable', anyArg, undefined).returns(ownEnable.promise)

      const starting = transport.start()
      const attaching = transport.attachChildSession('sw-session')

      await tick()

      // start() hasn't resolved yet - the child session's own enable must
      // not jump ahead of it
      expectNotCalledWith(client.send, 'Fetch.enable', anyArg, 'sw-session')

      ownEnable.resolve({})

      await starting
      await attaching

      expectCalledWith(client.send, 'Fetch.enable', anyArg, 'sw-session')
    })

    it('rejects an attach that was waiting on an in-flight start() that then fails', async () => {
      const client = createClient()
      const { transport } = createTransport(client)

      const ownEnable = Promise.withResolvers<any>()

      client.sendWithArgs('Fetch.enable', anyArg, undefined).returns(ownEnable.promise)

      const starting = transport.start()
      const attaching = transport.attachChildSession('sw-session')

      await tick()

      ownEnable.reject(new Error('ProtocolError: Inspected target closed'))

      await expect(starting).rejects.toThrow()
      await expect(attaching).rejects.toThrow()

      expectNotCalledWith(client.send, 'Fetch.enable', anyArg, 'sw-session')
    })

    // stop() checks isStarted, which start() already flipped true before its
    // own enable resolves - so stop() can run and tear the transport back
    // down while an attach is still parked awaiting that same start. Without
    // re-checking isStarted after the wait, the parked attach would fall
    // through to enableFetch on a transport with no request-pause handlers
    // registered - a session that pauses requests forever.
    it('rejects a parked attach when stop() runs while its awaited start is still in flight', async () => {
      const client = createClient()
      const { transport } = createTransport(client)

      const ownEnable = Promise.withResolvers<any>()

      client.sendWithArgs('Fetch.enable', anyArg, undefined).returns(ownEnable.promise)

      const starting = transport.start()
      const attaching = transport.attachChildSession('sw-session')

      await tick()

      await transport.stop()

      ownEnable.resolve({})

      await starting

      await expect(attaching).rejects.toThrow()

      expectNotCalledWith(client.send, 'Fetch.enable', anyArg, 'sw-session')
    })

    // Narrower window than the one above: stop()'s own Fetch.disable can
    // still be in flight (not yet in the finally block) when the parked
    // attach wakes up. isStarted must already read false by then, or the
    // attach enables Fetch on a session whose requestPaused handlers are
    // about to be torn down the moment Fetch.disable resolves - an
    // intercepting session with no handlers, committed as handled anyway.
    it('rejects a parked attach that wakes while stop()\'s own Fetch.disable is still pending', async () => {
      const client = createClient()
      const { transport } = createTransport(client)

      const ownEnable = Promise.withResolvers<any>()

      client.sendWithArgs('Fetch.enable', anyArg, undefined).returns(ownEnable.promise)

      const starting = transport.start()
      const attaching = transport.attachChildSession('sw-session')

      await tick()

      const fetchDisable = Promise.withResolvers<any>()

      client.sendWithArgs('Fetch.disable').returns(fetchDisable.promise)

      const stopping = transport.stop()

      await tick()

      // stop()'s own Fetch.disable is still unresolved here - isStarted must
      // already be false before the parked attach below wakes and re-checks it
      ownEnable.resolve({})

      await starting
      await tick()

      await expect(attaching).rejects.toThrow()

      expectNotCalledWith(client.send, 'Fetch.enable', anyArg, 'sw-session')

      fetchDisable.resolve({})
      await stopping
    })

    it('rejects when a service worker session cannot be enabled so the caller can report it', async () => {
      const client = createClient()
      const { transport } = createTransport(client)

      await transport.start()

      client.sendWithArgs('Fetch.enable', anyArg, 'sw-session')
      .rejects(new Error('ProtocolError: Inspected target closed'))

      await expect(transport.attachChildSession('sw-session')).rejects.toThrow('Inspected target closed')
    })

    // The whole point of enabling per session rather than per transport: pauses
    // from every session land on the shared connection handlers, and each reply
    // has to go back to the session the pause came from.
    it('intercepts a service worker session pause and replies on that session', async () => {
      const client = createClient()
      const { transport } = createTransport(client)
      const onRequestPaused = await startTransport(transport, client)

      await transport.attachChildSession('sw-session')

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'sw-fetch-request',
        networkId: 'sw-network-1',
        url: 'https://example.test/fixtures/service-worker.js',
      }), 'sw-session')

      await tick()

      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'sw-fetch-request',
      }, 'sw-session')

      await onRequestPaused(createPausedRequest({
        requestId: 'sw-fetch-request',
        networkId: 'sw-network-1',
        url: 'https://example.test/fixtures/service-worker.js',
        responseStatusCode: 200,
      }), 'sw-session')

      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'sw-fetch-request',
      }, 'sw-session')
    })
  })

  describe('reading a body in chunks', () => {
    const scriptBody = 'function frameBusting(){if(window.top!==window.self){window.top.location=window.location}}\n'

    // Answers Fetch.takeResponseBodyAsStream with a stream handle and IO.read
    // with the body split into two reads, the second one base64-encoded.
    const serveTakenBody = (client: ReturnType<typeof createClient>, body: string) => {
      const half = Math.ceil(body.length / 2)

      client.sendWithArgs('Fetch.takeResponseBodyAsStream').resolves({ stream: 'stream-1' })
      client.sendWithArgs('IO.read').callsFake(vi.fn()
      .mockResolvedValueOnce({ data: body.slice(0, half), base64Encoded: false, eof: false })
      .mockResolvedValueOnce({ data: Buffer.from(body.slice(half)).toString('base64'), base64Encoded: true, eof: true }))
    }

    const driveScriptPause = async (onRequestPaused: Parameters<typeof driveResponsePause>[0]) => {
      return driveResponsePause(onRequestPaused, {
        requestId: 'fetch-request',
        networkId: 'network-1',
        url: 'https://app.example.test/main.js',
        resourceType: 'Script',
      }, {
        headers: [
          { name: 'Content-Type', value: 'application/javascript' },
          { name: 'Content-Encoding', value: 'gzip' },
        ],
      })
    }

    it('fulfills an unchanged body with the bytes it read, since Chrome refuses to continue it', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept, readBodyInChunks: () => true })

      serveTakenBody(client, scriptBody)

      const onRequestPaused = await startTransport(transport, client)

      await driveScriptPause(onRequestPaused)

      expectNotCalledWith(client.send, 'Fetch.getResponseBody')
      expectCalledWith(client.send, 'IO.read', { handle: 'stream-1', size: BODY_READ_CHUNK_BYTES })
      expectCalledWith(client.send, 'IO.close', { handle: 'stream-1' })
      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 200,
        responsePhrase: 'OK',
        responseHeaders: [{ name: 'content-type', value: 'application/javascript' }],
        body: Buffer.from(scriptBody).toString('base64'),
      })

      expectNotCalledWith(client.send, 'Fetch.continueResponse')
    })

    it('hands the whole body to the middleware and fulfills its rewrite', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept, readBodyInChunks: () => true })
      const seenBodies: string[] = []

      serveTakenBody(client, scriptBody)

      httpIntercept.use(async (req, next) => {
        const response = await next(req)
        const body = await readStream(response.bodyStream!)

        seenBodies.push(body)

        return { ...response, body: body.replaceAll('window.top', 'window.self') }
      })

      const onRequestPaused = await startTransport(transport, client)

      await driveScriptPause(onRequestPaused)

      expect(seenBodies).toEqual([scriptBody])
      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 200,
        responsePhrase: 'OK',
        responseHeaders: [{ name: 'content-type', value: 'application/javascript' }],
        body: Buffer.from(scriptBody.replaceAll('window.top', 'window.self')).toString('base64'),
      })
    })

    it('fails the request when a read breaks off partway, since it can be neither continued nor fulfilled', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept, readBodyInChunks: () => true })

      client.sendWithArgs('Fetch.takeResponseBodyAsStream').resolves({ stream: 'stream-1' })
      client.sendWithArgs('IO.read').rejects(new Error('Invalid stream handle'))

      const onRequestPaused = await startTransport(transport, client)

      await driveScriptPause(onRequestPaused)

      expectCalledWith(client.send, 'IO.close', { handle: 'stream-1' })
      expectCalledWith(client.send, 'Fetch.failRequest', { requestId: 'fetch-request', errorReason: 'Failed' })
      expectNotCalledWith(client.send, 'Fetch.continueResponse')
      expectNotCalledWith(client.send, 'Fetch.fulfillRequest')
    })

    it('continues the response when taking the body fails, since the body is still Chrome\'s', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept, readBodyInChunks: () => true })

      client.sendWithArgs('Fetch.takeResponseBodyAsStream').rejects(new Error('Invalid InterceptionId.'))

      const onRequestPaused = await startTransport(transport, client)

      await driveScriptPause(onRequestPaused)

      expectCalledWith(client.send, 'Fetch.continueResponse', { requestId: 'fetch-request' })
      expectNotCalledWith(client.send, 'Fetch.failRequest')
    })

    it('drops a taken body once a response handler fails the request, so a later pause with the same id does not get it', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      let bodyInChunks = true
      const { transport } = createTransport(client, { httpIntercept, readBodyInChunks: () => bodyInChunks })
      const handlerErrors = [
        Object.assign(new Error('forceNetworkError called'), { isForceNetworkError: true }),
        new Error('handler threw'),
      ]

      serveTakenBody(client, scriptBody)
      client.sendWithArgs('Fetch.getResponseBody').resolves({ body: 'b3JpZ2lu', base64Encoded: true })

      httpIntercept.use(async (req, next) => {
        await next(req)

        throw handlerErrors.shift()
      })

      const onRequestPaused = await startTransport(transport, client)

      await driveScriptPause(onRequestPaused)

      expectCalledWith(client.send, 'Fetch.failRequest', { requestId: 'fetch-request', errorReason: 'Failed' })

      bodyInChunks = false
      client.send.mockClear()

      await driveScriptPause(onRequestPaused)

      expectCalledWith(client.send, 'Fetch.continueResponse', { requestId: 'fetch-request' })
      expectNotCalledWith(client.send, 'Fetch.fulfillRequest')
    })

    it('fulfills the body it read when a reset rejects the flow during the read', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept, readBodyInChunks: () => true })
      const read = Promise.withResolvers<{ data: string, base64Encoded: boolean, eof: boolean }>()

      client.sendWithArgs('Fetch.takeResponseBodyAsStream').resolves({ stream: 'stream-1' })
      client.sendWithArgs('IO.read').returns(read.promise)

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', resourceType: 'Script' }))

      await tick()

      const responseEvent = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', resourceType: 'Script', responseStatusCode: 200 })

      responseEvent.responseHeaders = [{ name: 'Content-Type', value: 'application/javascript' }]

      const responseHandled = onRequestPaused(responseEvent)

      await vi.waitFor(() => expectCalledWith(client.send, 'IO.read'))

      transport.reset()
      read.resolve({ data: scriptBody, base64Encoded: false, eof: true })

      await responseHandled
      await handled

      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 200,
        responsePhrase: 'OK',
        responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }],
        body: Buffer.from(scriptBody).toString('base64'),
      })

      expectNotCalledWith(client.send, 'Fetch.continueResponse')
    })

    it('releases the body it read when the browser cancels the request during the read', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept, readBodyInChunks: () => true })
      const read = Promise.withResolvers<{ data: string, base64Encoded: boolean, eof: boolean }>()

      // The proxy's error stage runs on Bluebird, which schedules with
      // setImmediate, so the rejection reaches the transport's catch a turn later.
      httpIntercept.use(async (req, next) => {
        try {
          return await next(req)
        } catch (err) {
          await new Promise((resolve) => setImmediate(resolve))

          throw err
        }
      })

      client.sendWithArgs('Fetch.takeResponseBodyAsStream').resolves({ stream: 'stream-1' })
      client.sendWithArgs('IO.read').returns(read.promise)

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', resourceType: 'Script' }))

      await tick()

      const responseEvent = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', resourceType: 'Script', responseStatusCode: 200 })

      responseEvent.responseHeaders = [{ name: 'Content-Type', value: 'application/javascript' }]

      const responseHandled = onRequestPaused(responseEvent)

      await vi.waitFor(() => expectCalledWith(client.send, 'IO.read'))

      onLoadingFailed(client, { requestId: 'network-1', canceled: true })
      read.resolve({ data: scriptBody, base64Encoded: false, eof: true })

      await responseHandled
      await handled

      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 200,
        responsePhrase: 'OK',
        responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }],
        body: Buffer.from(scriptBody).toString('base64'),
      })

      expectNotCalledWith(client.send, 'Fetch.continueResponse')
    })
  })

  describe('request pause handling', () => {
    it('continues the request and resolves the pending flow from a matching response pause', async () => {
      const client = createClient()
      const { transport } = createTransport(client)
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })
      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(request)

      await tick()

      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
      })

      await onRequestPaused(response)
      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      })
    })

    const interceptStatusMessage = async (responseStatusCode: number, responseStatusText: string) => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode, responseStatusText })

      let seenStatusMessage

      httpIntercept.use(async (req, next) => {
        const res = await next(req)

        seenStatusMessage = res.statusMessage

        return res
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(request)

      await tick()
      await onRequestPaused(response)
      await handled

      return seenStatusMessage
    }

    // A custom phrase must survive verbatim, not be replaced by the standard one.
    it('exposes the reason phrase the browser read off the wire as statusMessage', async () => {
      expect(await interceptStatusMessage(200, 'Totally Fine')).toBe('Totally Fine')
    })

    it('reports an empty statusMessage when the protocol carries no reason phrase', async () => {
      expect(await interceptStatusMessage(200, '')).toBe('')
    })

    it('marks AUT frame documents for the intercept pipeline without sending the header upstream', async () => {
      const client = createClient()
      const isAUTFrame = vi.fn(async () => true)
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const seenIsAutFrameHeader = vi.fn()
      const { transport } = createTransport(client, { httpIntercept, isAUTFrame })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })
      const onRequestPaused = await startTransport(transport, client)

      request.request.headers = {
        'X-Foo': 'Bar',
      }

      httpIntercept.use((req, next) => {
        seenIsAutFrameHeader(req.headers?.['x-cypress-is-aut-frame'])

        return next(req)
      })

      const handled = onRequestPaused(request)

      await tick()

      expectCalledOnceWith(isAUTFrame, 'frame-1')
      expectCalledWith(seenIsAutFrameHeader, getMetadataHeaderValue())
      // AUT marker must not leave the process toward the origin.
      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
        headers: [{
          name: 'X-Foo',
          value: 'Bar',
        }],
      })

      await onRequestPaused(response)
      await handled
    })

    it('does not mark AUT-frame subresource requests (e.g. XHR) with the AUT frame header', async () => {
      const client = createClient()
      const isAUTFrame = vi.fn(async () => true)
      const { transport } = createTransport(client, { isAUTFrame })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', resourceType: 'XHR' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', resourceType: 'XHR', responseStatusCode: 200 })
      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(request)

      await tick()

      expect(isAUTFrame).not.toHaveBeenCalled()
      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
      })

      await onRequestPaused(response)
      await handled
    })

    it('normalizes CDP Fetch resourceType onto the transport request for cookie middleware', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const seenResourceTypes: Array<string | undefined> = []
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use((req, next) => {
        seenResourceTypes.push(req.resourceType)

        return next(req)
      })

      for (const cdpType of ['XHR', 'Fetch', 'Document'] as const) {
        const request = createPausedRequest({
          requestId: `fetch-${cdpType}`,
          networkId: `network-${cdpType}`,
          resourceType: cdpType,
        })
        const response = createPausedRequest({
          requestId: `fetch-${cdpType}`,
          networkId: `network-${cdpType}`,
          resourceType: cdpType,
          responseStatusCode: 200,
        })

        const handled = onRequestPaused(request)

        await tick()
        await onRequestPaused(response)
        await handled
      }

      expect(seenResourceTypes).toStrictEqual(['xhr', 'fetch', 'other'])
    })

    it('strips a previously injected AUT frame header on redirect re-pause', async () => {
      const client = createClient()
      const isAUTFrame = vi.fn(async () => true)
      const { transport } = createTransport(client, { isAUTFrame })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })
      const onRequestPaused = await startTransport(transport, client)

      request.request.headers = {
        'X-Cypress-Is-AUT-Frame': 'true',
        'X-Foo': 'Bar',
      }

      const handled = onRequestPaused(request)

      await tick()

      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
        headers: [{
          name: 'X-Foo',
          value: 'Bar',
        }],
      })

      await onRequestPaused(response)
      await handled
    })

    it('keeps mutated request headers without re-adding the AUT frame header upstream', async () => {
      const client = createClient()
      const isAUTFrame = vi.fn(async () => true)
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept, isAUTFrame })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })
      const onRequestPaused = await startTransport(transport, client)

      request.request.headers = {
        'X-Foo': 'Bar',
      }

      httpIntercept.use((req, next) => {
        return next({
          ...req,
          headers: {
            ...req.headers,
            'X-Mutated': '1',
          },
        })
      })

      const handled = onRequestPaused(request)

      await tick()

      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
        headers: [{
          name: 'X-Foo',
          value: 'Bar',
        }, {
          name: 'X-Mutated',
          value: '1',
        }],
      })

      await onRequestPaused(response)
      await handled
    })

    it('sends an empty Cookie header when middleware removes the one Chrome paused with', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })
      const onRequestPaused = await startTransport(transport, client)

      request.request.headers = {
        'X-Foo': 'Bar',
        'Cookie': 'session=abc',
      }

      httpIntercept.use((req, next) => {
        // removes the Cookie header the way `delete req.headers.cookie` in a
        // cy.intercept handler does
        const headers = Object.fromEntries(Object.entries(req.headers ?? {}).filter(([name]) => name.toLowerCase() !== 'cookie'))

        return next({ ...req, headers })
      })

      const handled = onRequestPaused(request)

      await tick()

      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
        headers: [{
          name: 'X-Foo',
          value: 'Bar',
        }, {
          name: 'Cookie',
          value: '',
        }],
      })

      await onRequestPaused(response)
      await handled
    })

    it('marks extra-target requests for the intercept pipeline without sending the header upstream', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const seenExtraTargetHeader = vi.fn()
      const { transport } = createTransport(client, { httpIntercept, isFromExtraTarget: true })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })
      const onRequestPaused = await startTransport(transport, client)

      request.request.headers = {
        'X-Foo': 'Bar',
      }

      httpIntercept.use((req, next) => {
        seenExtraTargetHeader(req.headers?.['x-cypress-is-from-extra-target'])

        return next(req)
      })

      const handled = onRequestPaused(request)

      await tick()

      expectCalledWith(seenExtraTargetHeader, getMetadataHeaderValue())
      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
        headers: [{
          name: 'X-Foo',
          value: 'Bar',
        }],
      })

      await onRequestPaused(response)
      await handled
    })

    it('does not mark requests with the extra-target header when isFromExtraTarget is unset', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const seenExtraTargetHeader = vi.fn()
      const { transport } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use((req, next) => {
        seenExtraTargetHeader(req.headers?.['x-cypress-is-from-extra-target'])

        return next(req)
      })

      const handled = onRequestPaused(request)

      await tick()

      expectCalledWith(seenExtraTargetHeader, undefined)
      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
      })

      await onRequestPaused(response)
      await handled
    })

    it('strips a previously injected extra-target header on continueRequest', async () => {
      const client = createClient()
      const { transport } = createTransport(client, { isFromExtraTarget: true })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })
      const onRequestPaused = await startTransport(transport, client)

      request.request.headers = {
        'X-Cypress-Is-From-Extra-Target': 'true',
        'X-Foo': 'Bar',
      }

      const handled = onRequestPaused(request)

      await tick()

      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
        headers: [{
          name: 'X-Foo',
          value: 'Bar',
        }],
      })

      await onRequestPaused(response)
      await handled
    })

    it('namespaces HttpIntercept request ids for extra-target transports', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const seenIds: string[] = []
      const { transport } = createTransport(client, { httpIntercept, isFromExtraTarget: true })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use((req, next) => {
        seenIds.push(req.id)

        return next(req)
      })

      const handled = onRequestPaused(request)

      await tick()

      expect(seenIds).toHaveLength(1)
      expect(seenIds[0]).toMatch(/^extra-[a-z0-9]+:network-1$/)
      expect(seenIds[0]).not.toBe('network-1')

      await onRequestPaused(response)
      await handled
    })

    it('drops wire encoding headers from the middleware view and fulfilled responses', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      response.responseHeaders = [
        { name: 'Content-Encoding', value: 'gzip' },
        { name: 'Content-Type', value: 'text/html' },
      ]

      let seenResponseHeaders

      httpIntercept.use(async (req, next) => {
        const res = await next(req)

        seenResponseHeaders = { ...res.headers }

        return { ...res, body: 'plain' }
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(request)

      await tick()
      await onRequestPaused(response)
      await handled

      expect(seenResponseHeaders).toStrictEqual({
        'content-type': 'text/html',
      })

      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 200,
        responsePhrase: 'OK',
        responseHeaders: [{
          name: 'content-type',
          value: 'text/html',
        }],
        body: Buffer.from('plain').toString('base64'),
      })
    })

    // Identity for fulfilled bodies is guaranteed upstream by the synthetic
    // proxy codec's decodeResponse, so the transport fulfills verbatim.
    it('fulfills pipeline bodies verbatim when middleware mutates the body', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      client.sendWithArgs('Fetch.getResponseBody').resolves({
        body: Buffer.from('<html>origin</html>').toString('base64'),
        base64Encoded: true,
      })

      httpIntercept.use(async (req, next) => {
        const res = await next(req)

        return {
          ...res,
          headers: {
            'content-type': 'text/html',
            'content-length': '9999',
          },
          body: Buffer.from('<html>plain</html>'),
        }
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(request)

      await tick()
      await onRequestPaused(response)
      await handled

      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 200,
        responsePhrase: 'OK',
        responseHeaders: [{
          name: 'content-type',
          value: 'text/html',
        }],
        body: Buffer.from('<html>plain</html>').toString('base64'),
      })
    })

    // Middleware never touched these headers, so continueResponse omits the
    // field entirely rather than resending a lowercased, re-folded copy of
    // the same wire-encoding headers CDP already has on the paused request.
    it('overrides neither status nor headers on pass-through continueResponse when middleware left the response unchanged', async () => {
      const client = createClient()
      const { transport } = createTransport(client)
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      response.responseHeaders = [
        { name: 'Content-Encoding', value: 'gzip' },
        { name: 'Content-Type', value: 'text/html' },
      ]

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(request)

      await tick()
      await onRequestPaused(response)
      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      })

      expectNotCalledWith(client.send, 'Fetch.fulfillRequest')
    })

    // Network.responseReceived derives mimeType/charset from the wire
    // content-type; a continueResponse header override does not update them,
    // so a changed content-type must take the fulfill path to be recorded
    // truthfully (e.g. Test Replay keys stylesheet handling off mimeType).
    it('fulfills when middleware changes only the content-type of an untouched body', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      client.sendWithArgs('Fetch.getResponseBody').resolves({
        body: Buffer.from('.x { color: red; }').toString('base64'),
        base64Encoded: true,
      })

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        return {
          ...response,
          body: await readStream(response.bodyStream!),
          headers: {
            ...response.headers,
            'content-type': 'text/css',
          },
        }
      })

      const handled = onRequestPaused(createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' }))

      await tick()

      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      response.responseHeaders = [{ name: 'Content-Type', value: 'application/octet-stream' }]

      await onRequestPaused(response)
      await handled

      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 200,
        responsePhrase: 'OK',
        responseHeaders: [{
          name: 'content-type',
          value: 'text/css',
        }],
        body: Buffer.from('.x { color: red; }').toString('base64'),
      })

      expectNotCalledWith(client.send, 'Fetch.continueResponse')
    })

    // Overrides other than content-type are recorded truthfully by CDP on
    // continueResponse, so they keep the cheaper wire release.
    it('continues when middleware changes headers other than content-type', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      client.sendWithArgs('Fetch.getResponseBody').resolves({
        body: Buffer.from('.x { color: red; }').toString('base64'),
        base64Encoded: true,
      })

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        return {
          ...response,
          body: await readStream(response.bodyStream!),
          headers: {
            ...response.headers,
            'x-custom': 'yes',
          },
        }
      })

      const handled = onRequestPaused(createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' }))

      await tick()

      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      response.responseHeaders = [{ name: 'Content-Type', value: 'application/octet-stream' }]

      await onRequestPaused(response)
      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
        responseCode: 200,
        responseHeaders: [
          { name: 'content-type', value: 'application/octet-stream' },
          { name: 'x-custom', value: 'yes' },
        ],
      })

      expectNotCalledWith(client.send, 'Fetch.fulfillRequest')
    })

    // https://github.com/cypress-io/cypress/issues/34704
    // A redirect is fulfilled with an empty body whether or not its body would
    // normally be read. EventSource bodies are streamed rather than read, so
    // that case also checks a redirect never starts Network.streamResourceContent,
    // even with streaming and capture enabled.
    it.each([
      { read: 'read', resourceType: 'Fetch', streamOptions: {} },
      { read: 'skipped', resourceType: 'EventSource', streamOptions: { shouldStreamBody: () => true, shouldCaptureBody: () => true } },
    ] as const)('fulfills a redirect whose location header middleware changed, when its body is $read', async ({ resourceType, streamOptions }) => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept, ...streamOptions })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        return {
          ...response,
          body: await readStream(response.bodyStream!),
          headers: {
            ...response.headers,
            location: '/rewritten',
          },
        }
      })

      await driveResponsePause(onRequestPaused, { requestId: 'fetch-request', networkId: 'network-1', resourceType }, {
        statusCode: 302,
        headers: [{ name: 'Location', value: '/original' }],
      })

      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 302,
        responsePhrase: 'Found',
        responseHeaders: [{ name: 'location', value: '/rewritten' }],
        body: '',
      })

      expectNotCalledWith(client.send, 'Fetch.getResponseBody')
      expectNotCalledWith(client.send, 'Fetch.continueResponse')
      expectNotCalledWith(client.send, 'Network.streamResourceContent')
    })

    // Chrome pauses these at response-received, where continueResponse's
    // headers take effect, so a changed location doesn't need a fulfill.
    it.each([
      { pause: 'a redirect status with no location', statusCode: 302, headers: [{ name: 'Date', value: 'today' }] },
      { pause: 'a location on a non-redirect status', statusCode: 201, headers: [{ name: 'Location', value: '/created' }] },
    ])('continues $pause when middleware changes the location', async ({ statusCode, headers }) => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        return { ...response, headers: { ...response.headers, location: '/rewritten' } }
      })

      await driveResponsePause(onRequestPaused, { requestId: 'fetch-request', networkId: 'network-1' }, { statusCode, headers })

      expectCalledWith(client.send, 'Fetch.getResponseBody', { requestId: 'fetch-request' })
      expectNotCalledWith(client.send, 'Fetch.fulfillRequest')

      const [[, continued]] = callsMatching(client.send, ['Fetch.continueResponse'])

      expect(continued).toMatchObject({ requestId: 'fetch-request', responseCode: statusCode })
      expect(continued.responseHeaders).toContainEqual({ name: 'location', value: '/rewritten' })
    })

    it('matches request and response pauses by fetch request id', async () => {
      const client = createClient()
      const { transport } = createTransport(client)
      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'shared.0',
        networkId: 'shared-network-id',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'shared.0',
        networkId: 'shared-network-id',
        responseStatusCode: 200,
      }))

      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'shared.0',
      })
    })

    it('correlates request and response pauses by request id when network id is absent', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const seenIds: string[] = []
      const addPendingUrlWithoutPreRequest = vi.fn()
      const { transport } = createTransport(client, { httpIntercept, addPendingUrlWithoutPreRequest })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use(async (req, next) => {
        seenIds.push(req.id)

        return next(req)
      })

      // Downloads omit networkId; Chromium still reuses the Fetch requestId across both pauses.
      const handled = onRequestPaused(createPausedRequest({
        requestId: 'download-pause-id',
        url: 'https://example.test/cypress/fixtures/records.csv',
      }))

      await tick()

      expectCalledOnceWith(addPendingUrlWithoutPreRequest, 'https://example.test/cypress/fixtures/records.csv')

      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'download-pause-id',
      })

      expect(seenIds).toStrictEqual(['download-pause-id'])

      await onRequestPaused(createPausedRequest({
        requestId: 'download-pause-id',
        url: 'https://example.test/cypress/fixtures/records.csv',
        responseStatusCode: 200,
      }))

      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'download-pause-id',
      })
    })

    it('does not pre-register urls when network id is present', async () => {
      const client = createClient()
      const addPendingUrlWithoutPreRequest = vi.fn()
      const { transport } = createTransport(client, { addPendingUrlWithoutPreRequest })
      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      expect(addPendingUrlWithoutPreRequest).not.toHaveBeenCalled()

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseStatusCode: 200,
      }))

      await handled
    })

    it('keeps concurrent requests isolated by network id', async () => {
      const client = createClient()
      const { transport } = createTransport(client)
      const onRequestPaused = await startTransport(transport, client)

      const firstHandled = onRequestPaused(createPausedRequest({
        requestId: 'first-request-pause-id',
        networkId: 'first-network-id',
      }))
      const secondHandled = onRequestPaused(createPausedRequest({
        requestId: 'second-request-pause-id',
        networkId: 'second-network-id',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'second-request-pause-id',
        networkId: 'second-network-id',
        responseStatusCode: 201,
      }))

      await onRequestPaused(createPausedRequest({
        requestId: 'first-request-pause-id',
        networkId: 'first-network-id',
        responseStatusCode: 200,
      }))

      await Promise.all([firstHandled, secondHandled])

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'first-request-pause-id',
      })

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'second-request-pause-id',
      })
    })

    it('keeps a newer redirect hop cancelable after an older hop sharing its network id finishes', async () => {
      const client = createClient()
      const onRequestCanceled = vi.fn()
      const { transport } = createTransport(client, { onRequestCanceled })
      const onRequestPaused = await startTransport(transport, client)

      const firstHandled = onRequestPaused(createPausedRequest({
        requestId: 'first-request-pause-id',
        networkId: 'shared-network-id',
        url: 'https://example.test/redirect',
      }))

      await tick()

      const secondHandled = onRequestPaused(createPausedRequest({
        requestId: 'second-request-pause-id',
        networkId: 'shared-network-id',
        url: 'https://example.test/final',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'first-request-pause-id',
        networkId: 'shared-network-id',
        url: 'https://example.test/redirect',
        responseStatusCode: 301,
      }))

      await firstHandled

      onLoadingFailed(client, { requestId: 'shared-network-id', canceled: true })

      await secondHandled

      expectCalledOnceWith(onRequestCanceled, 'shared-network-id')
      expectNotCalledWith(client.send, 'Fetch.continueResponse', { requestId: 'second-request-pause-id' })
    })

    it('fails the flow with ESOCKETTIMEDOUT when a request handler\'s responseTimeout elapses before headers arrive', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)
      let upstreamError: (Error & { code?: string }) | undefined

      httpIntercept.use(async (req, next) => {
        try {
          return await next({ ...req, responseTimeout: 45000 })
        } catch (err) {
          upstreamError = err as Error

          throw err
        }
      })

      vi.useFakeTimers({ shouldAdvanceTime: false })

      try {
        const handled = onRequestPaused(createPausedRequest({
          requestId: 'fetch-request',
          networkId: 'network-1',
          resourceType: 'XHR',
        }))

        await vi.advanceTimersByTimeAsync(44999)

        expect(upstreamError).toBeUndefined()

        await vi.advanceTimersByTimeAsync(1)
        await handled
      } finally {
        vi.useRealTimers()
      }

      expect(upstreamError?.code).toBe('ESOCKETTIMEDOUT')
      expect(transport['inFlightRequests'].size).toBe(0)
    })

    it('waits for a response pause however long the origin takes to send headers when no responseTimeout is set', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      const client = createClient()
      const { transport } = createTransport(client)
      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        resourceType: 'XHR',
      }))

      await vi.advanceTimersByTimeAsync(5 * 60_000)

      expectNotCalledWith(client.send, 'Fetch.continueResponse')

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        resourceType: 'XHR',
        responseStatusCode: 200,
      }))

      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      })
    })

    it('continues unmatched response pauses so the browser is not left paused', async () => {
      const client = createClient()
      const { transport } = createTransport(client)
      const onRequestPaused = await startTransport(transport, client)

      await onRequestPaused(createPausedRequest({
        requestId: 'response-pause-id',
        responseStatusCode: 204,
      }))

      expectCalledOnceWith(client.send, 'Fetch.continueResponse', {
        requestId: 'response-pause-id',
      })
    })

    it('fails unmatched response error pauses so the browser is not left paused', async () => {
      const client = createClient()
      const { transport } = createTransport(client)
      const onRequestPaused = await startTransport(transport, client)

      await onRequestPaused(createPausedRequest({
        requestId: 'response-pause-id',
        responseErrorReason: 'Aborted',
      }))

      expectCalledOnceWith(client.send, 'Fetch.failRequest', {
        requestId: 'response-pause-id',
        errorReason: 'Aborted',
      })

      expectNotCalledWith(client.send, 'Fetch.continueResponse')
    })

    it('treats status code 0 as a response pause', async () => {
      const client = createClient()
      const { transport } = createTransport(client)
      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'shared.0',
        networkId: 'shared-network-id',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'shared.0',
        networkId: 'shared-network-id',
        responseStatusCode: 0,
      }))

      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'shared.0',
      })
    })

    it('merges set-cookie from the Network extraInfo event into the response pause headers', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport, networkExtraInfo } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      response.responseHeaders = [
        { name: 'Content-Type', value: 'text/plain' },
        // superseded by the raw wire headers from the extraInfo event
        { name: 'Set-Cookie', value: 'stale=1' },
      ]

      // devtools folds multiple Set-Cookie values into one newline-separated string
      networkExtraInfo.responseExtraInfo.mockResolvedValue({
        requestId: 'network-1',
        headers: {
          'Set-Cookie': 'foo1=bar1; Domain=foobar.com\nfoo2=bar2',
        },
      })

      let seenResponseHeaders

      httpIntercept.use(async (req, next) => {
        const res = await next(req)

        seenResponseHeaders = { ...res.headers }

        return res
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(request, 'session-1')

      await tick()
      await onRequestPaused(response, 'session-1')
      await handled

      expectCalledOnceWith(networkExtraInfo.responseExtraInfo, 'network-1', 'session-1')

      expect(seenResponseHeaders).toStrictEqual({
        'content-type': 'text/plain',
        'set-cookie': ['foo1=bar1; Domain=foobar.com', 'foo2=bar2'],
      })

      // Middleware left the response untouched, so continueResponse omits responseHeaders.
      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      }, 'session-1')
    })

    it('exposes merged set-cookie headers to the intercept middleware', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport, networkExtraInfo } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      response.responseHeaders = [{ name: 'Content-Type', value: 'text/plain' }]

      networkExtraInfo.responseExtraInfo.mockResolvedValue({
        requestId: 'network-1',
        headers: {
          'Set-Cookie': 'foo1=bar1; Domain=foobar.com\nfoo2=bar2',
        },
      })

      let seenResponseHeaders

      httpIntercept.use(async (req, next) => {
        const res = await next(req)

        seenResponseHeaders = { ...res.headers }

        return { ...res, body: 'ok' }
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(request)

      await tick()
      await onRequestPaused(response)
      await handled

      expect(seenResponseHeaders).toStrictEqual({
        'content-type': 'text/plain',
        'set-cookie': ['foo1=bar1; Domain=foobar.com', 'foo2=bar2'],
      })

      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 200,
        responsePhrase: 'OK',
        responseHeaders: [{
          name: 'content-type',
          value: 'text/plain',
        }, {
          name: 'set-cookie',
          value: 'foo1=bar1; Domain=foobar.com',
        }, {
          name: 'set-cookie',
          value: 'foo2=bar2',
        }],
        body: Buffer.from('ok').toString('base64'),
      })
    })

    describe('syncing set-cookie changes into the cookie store', () => {
      // Drives one request through a response handler and returns the CDP calls
      // the transport made to sync the handler's Set-Cookie edits to Chrome
      async function runWithSetCookie (options: {
        // the origin's Set-Cookie header; omitted when it sent none
        setCookie?: string
        // a response handler's edit to the Set-Cookie lines
        rewrite?: (setCookie: string[]) => string[]
        body?: string
        // the url a request handler rewrites req.url to
        rewriteUrl?: string
        // Network.responseReceivedExtraInfo never arrived for the request
        extraInfoUnavailable?: boolean
        // the origin's Set-Cookie lines Chrome refused to store
        blockedCookies?: string[]
        cookiePartitionKey?: Protocol.Network.CookiePartitionKey
        cookiePartitionKeyOpaque?: boolean
        // Chrome's cookie store after the origin's headers; defaults to every
        // origin cookie, as for a credentialed request
        chromeCookieStore?: ChromeStoreCookie[]
        // Network.getAllCookies rejects, as it does once the target has closed
        storeUnavailable?: boolean
        // Network.setCookie and Network.deleteCookies both reject
        cookieWritesFail?: boolean
        // a cy.intercept route matched the request, so the transport reads
        // Chrome's store as it continues the request
        routeMatched?: boolean
        // what that read returns, or a reply that never settles; it rejects when
        // set to an Error
        cookieStoreWhenContinued?: Protocol.Network.Cookie[] | Error | Promise<never>
        // for stubbing CDP replies and inspecting calls mid-run
        client?: ReturnType<typeof createClient>
      }) {
        const client = options.client ?? createClient()
        const httpIntercept = new HttpIntercept(createCdpFetchCodec())
        const { transport, networkExtraInfo } = createTransport(client, { httpIntercept })
        const url = 'https://example.test/'
        const responseUrl = options.rewriteUrl ?? url
        // Fetch reuses one requestId across the request and response stages
        const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', url })
        const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', url: responseUrl, responseStatusCode: 200 })

        response.responseHeaders = [{ name: 'Content-Type', value: 'text/plain' }]

        // Chrome stores a cookie without Domain= as host-only on the response
        // host; a fixture that sets Domain= must pass chromeCookieStore itself
        const responseHostname = new URL(responseUrl).hostname
        const originCookies = (options.setCookie?.split('\n') ?? []).map((line) => {
          const [name, value] = line.split(';')[0].split('=')

          return { name, value, path: '/', domain: responseHostname }
        })

        // the first read is the one made as the request is continued, when a
        // route matched; every later read is the sync's own
        let reads = 0

        client.sendWithArgs('Network.getAllCookies').callsFake(() => {
          if (options.routeMatched && reads++ === 0) {
            const { cookieStoreWhenContinued: store = [] } = options

            if (store instanceof Promise) return store

            return store instanceof Error ? Promise.reject(store) : Promise.resolve({ cookies: store })
          }

          return options.storeUnavailable
            ? Promise.reject(new Error('No target with given id found'))
            : Promise.resolve({ cookies: options.chromeCookieStore ?? originCookies })
        })

        if (options.cookieWritesFail) {
          client.sendWithArgs('Network.setCookie').rejects(new Error('Sanitizing cookie failed'))
          client.sendWithArgs('Network.deleteCookies').rejects(new Error('Sanitizing cookie failed'))
        }

        const headers: Protocol.Network.Headers = options.setCookie !== undefined ? { 'Set-Cookie': options.setCookie } : {}

        networkExtraInfo.responseExtraInfo.mockImplementation(async () => {
          return options.extraInfoUnavailable ? undefined : {
            requestId: 'network-1',
            headers,
            // the reason is arbitrary; the transport only reads cookieLine
            blockedCookies: (options.blockedCookies ?? []).map((cookieLine) => ({ cookieLine, blockedReasons: ['SameSiteLax'] })),
            ...(options.cookiePartitionKey ? { cookiePartitionKey: options.cookiePartitionKey } : {}),
            ...(options.cookiePartitionKeyOpaque ? { cookiePartitionKeyOpaque: true } : {}),
          }
        })

        httpIntercept.use(async (req, next) => {
          const res = await next({
            ...req,
            ...(options.rewriteUrl ? { url: options.rewriteUrl } : {}),
            ...(options.routeMatched ? { hadMatchingRoutes: true } : {}),
          })
          const setCookie = ([] as string[]).concat(res.headers?.['set-cookie'] ?? [])

          return {
            ...res,
            ...(options.rewrite ? { headers: { ...res.headers, 'set-cookie': options.rewrite(setCookie) } } : {}),
            ...(options.body !== undefined ? { body: options.body } : {}),
          }
        })

        const onRequestPaused = await startTransport(transport, client)
        const handled = onRequestPaused(request, 'session-1')

        await tick()
        await onRequestPaused(response, 'session-1')
        await handled

        const methods = client.send.mock.calls.map(([method]) => method)

        return { client, methods, networkExtraInfo }
      }

      // Holds the cookie command's reply open to check the response stays paused
      // until it settles, or the page could read the origin's cookies. Send order
      // alone would pass even if the transport didn't await the command.
      async function expectResponseHeldForCookieCommand (
        cookieCommand: 'Network.setCookie' | 'Network.deleteCookies',
        release: 'Fetch.continueResponse' | 'Fetch.fulfillRequest',
        options: Parameters<typeof runWithSetCookie>[0],
      ) {
        const client = createClient()
        const pending = Promise.withResolvers<any>()

        client.sendWithArgs(cookieCommand).returns(pending.promise)

        const run = runWithSetCookie({ ...options, client })

        // the transport is now blocked on the cookie command's reply
        await vi.waitFor(() => expectCalledWith(client.send, cookieCommand, anyArg, 'session-1'))
        expectNotCalledWith(client.send, release)

        pending.resolve({})
        const result = await run

        expectCalledWith(client.send, release, anyArg, 'session-1')

        return result
      }

      it('writes a rewritten cookie on the response session before continuing the response', async () => {
        const { client } = await expectResponseHeldForCookieCommand('Network.setCookie', 'Fetch.continueResponse', {
          setCookie: 'foo=from-origin; Path=/',
          rewrite: () => ['foo=from-handler; Path=/'],
        })

        expectCalledWith(client.send, 'Network.setCookie', {
          name: 'foo',
          value: 'from-handler',
          url: 'https://example.test/',
          path: '/',
          secure: false,
          httpOnly: false,
        }, 'session-1')
      })

      it('does not read or write the cookie store when the handler did not change set-cookie', async () => {
        const { client } = await runWithSetCookie({ setCookie: 'foo=from-origin; Path=/' })

        expectNotCalledWith(client.send, 'Network.getAllCookies')
        expectNotCalledWith(client.send, 'Network.setCookie')
        expectNotCalledWith(client.send, 'Network.deleteCookies')
      })

      it('removes a dropped cookie before fulfilling, leaving the rest to the fulfilled headers', async () => {
        const { client } = await expectResponseHeldForCookieCommand('Network.deleteCookies', 'Fetch.fulfillRequest', {
          setCookie: 'dropped=from-origin; Path=/\nkept=from-origin; Path=/',
          rewrite: () => ['kept=from-handler; Path=/'],
          body: 'stubbed',
        })

        expectNotCalledWith(client.send, 'Network.setCookie')
        expect(callsMatching(client.send, ['Network.deleteCookies'])).toHaveLength(1)
        expectCalledWith(client.send, 'Network.deleteCookies', {
          name: 'dropped',
          domain: 'example.test',
          path: '/',
        }, 'session-1')
      })

      describe('reading the store as a request a route matched is continued', () => {
        const heldBefore: Protocol.Network.Cookie = {
          name: 'foo',
          value: 'from-before',
          domain: 'example.test',
          path: '/',
          expires: Date.parse('2030-01-01T00:00:00Z') / 1000,
          size: 14,
          httpOnly: false,
          secure: false,
          session: false,
          priority: 'Medium',
          sourceScheme: 'Secure',
          sourcePort: 443,
        }

        // Chrome answers the read before it stores the response's cookies only
        // while the read is sent first, with nothing awaited before the continue
        it('sends the read just before continuing the request, without waiting for its reply', async () => {
          const { methods, client } = await runWithSetCookie({
            setCookie: 'foo=from-origin; Path=/',
            routeMatched: true,
            cookieStoreWhenContinued: new Promise<never>(() => {}),
          })

          const continueIndex = methods.indexOf('Fetch.continueRequest')

          expect(methods[continueIndex - 1]).toBe('Network.getAllCookies')
          expect(client.send.mock.calls[continueIndex - 1]).toEqual(['Network.getAllCookies', undefined, 'session-1'])
        })

        it('does not read the store for a request no route matched', async () => {
          const { methods } = await runWithSetCookie({
            setCookie: 'foo=from-origin; Path=/',
            rewrite: () => [],
          })

          expect(methods.slice(0, methods.indexOf('Fetch.continueRequest'))).not.toContain('Network.getAllCookies')
        })

        it('puts back the cookie the origin\'s header overwrote when the handler drops it', async () => {
          const { client } = await expectResponseHeldForCookieCommand('Network.setCookie', 'Fetch.continueResponse', {
            setCookie: 'foo=from-origin; Path=/',
            rewrite: () => [],
            routeMatched: true,
            cookieStoreWhenContinued: [heldBefore],
          })

          const cookieCommands = client.send.mock.calls.filter(([method]) => method === 'Network.deleteCookies' || method === 'Network.setCookie')

          expect(cookieCommands).toEqual([
            ['Network.deleteCookies', expect.objectContaining({ name: 'foo' }), 'session-1'],
            ['Network.setCookie', expect.objectContaining({ name: 'foo', value: 'from-before', expires: heldBefore.expires }), 'session-1'],
          ])
        })

        // a request sent without credentials: Chrome ignored the origin's
        // foo=from-before, so the stored foo=from-before is the earlier cookie
        it('keeps a cookie the origin re-sent unchanged when the handler drops it', async () => {
          const { client } = await runWithSetCookie({
            setCookie: 'foo=from-before; Path=/',
            rewrite: () => [],
            routeMatched: true,
            cookieStoreWhenContinued: [heldBefore],
          })

          expect(callsMatching(client.send, ['Network.setCookie'])).toEqual([
            ['Network.setCookie', expect.objectContaining({ name: 'foo', value: 'from-before', expires: heldBefore.expires }), 'session-1'],
          ])
        })

        // deleting the origin's cookie without the earlier one to put back
        // would leave the page without a cookie it had
        it('leaves the cookie store alone when the read fails', async () => {
          const { client, methods } = await runWithSetCookie({
            setCookie: 'foo=from-origin; Path=/',
            rewrite: () => [],
            routeMatched: true,
            cookieStoreWhenContinued: new Error('No target with given id found'),
          })

          expectNotCalledWith(client.send, 'Network.deleteCookies')
          expectNotCalledWith(client.send, 'Network.setCookie')
          expect(methods).toContain('Fetch.continueResponse')
        })
      })

      it('passes the lines Chrome blocked to the planner, which then leaves the stored cookie alone', async () => {
        const { client } = await runWithSetCookie({
          setCookie: 'foo=from-origin; Path=/',
          blockedCookies: ['foo=from-origin; Path=/'],
          rewrite: () => [],
        })

        expectNotCalledWith(client.send, 'Network.deleteCookies')
      })

      describe('partitioned cookies', () => {
        const cookiePartitionKey = { topLevelSite: 'https://app.test', hasCrossSiteAncestor: true }
        const partitioned = {
          setCookie: 'foo=from-origin; Path=/; Secure; SameSite=None; Partitioned',
          rewrite: () => ['foo=from-handler; Path=/; Secure; SameSite=None; Partitioned'],
          chromeCookieStore: [{ name: 'foo', value: 'from-origin', path: '/', domain: 'example.test', partitionKey: cookiePartitionKey }],
          cookiePartitionKey,
        }

        it('writes a rewritten cookie into the partition the extraInfo reported', async () => {
          const { client } = await runWithSetCookie(partitioned)

          expect(callsMatching(client.send, ['Network.setCookie'])).toEqual([
            ['Network.setCookie', expect.objectContaining({ name: 'foo', value: 'from-handler', partitionKey: cookiePartitionKey }), 'session-1'],
          ])
        })

        // an opaque key can't address the partition, and writing the cookie
        // unpartitioned would put it in a different cookie jar
        it('leaves the cookie alone when the partition key is opaque', async () => {
          const { client } = await runWithSetCookie({ ...partitioned, cookiePartitionKeyOpaque: true })

          expectNotCalledWith(client.send, 'Network.setCookie')
        })
      })

      it('still releases the response when a cookie write fails', async () => {
        const { client, methods } = await runWithSetCookie({
          setCookie: 'foo=from-origin; Path=/',
          rewrite: () => ['bar=from-handler; Path=/'],
          cookieWritesFail: true,
        })

        expectCalledWith(client.send, 'Network.deleteCookies', anyArg, 'session-1')
        expectCalledWith(client.send, 'Network.setCookie', anyArg, 'session-1')
        expect(methods).toContain('Fetch.continueResponse')
      })

      it('writes a cookie the handler added to a response the origin sent no set-cookie on', async () => {
        const { client } = await expectResponseHeldForCookieCommand('Network.setCookie', 'Fetch.continueResponse', {
          rewrite: () => ['added=from-handler; Path=/'],
        })

        expectCalledWith(client.send, 'Network.setCookie', {
          name: 'added',
          value: 'from-handler',
          url: 'https://example.test/',
          path: '/',
          secure: false,
          httpOnly: false,
        }, 'session-1')
      })

      // with no record of what Chrome stored or blocked, writing the handler's
      // cookies could store one Chrome refused
      it('leaves the cookie store alone when the extraInfo never arrived', async () => {
        const { client } = await runWithSetCookie({
          extraInfoUnavailable: true,
          rewrite: () => ['added=from-handler; Path=/'],
        })

        expectNotCalledWith(client.send, 'Network.setCookie')
      })

      it('leaves the cookie store alone when it cannot be read', async () => {
        const { client, methods } = await runWithSetCookie({
          setCookie: 'foo=from-origin; Path=/',
          rewrite: () => ['foo=from-handler; Path=/'],
          storeUnavailable: true,
        })

        expectNotCalledWith(client.send, 'Network.setCookie')
        expect(methods).toContain('Fetch.continueResponse')
      })

      it('syncs against the url a request handler rewrote req.url to', async () => {
        const { client } = await runWithSetCookie({
          setCookie: 'foo=from-origin; Path=/\nbar=from-origin; Path=/',
          rewrite: () => ['bar=from-handler; Path=/'],
          rewriteUrl: 'https://other.test/v2/',
        })

        // Chrome stored the origin's cookies against the rewritten url
        expectCalledWith(client.send, 'Fetch.continueRequest', {
          requestId: 'fetch-request',
          url: 'https://other.test/v2/',
        }, 'session-1')

        // the handler dropped foo, so it's removed from other.test, not example.test
        expectCalledWith(client.send, 'Network.deleteCookies', {
          name: 'foo',
          domain: 'other.test',
          path: '/',
        }, 'session-1')

        // the handler's value for bar is written against the rewritten url
        expectCalledWith(client.send, 'Network.setCookie', {
          name: 'bar',
          value: 'from-handler',
          url: 'https://other.test/v2/',
          path: '/',
          secure: false,
          httpOnly: false,
        }, 'session-1')
      })
    })

    it('keeps the response pause headers when the extraInfo carries no set-cookie', async () => {
      const client = createClient()
      const { transport, networkExtraInfo } = createTransport(client)
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      response.responseHeaders = [{ name: 'Content-Type', value: 'text/plain' }]

      networkExtraInfo.responseExtraInfo.mockResolvedValue({
        requestId: 'network-1',
        headers: {
          'x-other': '1',
        },
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(request)

      await tick()
      await onRequestPaused(response)
      await handled

      // Nothing changed the headers, so continueResponse omits the field.
      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      })
    })

    it('releases the response pause when reset rejects the flow during the set-cookie merge', async () => {
      const client = createClient()
      const { transport, networkExtraInfo } = createTransport(client)

      let releaseMerge!: () => void

      // hold the merge open like a parked extraInfo waiter would
      networkExtraInfo.responseExtraInfo.mockImplementation(() => {
        return new Promise((resolve) => {
          releaseMerge = () => resolve(undefined)
        })
      })

      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      const responseHandled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseStatusCode: 200,
      }))

      await tick()

      transport.reset()
      releaseMerge()

      await responseHandled
      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      })
    })

    it('does not clear extraInfo tracking when a flow completes successfully', async () => {
      const client = createClient()
      const { transport, networkExtraInfo } = createTransport(client)
      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'shared-network-id',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'shared-network-id',
        responseStatusCode: 302,
      }))

      await handled

      // redirect hops reuse the network id — the next hop's Network events may
      // already be tracked, and wiping here would drop that hop's Set-Cookie
      expect(networkExtraInfo.clear).not.toHaveBeenCalled()
    })

    // The MITM path performs the upstream request itself, so cy.intercept sees
    // Node's own connection error. The middleware must see the same thing here.
    it('rejects a response error pause with the Node-shaped network error', async () => {
      const client = createClient()
      let capturedError: (Error & { code?: string }) | undefined

      const httpIntercept = {
        handle: async (request: any, next: (outbound: any) => Promise<any>) => {
          try {
            return await next(request)
          } catch (err) {
            capturedError = err as Error & { code?: string }

            throw err
          }
        },
      }

      const { transport } = createTransport(client, { httpIntercept: httpIntercept as any })
      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        url: 'http://127.0.0.1:3333/should-err',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        url: 'http://127.0.0.1:3333/should-err',
        responseErrorReason: 'ConnectionRefused',
      }))

      await handled

      expect(capturedError?.message).toBe('connect ECONNREFUSED 127.0.0.1:3333')
      expect(capturedError?.code).toBe('ECONNREFUSED')
    })

    it('clears extraInfo tracking when the flow ends in a response error pause', async () => {
      const client = createClient()
      const { transport, networkExtraInfo } = createTransport(client)
      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseErrorReason: 'Failed',
      }))

      await handled

      // an errored flow gets no more pauses, so nothing else consumes its tracking
      expectCalledWith(networkExtraInfo.clear, 'network-1')
    })

    it('clears extraInfo tracking for unmatched response pauses', async () => {
      const client = createClient()
      const { transport, networkExtraInfo } = createTransport(client)
      const onRequestPaused = await startTransport(transport, client)

      // no request pause ever registered this network id
      await onRequestPaused(createPausedRequest({
        requestId: 'unmatched-response',
        networkId: 'network-9',
        responseStatusCode: 200,
      }))

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'unmatched-response',
      })

      expectCalledWith(networkExtraInfo.clear, 'network-9')
    })

    it('sends a URL override when middleware mutates the neutral request URL', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use((req, next) => {
        return next({
          ...req,
          url: 'https://example.test/mutated',
        })
      })

      const handled = onRequestPaused(request)

      await tick()

      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
        url: 'https://example.test/mutated',
      })

      await onRequestPaused(response)

      await handled
    })

    it('sends header, method, and body overrides when middleware mutates the request', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use((req, next) => {
        return next({
          ...req,
          method: 'POST',
          headers: {
            'accept-encoding': 'gzip, deflate',
            authorization: 'Basic abc123',
            cookie: 'session=1',
          },
          body: 'payload',
        })
      })

      const handled = onRequestPaused(request)

      await tick()

      // postData is a CDP binary param: base64 of the utf8 body, not the body
      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
        method: 'POST',
        postData: Buffer.from('payload', 'utf8').toString('base64'),
        headers: [{
          name: 'accept-encoding',
          value: 'gzip, deflate',
        }, {
          name: 'authorization',
          value: 'Basic abc123',
        }, {
          name: 'cookie',
          value: 'session=1',
        }],
      })

      await onRequestPaused(response)
      await handled
    })

    it('sends header overrides when middleware mutates request headers in place', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })
      const onRequestPaused = await startTransport(transport, client)

      request.request.headers = {
        accept: '*/*',
      }

      httpIntercept.use((req, next) => {
        req.headers!['accept-encoding'] = 'gzip, deflate'

        return next(req)
      })

      const handled = onRequestPaused(request)

      await tick()

      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
        headers: [{
          name: 'accept',
          value: '*/*',
        }, {
          name: 'accept-encoding',
          value: 'gzip, deflate',
        }],
      })

      await onRequestPaused(response)
      await handled
    })

    it('continues the response pause when continueResponse fails after handle', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())

      httpIntercept.use(async (req, next) => {
        return { ...await next(req), statusCode: 500 }
      })

      const responseHeaders = [{ name: 'content-type', value: 'text/plain' }]

      client.sendWithArgs('Fetch.continueResponse', { requestId: 'fetch-request', responseCode: 500, responseHeaders }).rejects(new Error('continueResponse failed'))
      const { transport } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      response.responseHeaders = responseHeaders

      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(request)

      await tick()
      await onRequestPaused(response)
      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
        responseCode: 500,
        responseHeaders,
      })

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      })
    })

    it('continues the request with byte-accurate base64 when middleware sets a Buffer body', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      // bytes that a utf8 string round-trip would corrupt
      const binaryBody = Buffer.from([0x23, 0x02, 0xff, 0x00, 0x9c])

      httpIntercept.use(async (req, next) => {
        req.body = binaryBody

        return next(req)
      })

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()
      await onRequestPaused(createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 }))
      await handled

      const continueArgs = client.send.mock.calls.find((call) => call[0] === 'Fetch.continueRequest')?.[1]

      expect(continueArgs).toHaveProperty('postData', binaryBody.toString('base64'))
    })

    it('fails the request pause when middleware requests a network error', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use(async () => {
        // cy.intercept forceNetworkError tags its error so the transport maps
        // it to Fetch.failRequest instead of releasing the pause untouched
        const err: Error & { isForceNetworkError?: boolean } = new Error('forceNetworkError called')

        err.isForceNetworkError = true
        throw err
      })

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      expectCalledWith(client.send, 'Fetch.failRequest', {
        requestId: 'fetch-request',
        errorReason: 'Failed',
      })

      expectNotCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
      })
    })

    it('fails the response pause when a response handler requests a network error', async () => {
      // res.send({ forceNetworkError: true }) raises after the request has
      // continued, so the pause in hand is the response one — it must still
      // reach the page as a network error, not as the origin's response
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use(async (req, next) => {
        await next(req)

        const err: Error & { isForceNetworkError?: boolean } = new Error('forceNetworkError called')

        err.isForceNetworkError = true
        throw err
      })

      const handled = onRequestPaused(createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' }))

      await tick()
      await onRequestPaused(createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 }))
      await handled

      expectCalledWith(client.send, 'Fetch.failRequest', {
        requestId: 'fetch-request',
        errorReason: 'Failed',
      })

      expectNotCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      })
    })

    it('continues the request pause when middleware fails before the terminal path', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use(async () => {
        throw new Error('middleware failed')
      })

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
      })

      expectNotCalledWith(client.send, 'Fetch.continueResponse')
    })

    it('fulfills the request pause when middleware returns a response without calling next', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use(async (req) => {
        return {
          ...req,
          body: 'created',
          headers: {
            'content-type': 'text/plain',
          },
          statusCode: 201,
        }
      })

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 201,
        responsePhrase: 'Created',
        responseHeaders: [{
          name: 'content-type',
          value: 'text/plain',
        }],
        body: Buffer.from('created').toString('base64'),
      })

      expectNotCalledWith(client.send, 'Fetch.continueResponse')
    })

    it('continues the response pause without running the intercept pipeline when the eager body fetch fails', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const middlewareSawResponse = vi.fn()
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)
      const unhandled = vi.fn()

      client.sendWithArgs('Fetch.getResponseBody').rejects(new Error('Invalid InterceptionId.'))

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        middlewareSawResponse(response)

        return response
      })

      process.on('unhandledRejection', unhandled)

      try {
        const handled = onRequestPaused(createPausedRequest({
          requestId: 'fetch-request',
          networkId: 'network-1',
        }))

        await tick()

        await onRequestPaused(createPausedRequest({
          requestId: 'fetch-request',
          networkId: 'network-1',
          responseStatusCode: 200,
        }))

        await handled
        await new Promise((resolve) => setImmediate(resolve))

        expect(unhandled).not.toHaveBeenCalled()
      } finally {
        process.removeListener('unhandledRejection', unhandled)
      }

      // the eager fetch rejects before deferred.resolve, so the response never
      // reaches the intercept pipeline
      expect(middlewareSawResponse).not.toHaveBeenCalled()

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      })

      expectNotCalledWith(client.send, 'Fetch.fulfillRequest')
    })

    it('hands middleware an empty body for redirect pauses instead of asking CDP for one', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const middlewareSawResponse = vi.fn()
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        middlewareSawResponse({
          body: await readStream(response.bodyStream!),
          bodySkipped: response.bodySkipped,
        })

        return response
      })

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      const response = createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseStatusCode: 302,
      })

      response.responseHeaders = [{ name: 'location', value: 'https://example.test/next' }]

      await onRequestPaused(response)

      await handled

      expectNotCalledWith(client.send, 'Fetch.getResponseBody')

      // Redirects are materialized and are not marked skipped:
      // MaybeSendRedirectToClient ends every 3xx-with-location before the
      // capture stage, so the marker would have no reader.
      expectCalledWith(middlewareSawResponse, {
        body: '',
        bodySkipped: undefined,
      })

      // Middleware left the redirect's headers untouched, so continueResponse
      // omits the field and CDP keeps the browser's original location header.
      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      })
    })

    // https://github.com/cypress-io/cypress/issues/35666
    it('fulfills an empty document when middleware removes its X-Frame-Options', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        return { ...response, body: undefined, headers: { date: 'Wed, 09 Dec 2026 16:29:02 GMT' } }
      })

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        url: 'https://app.example.test/login?error',
      }))

      await tick()

      const response = createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        url: 'https://app.example.test/login?error',
        responseStatusCode: 403,
      })

      response.responseHeaders = [
        { name: 'X-Frame-Options', value: 'DENY' },
        { name: 'Content-Length', value: '0' },
        { name: 'Date', value: 'Wed, 09 Dec 2026 16:29:02 GMT' },
      ]

      await onRequestPaused(response)

      await handled

      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 403,
        responsePhrase: 'Forbidden',
        responseHeaders: [{ name: 'date', value: 'Wed, 09 Dec 2026 16:29:02 GMT' }],
      })

      expectNotCalledWith(client.send, 'Fetch.continueResponse')
    })

    it('fetches the response body while the pause is still valid, even when nothing reads it', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      client.sendWithArgs('Fetch.getResponseBody').resolves({
        body: Buffer.from('origin').toString('base64'),
        base64Encoded: true,
      })

      httpIntercept.use(async (req, next) => next(req))

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseStatusCode: 200,
      }))

      await handled

      expectCalledWith(client.send, 'Fetch.getResponseBody', {
        requestId: 'fetch-request',
      })
    })

    // Fetch.getResponseBody never resolves for a never-ending body (SSE), so
    // a deny-listed response pause must skip the eager fetch entirely instead
    // of wedging the pause (#34470).
    it('skips the eager body fetch and continues untouched for a deny-listed (SSE) response pause', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const middlewareSawResponse = vi.fn()
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        middlewareSawResponse({
          body: await readStream(response.bodyStream!),
          bodySkipped: response.bodySkipped,
        })

        return response
      })

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      const response = createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseStatusCode: 200,
      })

      response.responseHeaders = [{ name: 'content-type', value: 'text/event-stream' }]

      await onRequestPaused(response)

      await handled

      expectNotCalledWith(client.send, 'Fetch.getResponseBody')

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      })

      expectCalledWith(middlewareSawResponse, {
        body: '',
        bodySkipped: true,
      })
    })

    it('fulfills a stream-classified response when middleware sets a stub body', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        return { ...response, body: 'stubbed' }
      })

      await driveResponsePause(onRequestPaused, {
        requestId: 'fetch-request',
        networkId: 'network-1',
        resourceType: 'Fetch',
      }, { headers: [{ name: 'content-type', value: 'text/event-stream' }] })

      expectNotCalledWith(client.send, 'Fetch.getResponseBody')

      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 200,
        responsePhrase: 'OK',
        responseHeaders: [{ name: 'content-type', value: 'text/event-stream' }],
        body: Buffer.from('stubbed').toString('base64'),
      })
    })

    // network-runtime composes shouldStreamBody's hasMatchingRoute from cy.intercept's
    // matchRoutes — simulated here with a closure standing in for that
    // composition, since matchRoutes itself is out of scope for this phase.
    it('materializes the body when the shouldStreamBody option reports false, overriding the stream default', async () => {
      const client = createClient()
      const shouldStreamBody = vi.fn(() => false)
      const { transport } = createTransport(client, { shouldStreamBody })
      const onRequestPaused = await startTransport(transport, client)

      client.sendWithArgs('Fetch.getResponseBody').resolves({
        body: Buffer.from('origin').toString('base64'),
        base64Encoded: true,
      })

      // Would classify 'stream' by default (deny-listed) — the option must win.
      const response = await driveResponsePause(onRequestPaused, {
        requestId: 'fetch-request',
        networkId: 'network-1',
      }, { headers: [{ name: 'content-type', value: 'text/event-stream' }] })

      expectCalledWith(shouldStreamBody, response)

      expectCalledWith(client.send, 'Fetch.getResponseBody', {
        requestId: 'fetch-request',
      })
    })

    // network-runtime's real request-stage middleware (SetMatchingRoutes) sets
    // req.matchingRoutes; the synthetic codec threads that into hadMatchingRoutes
    // on the neutral request once middleware has run (M4). This pins the wiring
    // from there through to the response pause's shouldStreamBody call, using a
    // stand-in middleware in place of the real net-stubbing pipeline.
    it('threads a request-stage route match through to shouldStreamBody as hasMatchingRoute', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const shouldStreamBody = vi.fn(() => false)
      const { transport } = createTransport(client, { httpIntercept, shouldStreamBody })
      const onRequestPaused = await startTransport(transport, client)

      client.sendWithArgs('Fetch.getResponseBody').resolves({
        body: Buffer.from('origin').toString('base64'),
        base64Encoded: true,
      })

      httpIntercept.use((req, next) => next({ ...req, hadMatchingRoutes: true }))

      await driveResponsePause(onRequestPaused, {
        requestId: 'fetch-request',
        networkId: 'network-1',
      })

      expectCalledWith(shouldStreamBody, anyArg, { hasMatchingRoute: true, isSyncRequest: false })
    })

    // request middleware strips the header before the request continues, so
    // only the request-stage pause carries it
    for (const [name, requestHeaders, isSyncRequest] of [
      ['a synchronous XHR', { 'X-Cypress-Is-Sync-Request': 'true' }, true],
      ['an asynchronous XHR', {}, false],
    ] as const) {
      it(`reports ${name} to shouldStreamBody from the request-stage headers`, async () => {
        const client = createClient()
        const shouldStreamBody = vi.fn(() => true)
        const { transport } = createTransport(client, { shouldStreamBody })
        const onRequestPaused = await startTransport(transport, client)

        const handled = onRequestPaused(createPausedRequest({
          requestId: 'fetch-request',
          networkId: 'network-1',
          resourceType: 'XHR',
          requestHeaders,
        }))

        await tick()

        await onRequestPaused(createPausedRequest({
          requestId: 'fetch-request',
          networkId: 'network-1',
          resourceType: 'XHR',
          responseStatusCode: 200,
        }))

        await handled

        expectCalledWith(shouldStreamBody, anyArg, { hasMatchingRoute: false, isSyncRequest })
      })
    }

    describe('body capture arming', () => {
      it('arms the capture pump for a stream-classified response when shouldCaptureBody opts in', async () => {
        const client = createClient()
        const { httpIntercept, getResponse } = captureRawResponseIntercept()

        const { transport } = createTransport(client, {
          httpIntercept,
          shouldStreamBody: () => true,
          shouldCaptureBody: () => true,
        })
        const onRequestPaused = await startTransport(transport, client)

        await driveResponsePause(onRequestPaused, {
          requestId: 'fetch-request',
          networkId: 'network-1',
        }, {}, 'session-1')

        expectCalledWith(client.send, 'Network.streamResourceContent', {
          requestId: 'network-1',
        }, 'session-1')

        // The load-bearing invariant: nothing flows over Network.dataReceived
        // until the pause is released, so an arm sent after continueResponse
        // would lose the opening bytes.
        const armIndex = client.send.mock.calls.findIndex((call) => call[0] === 'Network.streamResourceContent')
        const releaseIndex = client.send.mock.calls.findIndex((call) => call[0] === 'Fetch.continueResponse')

        expect(armIndex).toBeGreaterThan(-1)
        expect(releaseIndex).toBeGreaterThan(armIndex)

        expect(getResponse().captureStream).toEqual(expect.anything())

        const chunks: Buffer[] = []

        getResponse().captureStream.on('data', (chunk: Buffer) => chunks.push(chunk))

        const dataReceivedHandler = handlersFor(client, 'Network.dataReceived')[0]

        dataReceivedHandler({
          requestId: 'network-1',
          data: Buffer.from('captured-chunk').toString('base64'),
        }, 'session-1')

        await tick()

        expect(Buffer.concat(chunks).toString()).toBe('captured-chunk')
      })

      it('caps the capture only when the response has no valid content-length', async () => {
        const capped = async (headers: Protocol.Fetch.HeaderEntry[]) => {
          const client = createClient()
          const { transport, bodyCapture } = createTransport(client, {
            shouldStreamBody: () => true,
            shouldCaptureBody: () => true,
          })
          const armSpy = vi.spyOn(bodyCapture, 'arm')
          const onRequestPaused = await startTransport(transport, client)

          await driveResponsePause(onRequestPaused, {
            requestId: 'fetch-request',
            networkId: 'network-1',
          }, { headers })

          return armSpy.mock.calls[0][2]?.capped
        }

        expect(await capped([{ name: 'content-type', value: 'application/wasm' }, { name: 'content-length', value: '62914577' }])).toBe(false)
        expect(await capped([{ name: 'content-type', value: 'application/x-ndjson' }])).toBe(true)
        expect(await capped([{ name: 'content-length', value: 'abc' }])).toBe(true)
      })

      it('does not arm the capture pump when shouldCaptureBody is unset (default)', async () => {
        const client = createClient()
        const { transport } = createTransport(client, {
          shouldStreamBody: () => true,
        })
        const onRequestPaused = await startTransport(transport, client)

        await driveResponsePause(onRequestPaused, {
          requestId: 'fetch-request',
          networkId: 'network-1',
        })

        expectNotCalledWith(client.send, 'Network.streamResourceContent')
      })

      it('resolves the response and still continues the pause when arming the capture pump fails', async () => {
        const client = createClient()

        client.sendWithArgs('Network.streamResourceContent').rejects(new Error('No resource with given identifier found'))

        const { httpIntercept, getResponse } = captureRawResponseIntercept()

        const { transport } = createTransport(client, {
          httpIntercept,
          shouldStreamBody: () => true,
          shouldCaptureBody: () => true,
        })
        const onRequestPaused = await startTransport(transport, client)

        await driveResponsePause(onRequestPaused, {
          requestId: 'fetch-request',
          networkId: 'network-1',
        })

        expect(getResponse().captureStream).toBeUndefined()

        expectCalledWith(client.send, 'Fetch.continueResponse', {
          requestId: 'fetch-request',
        })
      })

      it('does not attempt to arm the capture pump when the pause carries no networkId', async () => {
        const client = createClient()
        const addPendingUrlWithoutPreRequest = vi.fn()
        const { transport } = createTransport(client, {
          shouldStreamBody: () => true,
          shouldCaptureBody: () => true,
          addPendingUrlWithoutPreRequest,
        })
        const onRequestPaused = await startTransport(transport, client)

        await driveResponsePause(onRequestPaused, {
          requestId: 'download-pause-id',
          url: 'https://example.test/cypress/fixtures/records.csv',
        })

        expectNotCalledWith(client.send, 'Network.streamResourceContent')
      })

      // The one place bodySkipped-adjacent handling and disposition diverge:
      // a redirect's body is CDP-withheld, not browser-streamed, so there is
      // nothing for the pump to capture.
      it('does not arm the capture pump for a redirect pause even when capture is on', async () => {
        const client = createClient()
        const { transport } = createTransport(client, {
          shouldCaptureBody: () => true,
        })
        const onRequestPaused = await startTransport(transport, client)

        await driveResponsePause(onRequestPaused, {
          requestId: 'fetch-request',
          networkId: 'network-1',
        }, { statusCode: 302, headers: [{ name: 'location', value: 'https://example.test/next' }] })

        expectNotCalledWith(client.send, 'Network.streamResourceContent')
      })

      it('releases a freshly armed capture when reset() rejects the flow during the arm await', async () => {
        const client = createClient()
        const armGate = Promise.withResolvers<any>()

        client.sendWithArgs('Network.streamResourceContent').returns(armGate.promise)

        const { transport, bodyCapture } = createTransport(client, {
          shouldStreamBody: () => true,
          shouldCaptureBody: () => true,
        })
        const releaseSpy = vi.spyOn(bodyCapture, 'release')
        const onRequestPaused = await startTransport(transport, client)

        const handled = onRequestPaused(createPausedRequest({
          requestId: 'fetch-request',
          networkId: 'network-1',
        }))

        handled.catch(() => {})

        await tick()

        const responded = onRequestPaused(createPausedRequest({
          requestId: 'fetch-request',
          networkId: 'network-1',
          responseStatusCode: 200,
        }))

        await tick()

        // the flow is rejected while Network.streamResourceContent is in flight
        transport.reset()
        armGate.resolve({ bufferedData: '' })

        await responded

        expectCalledWith(releaseSpy, 'network-1', undefined)

        // the orphaned pause is released rather than left wedging the browser
        expectCalledWith(client.send, 'Fetch.continueResponse', {
          requestId: 'fetch-request',
        })
      })

      // a browser cancel rejects the flow but leaves inFlightRequests intact,
      // so the fetch-id check alone cannot see it — only the network key is
      // dropped, and loadingFailed arrives before the entry exists so the
      // pump's own reap never runs either
      it('releases a freshly armed capture when the browser cancels during the arm await', async () => {
        const client = createClient()
        const armGate = Promise.withResolvers<any>()

        client.sendWithArgs('Network.streamResourceContent').returns(armGate.promise)

        const { transport, bodyCapture } = createTransport(client, {
          shouldStreamBody: () => true,
          shouldCaptureBody: () => true,
        })
        const releaseSpy = vi.spyOn(bodyCapture, 'release')
        const onRequestPaused = await startTransport(transport, client)

        const handled = onRequestPaused(createPausedRequest({
          requestId: 'fetch-request',
          networkId: 'network-1',
        }))

        handled.catch(() => {})

        await tick()

        const responded = onRequestPaused(createPausedRequest({
          requestId: 'fetch-request',
          networkId: 'network-1',
          responseStatusCode: 200,
        }))

        await tick()

        onLoadingFailed(client, { requestId: 'network-1', canceled: true })
        armGate.resolve({ bufferedData: '' })

        await responded

        expectCalledWith(releaseSpy, 'network-1', undefined)

        expectCalledWith(client.send, 'Fetch.continueResponse', {
          requestId: 'fetch-request',
        })
      })

      it('resets and stops the capture pump with the transport lifecycle', async () => {
        const client = createClient()
        const bodyCapture = new CdpBodyCapture(client as any)
        const startSpy = vi.spyOn(bodyCapture, 'start')
        const stopSpy = vi.spyOn(bodyCapture, 'stop')
        const resetSpy = vi.spyOn(bodyCapture, 'reset')

        const { transport } = createTransport(client, { bodyCapture })

        await transport.start()
        expect(startSpy).toHaveBeenCalledOnce()

        transport.reset()
        expect(resetSpy).toHaveBeenCalledOnce()

        await transport.stop()
        expect(stopSpy).toHaveBeenCalledOnce()
        // stop() resets internally — the second call is expected, not a leak
        expect(resetSpy).toHaveBeenCalledTimes(2)
      })
    })

    it('does not charge the response body transfer against the responseTimeout', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)
      const slowBody = Promise.withResolvers<any>()

      client.sendWithArgs('Fetch.getResponseBody').returns(slowBody.promise)

      httpIntercept.use(async (req, next) => next({ ...req, responseTimeout: 30000 }))

      vi.useFakeTimers({ shouldAdvanceTime: false })

      try {
        const handled = onRequestPaused(createPausedRequest({
          requestId: 'fetch-request',
          networkId: 'network-1',
        }))

        await vi.advanceTimersByTimeAsync(0)

        const responded = onRequestPaused(createPausedRequest({
          requestId: 'fetch-request',
          networkId: 'network-1',
          responseStatusCode: 200,
        }))

        await vi.advanceTimersByTimeAsync(31000)

        slowBody.resolve({ body: '', base64Encoded: false })

        await responded
        await handled
      } finally {
        vi.useRealTimers()
      }

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      })
    })

    it('exposes response pause bodies as a stream for middleware rewrites', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      client.sendWithArgs('Fetch.getResponseBody').resolves({
        body: Buffer.from('origin').toString('base64'),
        base64Encoded: true,
      })

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        return {
          ...response,
          body: `${await readStream(response.bodyStream!)}-rewritten`,
          headers: {
            'content-type': 'text/plain',
          },
          statusCode: 202,
        }
      })

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseStatusCode: 200,
      }))

      await handled

      expectCalledWith(client.send, 'Fetch.getResponseBody', {
        requestId: 'fetch-request',
      })

      expectNotCalledWith(client.send, 'Fetch.takeResponseBodyAsStream')

      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 202,
        responsePhrase: 'Accepted',
        responseHeaders: [{
          name: 'content-type',
          value: 'text/plain',
        }],
        body: Buffer.from('origin-rewritten').toString('base64'),
      })
    })

    it('continues verbatim empty response bodies without stalling', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)

      client.sendWithArgs('Fetch.getResponseBody').resolves({
        body: '',
        base64Encoded: true,
      })

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        return {
          ...response,
          body: await readStream(response.bodyStream!),
          // a content-type change would force the fulfill path (mimeType
          // derivation) — use a neutral header to stay on continueResponse
          headers: {
            'x-verbatim': 'empty',
          },
          statusCode: 204,
        }
      })

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseStatusCode: 204,
      }))

      await handled

      expectCalledWith(client.send, 'Fetch.getResponseBody', {
        requestId: 'fetch-request',
      })

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
        responseCode: 204,
        responseHeaders: [{
          name: 'x-verbatim',
          value: 'empty',
        }],
      })

      expectNotCalledWith(client.send, 'Fetch.fulfillRequest')
    })

    it('rejects the pending flow from a matching response failure pause', async () => {
      const client = createClient()
      const { transport } = createTransport(client)
      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseErrorReason: 'Aborted',
      }))

      await handled

      expectCalledWith(client.send, 'Fetch.failRequest', {
        requestId: 'fetch-request',
        errorReason: 'Aborted',
      })

      expectNotCalledWith(client.send, 'Fetch.continueResponse')
    })

    it('rejects the pending flow when failing the response pause throws', async () => {
      const client = createClient()

      client.sendWithArgs('Fetch.failRequest').rejects(new Error('failRequest failed'))
      const { transport } = createTransport(client)
      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseErrorReason: 'Aborted',
      }))

      await handled

      expectCalledWith(client.send, 'Fetch.failRequest', {
        requestId: 'fetch-request',
        errorReason: 'Aborted',
      })
    })

    it('resolves the handler after stop rejects in-flight flows', async () => {
      const client = createClient()
      const { transport } = createTransport(client)
      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()
      await transport.stop()
      await handled

      expectCalledWith(client.send, 'Fetch.disable')
    })

    it('does not produce an unhandled rejection when reset fires before the request continues', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })

      let releaseMiddleware!: () => void

      httpIntercept.use(async (req, next) => {
        await new Promise<void>((resolve) => {
          releaseMiddleware = resolve
        })

        return next(req)
      })

      const onRequestPaused = await startTransport(transport, client)
      const unhandled = vi.fn()

      process.on('unhandledRejection', unhandled)

      try {
        const handled = onRequestPaused(createPausedRequest({
          requestId: 'fetch-request',
          networkId: 'network-1',
        }))

        await tick()

        transport.reset()

        await new Promise((resolve) => setImmediate(resolve))

        expect(unhandled).not.toHaveBeenCalled()

        releaseMiddleware()
        await handled
      } finally {
        process.removeListener('unhandledRejection', unhandled)
      }
    })

    it('clears in-flight flows on reset without disabling Fetch', async () => {
      const client = createClient()
      const { transport, networkExtraInfo } = createTransport(client)
      const onRequestPaused = await startTransport(transport, client)

      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()
      client.send.mockClear()

      transport.reset()
      await handled

      expectNotCalledWith(client.send, 'Fetch.disable')
      expect(client.off).not.toHaveBeenCalled()
      // reset must release the layer's parked waiters, not unhook it
      expect(networkExtraInfo.flush).toHaveBeenCalledOnce()
      expect(networkExtraInfo.stop).not.toHaveBeenCalled()

      client.send.mockClear()

      const nextHandled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request-2',
        networkId: 'network-2',
      }))

      await tick()

      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request-2',
      })

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request-2',
        networkId: 'network-2',
        responseStatusCode: 200,
      }))

      await nextHandled
    })

    it('disables Fetch before removing handlers on stop', async () => {
      const client = createClient()
      const { transport, networkExtraInfo } = createTransport(client)

      await transport.start()
      client.send.mockClear()

      await transport.stop()

      expectCalledWith(client.send, 'Fetch.disable')
      expectCalledWith(client.off, 'Fetch.requestPaused')
      expect(networkExtraInfo.stop).toHaveBeenCalledOnce()
    })

    it('does not register duplicate handlers on repeated start', async () => {
      const client = createClient()
      const { transport, networkExtraInfo } = createTransport(client)

      await transport.start()
      await transport.start()

      expectCalledOnceWith(client.send, 'Fetch.enable', {
        patterns: [{
          requestStage: 'Request',
        }, {
          requestStage: 'Response',
        }],
      })

      expect(client.on.mock.calls.map((call) => call[0])).toStrictEqual([
        'Fetch.requestPaused',
        'Fetch.requestPaused',
        'Network.loadingFailed',
        'Network.dataReceived',
        'Network.loadingFinished',
        'Network.loadingFailed',
      ])

      expect(networkExtraInfo.start).toHaveBeenCalledOnce()
    })

    it('rolls back handlers when Fetch.enable fails so start can be retried', async () => {
      const client = createClient()

      client.send.mockImplementationOnce(() => Promise.reject(new Error('enable failed')))
      const { transport, networkExtraInfo } = createTransport(client)

      await expect(transport.start()).rejects.toThrow('enable failed')

      expectCalledWith(client.off, 'Fetch.requestPaused')
      expect(networkExtraInfo.stop).toHaveBeenCalledOnce()

      client.clearSendRules()
      client.send.mockClear()
      client.on.mockClear()
      client.off.mockClear()

      await transport.start()

      expectCalledOnceWith(client.send, 'Fetch.enable', {
        patterns: [{
          requestStage: 'Request',
        }, {
          requestStage: 'Response',
        }],
      })

      expect(client.on.mock.calls.map((call) => call[0])).toStrictEqual([
        'Fetch.requestPaused',
        'Fetch.requestPaused',
        'Network.loadingFailed',
        'Network.dataReceived',
        'Network.loadingFinished',
        'Network.loadingFailed',
      ])

      expect(networkExtraInfo.start).toHaveBeenCalledTimes(2)
      expect(client.off).not.toHaveBeenCalled()
    })

    it('continues when middleware returns verbatim body bytes from getResponseBody', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const originBody = Buffer.from('origin-bytes')

      client.sendWithArgs('Fetch.getResponseBody').resolves({
        body: originBody.toString('base64'),
        base64Encoded: true,
      })

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        return {
          ...response,
          body: await readStream(response.bodyStream!),
        }
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseStatusCode: 200,
      }))

      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      })

      expectNotCalledWith(client.send, 'Fetch.fulfillRequest')
    })

    it('fulfills when middleware mutates the response body', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })

      client.sendWithArgs('Fetch.getResponseBody').resolves({
        body: Buffer.from('origin').toString('base64'),
        base64Encoded: true,
      })

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        return {
          ...response,
          body: 'mutated',
          headers: {
            'content-type': 'text/plain',
          },
        }
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseStatusCode: 200,
      }))

      await handled

      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 200,
        responsePhrase: 'OK',
        responseHeaders: [{
          name: 'content-type',
          value: 'text/plain',
        }],
        body: Buffer.from('mutated').toString('base64'),
      })
    })

    it('fulfills when middleware returns same-length but different body bytes', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })

      client.sendWithArgs('Fetch.getResponseBody').resolves({
        body: Buffer.from('aaaa').toString('base64'),
        base64Encoded: true,
      })

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        return {
          ...response,
          body: 'bbbb',
          headers: {
            'content-type': 'text/plain',
          },
        }
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseStatusCode: 200,
      }))

      await handled

      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 200,
        responsePhrase: 'OK',
        responseHeaders: [{
          name: 'content-type',
          value: 'text/plain',
        }],
        body: Buffer.from('bbbb').toString('base64'),
      })
    })

    it('continues with merged headers when middleware mutates headers but not body bytes', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      response.responseHeaders = [
        { name: 'Content-Encoding', value: 'gzip' },
        { name: 'Content-Length', value: '26' },
        { name: 'Content-Type', value: 'text/html' },
      ]

      client.sendWithArgs('Fetch.getResponseBody').resolves({
        body: Buffer.from('origin').toString('base64'),
        base64Encoded: true,
      })

      httpIntercept.use(async (req, next) => {
        const res = await next(req)

        return {
          ...res,
          body: await readStream(res.bodyStream!),
          headers: {
            'content-type': 'text/html',
            'content-length': '6',
            'x-custom': '1',
          },
        }
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(request)

      await tick()
      await onRequestPaused(response)
      await handled

      // the browser replays the origin's wire body, so the pause's encoding and
      // length headers win over the ones describing the decoded middleware view
      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
        responseCode: 200,
        responseHeaders: [{
          name: 'content-type',
          value: 'text/html',
        }, {
          name: 'x-custom',
          value: '1',
        }, {
          name: 'Content-Encoding',
          value: 'gzip',
        }, {
          name: 'Content-Length',
          value: '26',
        }],
      })

      expectNotCalledWith(client.send, 'Fetch.fulfillRequest')
    })

    it('continues with a new status code when middleware mutates status but not body bytes', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })

      client.sendWithArgs('Fetch.getResponseBody').resolves({
        body: Buffer.from('origin').toString('base64'),
        base64Encoded: true,
      })

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        return {
          ...response,
          body: await readStream(response.bodyStream!),
          statusCode: 418,
        }
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      const responsePause = createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseStatusCode: 200,
      })

      responsePause.responseHeaders = [
        { name: 'Content-Type', value: 'text/plain' },
        { name: 'ETag', value: 'W/"6-2c26b46b68ffc68ff99b453c1d304134"' },
      ]

      await onRequestPaused(responsePause)

      await handled

      // the pause's own headers go with the new status (see continueResponsesChromeRejects)
      expect(callsMatching(client.send, ['Fetch.continueResponse'])).toHaveLength(1)
      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
        responseCode: 418,
        responseHeaders: responsePause.responseHeaders,
      })

      expectNotCalledWith(client.send, 'Fetch.fulfillRequest')
    })

    it('continues with the unknown phrase and the pause headers when middleware sets a status Chrome has no phrase for', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })

      httpIntercept.use(async (req, next) => {
        return { ...await next(req), statusCode: 599 }
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' }))

      await tick()

      const responsePause = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      responsePause.responseHeaders = [{ name: 'Content-Type', value: 'application/json' }]

      await onRequestPaused(responsePause)
      await handled

      expect(callsMatching(client.send, ['Fetch.continueResponse'])).toHaveLength(1)
      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
        responseCode: 599,
        responsePhrase: 'unknown',
        responseHeaders: responsePause.responseHeaders,
      })
    })

    it('omits responseHeaders on continueResponse when middleware headers match the pause headers', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      response.responseHeaders = [{ name: 'Content-Type', value: 'text/plain' }]

      httpIntercept.use(async (req, next) => {
        const res = await next(req)

        return { ...res, headers: { ...res.headers } }
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(request)

      await tick()
      await onRequestPaused(response)
      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      })
    })

    it('includes responseHeaders on continueResponse when middleware changes a header value', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      response.responseHeaders = [{ name: 'Content-Type', value: 'text/plain' }]

      httpIntercept.use(async (req, next) => {
        const res = await next(req)

        return { ...res, headers: { 'content-type': 'application/json' } }
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(request)

      await tick()
      await onRequestPaused(response)
      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
        responseCode: 200,
        responseHeaders: [{
          name: 'content-type',
          value: 'application/json',
        }],
      })
    })

    it('treats a header set differing only by name casing and order as unchanged', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      response.responseHeaders = [
        { name: 'Content-Type', value: 'text/plain' },
        { name: 'X-Custom', value: '1' },
      ]

      httpIntercept.use(async (req, next) => {
        const res = await next(req)

        return {
          ...res,
          headers: {
            'x-custom': '1',
            'content-type': 'text/plain',
          },
        }
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(request)

      await tick()
      await onRequestPaused(response)
      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
      })
    })

    // `toResponseHeaders({})` returns `[]`, which is truthy, so `headers = {}`
    // must keep meaning "delete all headers" and not be mistaken for "headers
    // untouched" by a future refactor.
    it('sends only the pause wire-encoding headers when middleware clears headers on a continued response', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const request = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1' })
      const response = createPausedRequest({ requestId: 'fetch-request', networkId: 'network-1', responseStatusCode: 200 })

      response.responseHeaders = [
        { name: 'Content-Encoding', value: 'gzip' },
        { name: 'Content-Type', value: 'text/html' },
      ]

      httpIntercept.use(async (req, next) => {
        const res = await next(req)

        return { ...res, headers: {} }
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(request)

      await tick()
      await onRequestPaused(response)
      await handled

      expectCalledWith(client.send, 'Fetch.continueResponse', {
        requestId: 'fetch-request',
        responseCode: 200,
        responseHeaders: [{
          name: 'Content-Encoding',
          value: 'gzip',
        }],
      })
    })

    it('sends an empty responseHeaders array when middleware clears headers on a fulfilled response', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })

      client.sendWithArgs('Fetch.getResponseBody').resolves({
        body: Buffer.from('origin').toString('base64'),
        base64Encoded: true,
      })

      httpIntercept.use(async (req, next) => {
        const response = await next(req)

        return {
          ...response,
          body: 'mutated',
          headers: {},
        }
      })

      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseStatusCode: 200,
      }))

      await handled

      expectCalledWith(client.send, 'Fetch.fulfillRequest', {
        requestId: 'fetch-request',
        responseCode: 200,
        responsePhrase: 'OK',
        responseHeaders: [],
        body: Buffer.from('mutated').toString('base64'),
      })
    })
  })

  describe('browser request cancellation', () => {
    // Parks a flow in the middleware onion the way pre-request correlation
    // does, so the cancellation arrives while the request pause is still held.
    function parkedIntercept () {
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const parked = Promise.withResolvers<any>()

      httpIntercept.use(async () => parked.promise)

      return { httpIntercept, parked }
    }

    it('aborts a flow still paused in the middleware onion', async () => {
      const client = createClient()
      const { httpIntercept, parked } = parkedIntercept()
      const onRequestCanceled = vi.fn(() => {
        parked.reject(new Error('request destroyed before browser pre-request was received'))
      })

      const { transport } = createTransport(client, { httpIntercept, onRequestCanceled })
      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      expectNotCalledWith(client.send, 'Fetch.continueRequest')

      onLoadingFailed(client, { requestId: 'network-1', canceled: true })

      await handled

      expectCalledOnceWith(onRequestCanceled, 'network-1')
      // the pause is released rather than left held; the request is already
      // gone, so CDP rejecting this is expected and swallowed
      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
      })
    })

    it('does not strand a continueResponse when the cancellation lands after the request was continued', async () => {
      const client = createClient()
      const httpIntercept = new HttpIntercept(createCdpFetchCodec())
      const { transport } = createTransport(client, { httpIntercept })
      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      expectCalledWith(client.send, 'Fetch.continueRequest', {
        requestId: 'fetch-request',
      })

      onLoadingFailed(client, { requestId: 'network-1', canceled: true })

      await handled

      // no response pause ever arrived for this flow, so there is no pause left
      // to release — sending one would target a request id CDP no longer knows
      expectNotCalledWith(client.send, 'Fetch.continueResponse')
      expectNotCalledWith(client.send, 'Fetch.fulfillRequest')
    })

    it('cancels the flow when the browser dropped the pause before it was continued', async () => {
      const client = createClient()
      const onRequestCanceled = vi.fn()
      const { transport } = createTransport(client, { httpIntercept: new HttpIntercept(createCdpFetchCodec()), onRequestCanceled })
      const onRequestPaused = await startTransport(transport, client)

      client.sendWithArgs('Fetch.continueRequest').rejects(new Error('Invalid InterceptionId.'))

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      expectCalledOnceWith(onRequestCanceled, 'network-1')
    })

    it('does not cancel the flow for other continueRequest failures', async () => {
      const client = createClient()
      const onRequestCanceled = vi.fn()
      const { transport } = createTransport(client, { httpIntercept: new HttpIntercept(createCdpFetchCodec()), onRequestCanceled })
      const onRequestPaused = await startTransport(transport, client)

      client.sendWithArgs('Fetch.continueRequest').rejects(new Error('Invalid header: x-cypress-is-aut-frame'))

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      expect(onRequestCanceled).not.toHaveBeenCalled()
    })

    it('leaves a genuine network failure to the response error pause', async () => {
      const client = createClient()
      const { httpIntercept, parked } = parkedIntercept()
      const onRequestCanceled = vi.fn()
      const { transport } = createTransport(client, { httpIntercept, onRequestCanceled })
      const onRequestPaused = await startTransport(transport, client)

      onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      onLoadingFailed(client, { requestId: 'network-1', canceled: false, errorText: 'net::ERR_CONNECTION_REFUSED' })

      expect(onRequestCanceled).not.toHaveBeenCalled()

      parked.reject(new Error('unparked'))
      await tick()
    })

    it('ignores a cancellation for a request it never paused', async () => {
      const client = createClient()
      const onRequestCanceled = vi.fn()
      const { transport } = createTransport(client, { onRequestCanceled })

      await startTransport(transport, client)

      onLoadingFailed(client, { requestId: 'never-paused', canceled: true })

      expect(onRequestCanceled).not.toHaveBeenCalled()
    })

    it('scopes cancellation to the session the request paused on', async () => {
      const client = createClient()
      const { httpIntercept, parked } = parkedIntercept()
      const onRequestCanceled = vi.fn()
      const { transport } = createTransport(client, { httpIntercept, onRequestCanceled })
      const onRequestPaused = await startTransport(transport, client)

      onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }), 'service-worker-session')

      await tick()

      // CDP request ids are only unique per session
      onLoadingFailed(client, { requestId: 'network-1', canceled: true })

      expect(onRequestCanceled).not.toHaveBeenCalled()

      onLoadingFailed(client, { requestId: 'network-1', canceled: true }, 'service-worker-session')

      expectCalledOnceWith(onRequestCanceled, 'network-1')

      parked.reject(new Error('unparked'))
      await tick()
    })

    it('namespaces the canceled request id for an extra-target transport', async () => {
      const client = createClient()
      const { httpIntercept, parked } = parkedIntercept()
      const onRequestCanceled = vi.fn()
      const { transport } = createTransport(client, { httpIntercept, onRequestCanceled, isFromExtraTarget: true })
      const onRequestPaused = await startTransport(transport, client)

      onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      onLoadingFailed(client, { requestId: 'network-1', canceled: true })

      // must match the id the shared HttpIntercept was handed
      expect(onRequestCanceled.mock.calls[0][0]).toMatch(/^extra-\d+:network-1$/)

      parked.reject(new Error('unparked'))
      await tick()
    })

    it('stops cancelling once the flow has completed', async () => {
      const client = createClient()
      const onRequestCanceled = vi.fn()
      const { transport } = createTransport(client, { onRequestCanceled })
      const onRequestPaused = await startTransport(transport, client)
      const handled = onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
      }))

      await tick()

      await onRequestPaused(createPausedRequest({
        requestId: 'fetch-request',
        networkId: 'network-1',
        responseStatusCode: 200,
      }))

      await handled

      onLoadingFailed(client, { requestId: 'network-1', canceled: true })

      expect(onRequestCanceled).not.toHaveBeenCalled()
    })

    it('unsubscribes from Network.loadingFailed on stop', async () => {
      const client = createClient()
      const { transport } = createTransport(client)

      await transport.start()
      await transport.stop()

      expectCalledWith(client.off, 'Network.loadingFailed')
    })
  })
})
