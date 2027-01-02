import { describe, it, expect, vi } from 'vitest'
import Bluebird from 'bluebird'
import type { CyHttpMessages } from '@packages/network-interception'
import { lowercaseHttpHeaderKeys } from '../../../src/cy/net-stubbing/events/utils'
import { onBeforeRequest } from '../../../src/cy/net-stubbing/events/before-request'

describe('lowercaseHttpHeaderKeys', () => {
  it('maps header field names to lowercase', () => {
    const headers = lowercaseHttpHeaderKeys({
      'Content-Type': 'application/json',
      'X-Request-Id': 'abc-123',
    })

    expect(headers['content-type']).to.eq('application/json')
    expect(headers['x-request-id']).to.eq('abc-123')
    expect(headers['Content-Type']).toBeUndefined()
  })

  it('keeps the last value when the same header appears with different casing', () => {
    const headers = lowercaseHttpHeaderKeys({
      'content-type': 'text/plain',
      'Content-Type': 'application/json',
    })

    expect(headers['content-type']).to.eq('application/json')
  })

  it('keeps the last value when canonical casing precedes lowercase', () => {
    const headers = lowercaseHttpHeaderKeys({
      'Content-Type': 'text/plain',
      'content-type': 'application/json',
    })

    expect(headers['content-type']).to.eq('application/json')
  })
})

describe('onBeforeRequest headers', () => {
  it('passes lowercase header keys to intercept handlers', async () => {
    let headersSeen: CyHttpMessages.IncomingRequest['headers'] | undefined

    const route = {
      options: {},
      handler: (req: CyHttpMessages.IncomingRequest) => {
        headersSeen = req.headers
      },
      requests: {} as Record<string, unknown>,
      log: { set: vi.fn(), get: vi.fn().mockReturnValue(0) },
      hitCount: 0,
    }

    const Cypress = {
      config: () => 4000,
      state: (key: string) => {
        if (key === 'test') {
          return { title: 'example' }
        }

        if (key === 'routes') {
          return { 'route-1': route }
        }

        if (key === 'aliasedRequests') {
          return []
        }

        return undefined
      },
      ProxyLogging: {
        logInterception: () => ({ setFlag: vi.fn() }),
      },
    } as unknown as Cypress.Cypress

    const req: CyHttpMessages.IncomingRequest = {
      url: 'http://localhost/post-only',
      method: 'POST',
      query: {},
      headers: { 'Content-Type': 'application/json' },
      body: '{"foo":"bar"}',
      httpVersion: '1.1',
      resourceType: 'xhr',
    }

    const frame = {
      data: req,
      requestId: 'req-1',
      subscription: { routeId: 'route-1', await: true },
    }

    await Bluebird.resolve(onBeforeRequest(Cypress, frame as any, route.handler, {
      getRoute: (id: string) => Cypress.state('routes')[id],
      getRequest: () => undefined,
      emitNetEvent: vi.fn().mockResolvedValue(undefined),
      sendStaticResponse: vi.fn(),
    })).timeout(2000)

    expect(headersSeen?.['content-type']).to.eq('application/json')
  })

  it('normalizes header keys after the handler mutates headers with canonical casing', async () => {
    const route = {
      options: {},
      handler: (req: CyHttpMessages.IncomingRequest) => {
        req.headers['Content-Type'] = 'text/plain'
        delete req.headers['x-custom']
      },
      requests: {} as Record<string, unknown>,
      log: { set: vi.fn(), get: vi.fn().mockReturnValue(0) },
      hitCount: 0,
    }

    const Cypress = {
      config: () => 4000,
      state: (key: string) => {
        if (key === 'test') {
          return { title: 'example' }
        }

        if (key === 'routes') {
          return { 'route-1': route }
        }

        if (key === 'aliasedRequests') {
          return []
        }

        return undefined
      },
      ProxyLogging: {
        logInterception: () => ({ setFlag: vi.fn() }),
      },
    } as unknown as Cypress.Cypress

    const req: CyHttpMessages.IncomingRequest = {
      url: 'http://localhost/post-only',
      method: 'POST',
      query: {},
      headers: { 'Content-Type': 'application/json', 'X-Custom': 'keep' },
      body: '',
      httpVersion: '1.1',
      resourceType: 'xhr',
    }

    const frame = {
      data: req,
      requestId: 'req-1',
      subscription: { routeId: 'route-1', await: true },
    }

    const result = await Bluebird.resolve(onBeforeRequest(Cypress, frame as any, route.handler, {
      getRoute: (id: string) => Cypress.state('routes')[id],
      getRequest: () => undefined,
      emitNetEvent: vi.fn().mockResolvedValue(undefined),
      sendStaticResponse: vi.fn(),
    })).timeout(2000)

    const forwardedHeaders = result?.changedData.headers

    expect(forwardedHeaders?.['content-type']).to.eq('text/plain')
    expect(forwardedHeaders?.['Content-Type']).toBeUndefined()
    expect(forwardedHeaders?.['x-custom']).toBeUndefined()
  })
})
