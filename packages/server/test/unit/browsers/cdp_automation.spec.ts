import { isDeepStrictEqual } from 'util'
import fs from 'fs'
import path from 'path'
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { ProtocolManagerShape } from '@packages/types'
import { REPORTER_FRAME_NAME, AUT_SNAPSHOT_FRAME_NAME_IDENTIFIER, SPEC_FRAME_NAME_IDENTIFIER, SPEC_BRIDGE_FRAME_NAME_IDENTIFIER } from '@packages/types'
import { CdpAutomation } from '../../../lib/browsers/cdp-protocol/cdp_automation'
import { normalizeResourceType } from '../../../lib/browsers/cdp-protocol/normalize-resource-type'
import { CDPDisconnectedError } from '../../../lib/browsers/cdp-protocol/cri-errors'
import { CdpRemoteAgent } from '../../../lib/automation/commands/remote_agent'

vi.mock('../../../lib/automation/commands/remote_aut_script', async (importOriginal) => {
  return { ...await importOriginal<typeof import('../../../lib/automation/commands/remote_aut_script')>(), getRemoteAutScript: vi.fn(async () => 'remote AUT script') }
})

type Impl = (...args: any[]) => unknown

type ArgFake = {
  readonly calls: unknown[][]
  resolves: (value?: unknown) => ArgFake
  rejects: (err?: unknown) => ArgFake
  callsFake: (impl: Impl) => ArgFake
  withArgs: (...args: unknown[]) => ArgFake
  yield: (...callbackArgs: unknown[]) => void
}

type Stub = Mock & { withArgs: (...args: unknown[]) => ArgFake }

// a call matches when its leading arguments deep-equal `expected`
const argsMatch = (args: unknown[], expected: unknown[]) => {
  return expected.length <= args.length && isDeepStrictEqual(args.slice(0, expected.length), expected)
}

const callsWith = (mock: Mock, ...expected: unknown[]) => {
  return mock.mock.calls.filter((args) => argsMatch(args, expected))
}

const callsOf = (target: Mock | ArgFake) => ('mock' in target ? target.mock.calls : target.calls)

const expectCalledWith = (target: Mock | ArgFake, ...expected: unknown[]) => {
  expect(callsOf(target).filter((args) => argsMatch(args, expected)), `calls matching ${String(expected[0])}`).not.toHaveLength(0)
}

const expectNotCalledWith = (target: Mock | ArgFake, ...expected: unknown[]) => {
  expect(callsOf(target).filter((args) => argsMatch(args, expected)), `calls matching ${String(expected[0])}`).toHaveLength(0)
}

// answers each call from the `withArgs` registration with the longest matching
// argument prefix; a registration without a behavior defers to `defaultImpl`
const createStub = (defaultImpl?: Impl): Stub => {
  const fakes: { args: unknown[], impl?: Impl }[] = []

  const stub = vi.fn((...args: unknown[]) => {
    const fake = fakes
    .filter((candidate) => argsMatch(args, candidate.args))
    .sort((a, b) => a.args.length - b.args.length)
    .pop()

    return (fake?.impl ?? defaultImpl)?.(...args)
  })

  const withArgs = (...args: unknown[]): ArgFake => {
    let fake = fakes.find((candidate) => isDeepStrictEqual(candidate.args, args))

    if (!fake) {
      fake = { args }
      fakes.push(fake)
    }

    const registered = fake

    const view: ArgFake = {
      get calls () {
        return callsWith(stub, ...args)
      },
      resolves: (value) => {
        registered.impl = () => Promise.resolve(value)

        return view
      },
      rejects: (err = new Error('Error')) => {
        registered.impl = () => Promise.reject(err)

        return view
      },
      callsFake: (impl) => {
        registered.impl = impl

        return view
      },
      withArgs,
      yield: (...callbackArgs) => {
        if (!view.calls.length) {
          throw new Error(`cannot yield since ${String(args[0])} was not yet invoked`)
        }

        for (const call of view.calls) {
          const callback = call.find((arg) => typeof arg === 'function') as Impl

          callback(...callbackArgs)
        }
      },
    }

    return view
  }

  return Object.assign(stub, { withArgs })
}

describe('lib/browsers/cdp_automation', () => {
  describe('.normalizeResourceType', () => {
    it('passes through every supported type, lowercasing CDP\'s PascalCase', () => {
      // the CDP Protocol.Network.ResourceType values that map 1:1; playwright's
      // request.resourceType() reports the same names already lowercased
      const passthrough = ['Fetch', 'XHR', 'WebSocket', 'Stylesheet', 'Script', 'Image', 'Font', 'CSPViolationReport', 'Ping', 'Manifest', 'Other']

      passthrough.forEach((type) => {
        expect(normalizeResourceType(type)).toBe(type.toLowerCase())
      })
    })

    it('normalizes unsupported types to other', () => {
      // the remaining CDP ResourceType values plus playwright's texttrack/media
      const unsupported = ['Document', 'Media', 'TextTrack', 'Prefetch', 'EventSource', 'SignedExchange', 'Preflight', 'FedCM']

      unsupported.forEach((type) => {
        expect(normalizeResourceType(type)).toBe('other')
      })
    })

    it('normalizes undefined to other', () => {
      expect(normalizeResourceType(undefined)).toBe('other')
    })
  })

  describe('.CdpAutomation', () => {
    let cdpAutomation: CdpAutomation
    let sendDebuggerCommand: Stub
    let onFn: Stub
    let offFn: Mock
    let sendCloseTargetCommand: Mock
    let automation: any
    let onRequest: any

    describe('create', () => {
      it('networkEnabledOptions - protocol enabled', async () => {
        const enabledObject = {
          maxPostDataSize: 64 * 1024,
          maxResourceBufferSize: 0,
          maxTotalBufferSize: 0,
        }
        const localCommand = createStub()
        const localOnFn = vi.fn()
        const localOffFn = vi.fn()
        const localSendCloseTargetCommand = vi.fn()
        const localAutomation = {
          onBrowserPreRequest: vi.fn(),
          onRequestEvent: vi.fn(),
        }
        const localManager = {
          isProtocolEnabled: false,
          networkEnableOptions: enabledObject,
        } as ProtocolManagerShape

        const localNetworkCommandStub = localCommand.withArgs('Network.enable', enabledObject).resolves()

        await CdpAutomation.create(localCommand, localOnFn, localOffFn, localSendCloseTargetCommand, localAutomation as any, localManager)

        expectCalledWith(localNetworkCommandStub, 'Network.enable', enabledObject)
      })

      it('networkEnabledOptions - protocol disabled', async () => {
        const disabledObject = {
          maxTotalBufferSize: 0,
          maxResourceBufferSize: 0,
          maxPostDataSize: 0,
        }
        const localCommand = createStub()
        const localOnFn = vi.fn()
        const localOffFn = vi.fn()
        const localSendCloseTargetCommand = vi.fn()
        const localAutomation = {
          onBrowserPreRequest: vi.fn(),
          onRequestEvent: vi.fn(),
        }
        const localManager = {
          isProtocolEnabled: false,
          networkEnableOptions: disabledObject,
        } as ProtocolManagerShape

        const localCommandStub = localCommand.withArgs('Network.enable', disabledObject).resolves()

        await CdpAutomation.create(localCommand, localOnFn, localOffFn, localSendCloseTargetCommand, localAutomation as any, localManager)
        await CdpAutomation.create(localCommand, localOnFn, localOffFn, localSendCloseTargetCommand, localAutomation as any)

        expect(localCommandStub.calls).toHaveLength(2)
        expect(localCommandStub.calls.some((args) => isDeepStrictEqual(args, ['Network.enable', disabledObject]))).toBe(true)
      })
    })

    beforeEach(async () => {
      sendDebuggerCommand = createStub()
      onFn = createStub()
      offFn = vi.fn()

      sendCloseTargetCommand = vi.fn()
      automation = {
        onBrowserPreRequest: vi.fn(),
        onRequestEvent: vi.fn(),
        onRemoveBrowserPreRequest: vi.fn(),
        onServiceWorkerRegistrationUpdated: vi.fn(),
        onServiceWorkerVersionUpdated: vi.fn(),
      }

      cdpAutomation = await CdpAutomation.create(sendDebuggerCommand, onFn, offFn, sendCloseTargetCommand, automation)
      onRequest = cdpAutomation.onRequest
    })

    describe('.startVideoRecording', () => {
      // https://github.com/cypress-io/cypress/issues/9265
      it('respond ACK after receiving new screenshot frame', async () => {
        const writeVideoFrame = vi.fn()
        const frameMeta = { data: Buffer.from('foo'), sessionId: '1' }

        onFn.withArgs('Page.screencastFrame').callsFake((e, fn) => {
          fn(frameMeta)
        })

        const startScreencast = sendDebuggerCommand.withArgs('Page.startScreencast').resolves()
        const screencastFrameAck = sendDebuggerCommand.withArgs('Page.screencastFrameAck').resolves()

        await cdpAutomation.startVideoRecording(writeVideoFrame, {})

        expectCalledWith(startScreencast, 'Page.startScreencast')
        expect(writeVideoFrame.mock.calls.some(([arg]) => Buffer.isBuffer(arg) && arg.length > 0)).toBe(true)
        expectCalledWith(screencastFrameAck, 'Page.screencastFrameAck', { sessionId: frameMeta.sessionId })
      })

      it('swallows a CDPDisconnectedError from the ack (e.g. racing a terminal disconnect)', async () => {
        const writeVideoFrame = vi.fn()
        const frameMeta = { data: Buffer.from('foo'), sessionId: '1' }

        sendDebuggerCommand.withArgs('Page.startScreencast').resolves()
        sendDebuggerCommand.withArgs('Page.screencastFrameAck').rejects(new CDPDisconnectedError('Page.screencastFrameAck will not run as the CRI connection to Target foo has been closed'))

        await cdpAutomation.startVideoRecording(writeVideoFrame, {})

        const screencastFrameHandler = callsWith(onFn, 'Page.screencastFrame')[0][1]

        await screencastFrameHandler(frameMeta)
      })

      it('rethrows other errors from the ack', async () => {
        const writeVideoFrame = vi.fn()
        const frameMeta = { data: Buffer.from('foo'), sessionId: '1' }
        const err = new Error('boom')

        sendDebuggerCommand.withArgs('Page.startScreencast').resolves()
        sendDebuggerCommand.withArgs('Page.screencastFrameAck').rejects(err)

        await cdpAutomation.startVideoRecording(writeVideoFrame, {})

        const screencastFrameHandler = callsWith(onFn, 'Page.screencastFrame')[0][1]

        await expect(screencastFrameHandler(frameMeta)).rejects.toBe(err)
      })
    })

    describe('.writeCurrentVideoFrame', () => {
      it('writes a JPEG screenshot of the page as a video frame', async () => {
        const writeVideoFrame = vi.fn(() => true)
        // Captured from Chromium with Page.captureScreenshot
        const screenshot = await fs.promises.readFile(path.join(__dirname, '../../support/fixtures/video/screenshot-80x60.jpg'))

        sendDebuggerCommand.withArgs('Page.captureScreenshot').resolves({ data: screenshot.toString('base64') })

        await cdpAutomation.writeCurrentVideoFrame(writeVideoFrame)

        expectCalledWith(sendDebuggerCommand, 'Page.captureScreenshot', { format: 'jpeg' })
        expect(writeVideoFrame).toHaveBeenLastCalledWith(screenshot)
      })
    })

    describe('.onNetworkRequestWillBeSent', () => {
      it('triggers onBrowserPreRequest', () => {
        const browserPreRequest = {
          requestId: '0',
          type: 'other',
          request: {
            method: 'GET',
            url: 'https://www.google.com',
            headers: {},
          },
          wallTime: 100.100100,
        }

        onFn
        .withArgs('Network.requestWillBeSent')
        .yield(browserPreRequest)

        const arg = automation.onBrowserPreRequest.mock.calls[0][0]

        expect(arg.requestId).toBe(browserPreRequest.requestId)
        expect(arg.method).toBe(browserPreRequest.request.method)
        expect(arg.url).toBe(browserPreRequest.request.url)
        expect(arg.headers).toBe(browserPreRequest.request.headers)
        expect(arg.resourceType).toBe(browserPreRequest.type)
        expect(arg.originalResourceType).toBe(browserPreRequest.type)
        expect(Math.abs(arg.cdpRequestWillBeSentTimestamp - 100100.100)).toBeLessThanOrEqual(0.001)
        expect(arg.cdpRequestWillBeSentReceivedTimestamp).toBeTypeOf('number')
      })

      it('ignore events with data urls', () => {
        onFn
        .withArgs('Network.requestWillBeSent')
        .yield({ requestId: '0', request: { url: 'data:font;base64' } })

        expect(automation.onBrowserPreRequest).not.toHaveBeenCalled()
        expect(cdpAutomation['cachedDataUrlRequestIds'].has('0')).toBe(true)
        expect(cdpAutomation['cachedDataUrlRequestIds']).toHaveProperty('size', 1)
      })
    })

    describe('.onResponseReceived', () => {
      it('triggers onRequestEvent', () => {
        const browserResponseReceived = {
          requestId: '0',
          response: {
            status: 200,
            headers: {},
          },
        }

        onFn
        .withArgs('Network.responseReceived')
        .yield(browserResponseReceived)

        expectCalledWith(automation.onRequestEvent,
          'response:received', {
            requestId: browserResponseReceived.requestId,
            status: browserResponseReceived.response.status,
            headers: browserResponseReceived.response.headers,
          },
        )
      })

      it('triggers onRequestEvent when response is cached from service worker but data length is > 0', () => {
        const browserResponseReceived = {
          requestId: '0',
          response: {
            status: 200,
            headers: {},
            fromServiceWorker: true,
            encodedDataLength: 1,
          },
        }

        onFn
        .withArgs('Network.responseReceived')
        .yield(browserResponseReceived)

        expectCalledWith(automation.onRequestEvent,
          'response:received', {
            requestId: browserResponseReceived.requestId,
            status: browserResponseReceived.response.status,
            headers: browserResponseReceived.response.headers,
          },
        )
      })

      it('cleans up prerequests when response is cached from disk', () => {
        const browserResponseReceived = {
          requestId: '0',
          response: {
            status: 200,
            headers: {},
            fromDiskCache: true,
          },
        }

        onFn
        .withArgs('Network.responseReceived')
        .yield(browserResponseReceived)

        expect(automation.onRequestEvent).not.toHaveBeenCalled()
      })

      it('cleans up prerequests when response is cached from service worker and data length is <= 0', () => {
        const browserResponseReceived = {
          requestId: '0',
          response: {
            status: 200,
            headers: {},
            fromServiceWorker: true,
            encodedDataLength: -1,
          },
        }

        onFn
        .withArgs('Network.responseReceived')
        .yield(browserResponseReceived)

        expect(automation.onRequestEvent).not.toHaveBeenCalled()
      })
    })

    describe('.onRequestServedFromCache', () => {
      it('triggers onRemoveBrowserPreRequest', () => {
        const browserRequestServedFromCache = {
          requestId: '0',
        }

        onFn
        .withArgs('Network.requestServedFromCache')
        .yield(browserRequestServedFromCache)

        expectCalledWith(automation.onRemoveBrowserPreRequest, browserRequestServedFromCache.requestId)
      })

      it('ignores cached data url request ids', () => {
        onFn
        .withArgs('Network.requestWillBeSent')
        .yield({ requestId: '0', request: { url: 'data:font;base64' } })

        expect(cdpAutomation['cachedDataUrlRequestIds'].has('0')).toBe(true)
        expect(cdpAutomation['cachedDataUrlRequestIds']).toHaveProperty('size', 1)

        onFn
        .withArgs('Network.requestServedFromCache')
        .yield({ requestId: '0' })

        expect(automation.onRemoveBrowserPreRequest).not.toHaveBeenCalled()
        expect(cdpAutomation['cachedDataUrlRequestIds'].has('0')).toBe(false)
        expect(cdpAutomation['cachedDataUrlRequestIds']).toHaveProperty('size', 0)
      })
    })

    describe('.onRequestFailed', () => {
      it('triggers onRemoveBrowserPreRequest', () => {
        const browserRequestFailed = {
          requestId: '0',
        }

        onFn
        .withArgs('Network.loadingFailed')
        .yield(browserRequestFailed)

        expectCalledWith(automation.onRemoveBrowserPreRequest, browserRequestFailed.requestId)
      })
    })

    describe('.onWorkerRegistrationUpdated', () => {
      it('triggers onServiceWorkerRegistrationUpdated', () => {
        const browserWorkerRegistrationUpdated = {
          registrations: [{
            registrationId: '0',
            scopeURL: 'https://www.google.com',
          }],
        }

        onFn
        .withArgs('ServiceWorker.workerRegistrationUpdated')
        .yield(browserWorkerRegistrationUpdated)

        expectCalledWith(automation.onServiceWorkerRegistrationUpdated, browserWorkerRegistrationUpdated)
      })
    })

    describe('.onWorkerVersionUpdated', () => {
      it('triggers onServiceWorkerVersionUpdated', () => {
        const browserWorkerVersionUpdated = {
          versions: [{
            registrationId: '0',
            versionId: '1',
            scriptURL: 'https://www.google.com',
          }],
        }

        onFn
        .withArgs('ServiceWorker.workerVersionUpdated')
        .yield(browserWorkerVersionUpdated)

        expectCalledWith(automation.onServiceWorkerVersionUpdated, browserWorkerVersionUpdated)
      })
    })

    describe('get:cookies', () => {
      beforeEach(() => {
        sendDebuggerCommand.withArgs('Network.getAllCookies')
        .resolves({
          cookies: [
            { name: 'foo', value: 'f', path: '/', domain: 'localhost', secure: true, httpOnly: true, expires: 123 },
            { name: 'bar', value: 'b', path: '/', domain: 'localhost', secure: false, httpOnly: false, expires: 456 },
            { name: 'qux', value: 'q', path: '/', domain: 'foobar.com', secure: false, httpOnly: false, expires: 789 },
          ],
        })
      })

      it('returns cookies that match filter', () => {
        return onRequest('get:cookies', { domain: 'localhost' })
        .then((resp) => {
          expect(resp).toStrictEqual([
            { name: 'foo', value: 'f', path: '/', domain: 'localhost', secure: true, httpOnly: true, expirationDate: 123, sameSite: undefined },
            { name: 'bar', value: 'b', path: '/', domain: 'localhost', secure: false, httpOnly: false, expirationDate: 456, sameSite: undefined },
          ])
        })
      })

      it('returns all cookies if there is no filter', () => {
        return onRequest('get:cookies', {})
        .then((resp) => {
          expect(resp).toStrictEqual([
            { name: 'foo', value: 'f', path: '/', domain: 'localhost', secure: true, httpOnly: true, expirationDate: 123, sameSite: undefined },
            { name: 'bar', value: 'b', path: '/', domain: 'localhost', secure: false, httpOnly: false, expirationDate: 456, sameSite: undefined },
            { name: 'qux', value: 'q', path: '/', domain: 'foobar.com', secure: false, hostOnly: true, httpOnly: false, expirationDate: 789, sameSite: undefined },
          ])
        })
      })
    })

    describe('get:cookie', () => {
      beforeEach(() => {
        sendDebuggerCommand.withArgs('Network.getAllCookies')
        .resolves({
          cookies: [
            { name: 'session', value: 'key', path: '/login', domain: 'google.com', secure: true, httpOnly: true, expires: 123 },
          ],
        })
      })

      it('returns a specific cookie by name', () => {
        return onRequest('get:cookie', { domain: 'google.com', name: 'session' })
        .then((resp) => {
          expect(resp).toStrictEqual({ name: 'session', value: 'key', path: '/login', domain: 'google.com', secure: true, httpOnly: true, expirationDate: 123, sameSite: undefined, hostOnly: true })
        })
      })

      it('returns null when no cookie by name is found', () => {
        return onRequest('get:cookie', { domain: 'google.com', name: 'doesNotExist' })
        .then((resp) => {
          expect(resp).toBeNull()
        })
      })
    })

    describe('set:cookie', () => {
      beforeEach(() => {
        sendDebuggerCommand.withArgs('Network.setCookie', { domain: '.google.com', name: 'session', value: 'key', path: '/' })
        .resolves({ success: true })
        .withArgs('Network.setCookie', { domain: 'foo', path: '/bar', name: '', value: '' })
        .rejects(new Error('some error'))
        .withArgs('Network.getAllCookies')
        .resolves({
          cookies: [
            { name: 'session', value: 'key', path: '/', domain: '.google.com', secure: false, httpOnly: false },
          ],
        })
      })

      it('resolves with the cookie props', () => {
        return onRequest('set:cookie', { domain: 'google.com', name: 'session', value: 'key', path: '/' })
        .then((resp) => {
          expect(resp).toStrictEqual({ domain: '.google.com', expirationDate: undefined, httpOnly: false, name: 'session', value: 'key', path: '/', secure: false, sameSite: undefined })
        })
      })

      it('resolves with the cookie props (host only)', () => {
        sendDebuggerCommand
        .withArgs('Network.setCookie', { domain: 'google.com', name: 'session', value: 'key', path: '/' })
        .resolves({ success: true })
        .withArgs('Network.getAllCookies')
        .resolves({
          cookies: [
            { name: 'session', value: 'key', path: '/', domain: 'google.com', secure: false, httpOnly: false },
          ],
        })

        return onRequest('set:cookie', { domain: 'google.com', name: 'session', value: 'key', path: '/', hostOnly: true })
        .then((resp) => {
          expect(resp).toStrictEqual({ domain: 'google.com', expirationDate: undefined, hostOnly: true, httpOnly: false, name: 'session', value: 'key', path: '/', secure: false, sameSite: undefined })
        })
      })

      it('rejects with error', () => {
        return onRequest('set:cookie', { domain: 'foo', path: '/bar' })
        .then(() => {
          throw new Error('should have failed')
        }).catch((err) => {
          expect(err.message).toBe('some error')
        })
      })
    })

    describe('clear:cookie', () => {
      beforeEach(() => {
        sendDebuggerCommand.withArgs('Network.getAllCookies')
        .resolves({
          cookies: [
            { name: 'session', value: 'key', path: '/', domain: 'google.com', secure: true, httpOnly: true, expires: 123 },
            { name: 'shouldThrow', value: 'key', path: '/assets', domain: 'cdn.github.com', secure: false, httpOnly: true, expires: 123 },
          ],
        })

        sendDebuggerCommand.withArgs('Network.deleteCookies', { domain: 'cdn.github.com', name: 'shouldThrow' })
        .rejects(new Error('some error'))
        .withArgs('Network.deleteCookies')
        .resolves()
      })

      it('resolves single removed cookie', () => {
        return onRequest('clear:cookie', { domain: 'google.com', name: 'session' })
        .then((resp) => {
          expect(resp).toStrictEqual(
            { name: 'session', value: 'key', path: '/', domain: 'google.com', secure: true, httpOnly: true, expirationDate: 123, sameSite: undefined, hostOnly: true },
          )
        })
      })

      it('returns null when no cookie by name is found', () => {
        return onRequest('clear:cookie', { domain: 'google.com', name: 'doesNotExist' })
        .then((resp) => {
          expect(resp).toBeNull()
        })
      })

      it('rejects with error', () => {
        return onRequest('clear:cookie', { domain: 'cdn.github.com', name: 'shouldThrow' })
        .then(() => {
          throw new Error('should have failed')
        }).catch((err) => {
          expect(err.message).toBe('some error')
        })
      })
    })

    describe('take:screenshot', () => {
      beforeEach(() => {
        sendDebuggerCommand.withArgs('Browser.getVersion').resolves({ protocolVersion: '1.3' })
      })

      describe('when tab focus behavior default (disabled)', () => {
        it('resolves with base64 data URL', () => {
          sendDebuggerCommand.withArgs('Page.captureScreenshot').resolves({ data: 'foo' })

          return expect(onRequest('take:screenshot'))
          .resolves.toBe('data:image/png;base64,foo')
        })

        it('rejects nicely if Page.captureScreenshot fails', () => {
          sendDebuggerCommand.withArgs('Page.captureScreenshot').rejects()

          return expect(onRequest('take:screenshot'))
          .rejects.toThrow('The browser responded with an error when Cypress attempted to take a screenshot.')
        })
      })

      describe('when tab focus behavior is enabled', () => {
        let requireTabFocus
        let isHeadless

        beforeEach(() => {
          requireTabFocus = true
        })

        describe('when headless', () => {
          beforeEach(() => {
            isHeadless = true
          })

          it('does not try to comm with extension, simply brings page to front', async () => {
            cdpAutomation = await CdpAutomation.create(sendDebuggerCommand, onFn, offFn, sendCloseTargetCommand, automation, undefined, requireTabFocus, isHeadless)
            sendDebuggerCommand.withArgs('Page.captureScreenshot').resolves({ data: 'foo' })

            await expect(cdpAutomation.onRequest('take:screenshot', undefined)).resolves.toBe('data:image/png;base64,foo')
            expectNotCalledWith(sendDebuggerCommand, 'Runtime.evaluate')
            expectCalledWith(sendDebuggerCommand, 'Page.bringToFront')
          })
        })

        describe('when not headless', () => {
          beforeEach(async () => {
            isHeadless = false
            cdpAutomation = await CdpAutomation.create(sendDebuggerCommand, onFn, offFn, sendCloseTargetCommand, automation, undefined, requireTabFocus, isHeadless)
            sendDebuggerCommand.withArgs('Page.captureScreenshot').resolves({ data: 'foo' })
          })

          describe('and the extension activates the tab', () => {
            beforeEach(() => {
              sendDebuggerCommand.withArgs('Runtime.evaluate').resolves()
              sendDebuggerCommand.withArgs('Page.captureScreenshot').resolves({ data: 'foo' })
            })

            it('captures the screenshot', async () => {
              await expect(cdpAutomation.onRequest('take:screenshot', undefined)).resolves.toBe('data:image/png;base64,foo')
            })
          })

          describe('and the extension fails to activate the tab', () => {
            beforeEach(() => {
              sendDebuggerCommand.withArgs('Runtime.evaluate').rejects(new Error('Unable to communicate with Cypress Extension'))
              sendDebuggerCommand.withArgs('Page.bringToFront').resolves()
            })

            it('captures the screenshot', async () => {
              await expect(cdpAutomation.onRequest('take:screenshot', undefined)).resolves.toBe('data:image/png;base64,foo')
            })
          })
        })
      })
    })

    describe('reset:browser:state', () => {
      const storageTypes = 'indexeddb,local_storage,shader_cache,service_workers,cache_storage,interest_groups,shared_storage'

      const request = (url: string) => {
        onFn.withArgs('Network.requestWillBeSent').yield({ requestId: url, request: { url, method: 'GET', headers: {} }, type: 'Document', wallTime: 0 })
      }

      const clearedOrigins = () => {
        return callsWith(sendDebuggerCommand, 'Storage.clearDataForOrigin').map(([, params]) => params.origin)
      }

      beforeEach(() => {
        sendDebuggerCommand.withArgs('Network.clearBrowserCookies').resolves()
        sendDebuggerCommand.withArgs('Network.clearBrowserCache').resolves()
        sendDebuggerCommand.withArgs('Storage.clearDataForOrigin').resolves()
      })

      it('clears cookies and the cache for the whole browser', async () => {
        await onRequest('reset:browser:state')

        expectCalledWith(sendDebuggerCommand, 'Network.clearBrowserCookies')
        expectCalledWith(sendDebuggerCommand, 'Network.clearBrowserCache')
      })

      it('never clears every origin at once', async () => {
        await onRequest('reset:browser:state')

        expectNotCalledWith(sendDebuggerCommand, 'Storage.clearDataForOrigin', { origin: '*', storageTypes })
      })

      it('clears each http(s) origin the browser requested, by name', async () => {
        request('http://localhost:3500/fixtures/a.html')
        request('http://localhost:3500/fixtures/b.html')
        request('https://www.foobar.com:8443/api')
        request('chrome-extension://abc/background.js')
        request('blob:http://localhost:3500/1234')

        await onRequest('reset:browser:state')

        expect(clearedOrigins().sort()).toEqual(['http://localhost:3500', 'https://www.foobar.com:8443'])
        expectCalledWith(sendDebuggerCommand, 'Storage.clearDataForOrigin', { origin: 'http://localhost:3500', storageTypes })
      })

      it('does not clear an origin again once it was cleared', async () => {
        request('http://localhost:3500/fixtures/a.html')

        await onRequest('reset:browser:state')
        await onRequest('reset:browser:state')

        expect(clearedOrigins()).toEqual(['http://localhost:3500'])
      })

      it('runs every clear, then rejects naming each one that failed', async () => {
        sendDebuggerCommand.withArgs('Storage.clearDataForOrigin', { origin: 'http://localhost:3500', storageTypes }).rejects(new Error('Permission denied'))
        sendDebuggerCommand.withArgs('Network.clearBrowserCache').rejects(new Error('cache is busy'))
        request('http://localhost:3500/fixtures/a.html')
        request('http://localhost:3501/fixtures/b.html')

        await expect(onRequest('reset:browser:state')).rejects.toThrow(
          `Cypress could not clear the browser's state before the next spec:\n\nNetwork.clearBrowserCache: cache is busy\nStorage.clearDataForOrigin for http://localhost:3500: Permission denied`,
        )

        expect(clearedOrigins()).toEqual(['http://localhost:3500', 'http://localhost:3501'])
        expectCalledWith(sendDebuggerCommand, 'Network.clearBrowserCookies')
      })

      it('retries an origin whose clear failed on the next reset', async () => {
        sendDebuggerCommand.withArgs('Storage.clearDataForOrigin', { origin: 'http://localhost:3500', storageTypes }).rejects(new Error('Permission denied'))
        request('http://localhost:3500/fixtures/a.html')
        request('http://localhost:3501/fixtures/b.html')

        await expect(onRequest('reset:browser:state')).rejects.toThrow()
        await expect(onRequest('reset:browser:state')).rejects.toThrow()

        expect(clearedOrigins()).toEqual(['http://localhost:3500', 'http://localhost:3501', 'http://localhost:3500'])
      })

      it('clears the origins another instance recorded into a shared set', async () => {
        const storageOrigins = new Set<string>()
        const previousOnFn = createStub()

        await CdpAutomation.create(sendDebuggerCommand, previousOnFn, offFn, sendCloseTargetCommand, automation, undefined, false, false, storageOrigins)
        previousOnFn.withArgs('Network.requestWillBeSent').yield({ requestId: '1', request: { url: 'http://localhost:3500/', method: 'GET', headers: {} }, type: 'Document', wallTime: 0 })

        const next = await CdpAutomation.create(sendDebuggerCommand, createStub(), offFn, sendCloseTargetCommand, automation, undefined, false, false, storageOrigins)

        await next.onRequest('reset:browser:state', undefined)

        expect(clearedOrigins()).toEqual(['http://localhost:3500'])
      })
    })

    describe('reset:browser:tabs:for:next:spec', () => {
      it('sends the close target message for the attached target tabs', async () => {
        sendCloseTargetCommand.mockResolvedValue(undefined)

        await onRequest('reset:browser:tabs:for:next:spec', { shouldKeepTabOpen: true })

        expectCalledWith(sendCloseTargetCommand, true)
      })
    })

    describe('focus:browser:window', () => {
      it('sends Page.bringToFront when focus is requested', () => {
        sendDebuggerCommand.withArgs('Page.bringToFront').resolves()

        return onRequest('focus:browser:window').then((resp) => expect(resp).toBeUndefined())
      })
    })

    describe('get:heap:size:limit', () => {
      it('sends Runtime.evaluate to request the performance.memory.jsHeapSizeLimit', async () => {
        sendDebuggerCommand.withArgs('Runtime.evaluate', { expression: 'performance.memory.jsHeapSizeLimit' }).resolves()

        return onRequest('get:heap:size:limit').then((resp) => expect(resp).toBeUndefined())
      })
    })

    describe('collect:garbage', () => {
      it('sends HeapProfiler.collectGarbage when garbage collection is requested', async () => {
        sendDebuggerCommand.withArgs('HeapProfiler.collectGarbage').resolves()

        return onRequest('collect:garbage').then((resp) => expect(resp).toBeUndefined())
      })
    })

    describe('get:aut:url', () => {
      it('gets the application url via CDP', async () => {
        sendDebuggerCommand.withArgs('Page.getFrameTree').resolves({
          frameTree:
            {
              childFrames: [
                {
                  frame: {
                    id: '1',
                    name: 'Your project: foobar',
                    url: 'http://localhost:3500/fixtures/dom.html',
                  },
                },
              ],
            },
        })

        sendDebuggerCommand.withArgs('Runtime.evaluate').resolves({
          result: {
            type: 'string',
            value: 'http://localhost:3500/fixtures/dom.html',
          },
        })

        // @ts-expect-error - executionContexts is private and the context is a partial stub
        cdpAutomation.executionContexts.set(123, {
          auxData: {
            frameId: '1',
          },
        })

        const resp = await onRequest('get:aut:url')

        expect(resp).toBe('http://localhost:3500/fixtures/dom.html')

        expectCalledWith(sendDebuggerCommand, 'Runtime.evaluate', {
          expression: 'window.location.href',
          contextId: 123,
        })
      })

      it('gets the application url after the AUT overwrites window.name', async () => {
        const client = {
          send: createStub(() => Promise.resolve({})),
          on: vi.fn(),
          off: vi.fn(),
        }

        client.send.withArgs('Page.getFrameTree').resolves({
          frameTree: {
            frame: { id: 'root', url: 'about:blank' },
            childFrames: [
              {
                frame: {
                  id: 'reporter',
                  name: REPORTER_FRAME_NAME,
                  url: 'about:blank',
                },
              },
              {
                frame: {
                  id: '1',
                  name: 'Your project: foobar',
                  url: 'about:blank',
                },
              },
            ],
          },
        })

        // the AUT frame is identified by name while it is still on the blank page
        await cdpAutomation.seedFrameTree(client as any)
        expect(await cdpAutomation.isAUTFrame('1')).toBe(true)

        sendDebuggerCommand.withArgs('Page.getFrameTree').resolves({
          frameTree: {
            frame: { id: 'root', url: 'about:blank' },
            childFrames: [
              {
                frame: {
                  id: 'reporter',
                  name: REPORTER_FRAME_NAME,
                  url: 'about:blank',
                },
              },
              {
                frame: {
                  id: '1',
                  name: 'application-window-123',
                  url: 'http://localhost:3500/fixtures/dom.html',
                },
              },
            ],
          },
        })

        sendDebuggerCommand.withArgs('Runtime.evaluate').resolves({
          result: {
            type: 'string',
            value: 'http://localhost:3500/fixtures/dom.html',
          },
        })

        // @ts-expect-error - executionContexts is private and the context is a partial stub
        cdpAutomation.executionContexts.set(123, {
          auxData: {
            frameId: '1',
          },
        })

        expect(await onRequest('get:aut:url')).toBe('http://localhost:3500/fixtures/dom.html')

        expectCalledWith(sendDebuggerCommand, 'Runtime.evaluate', {
          expression: 'window.location.href',
          contextId: 123,
        })
      })

      it('falls back to the only child frame the runner does not own', async () => {
        sendDebuggerCommand.withArgs('Page.getFrameTree').resolves({
          frameTree: {
            frame: { id: 'root', url: 'about:blank' },
            childFrames: [
              { frame: { id: 'reporter', name: REPORTER_FRAME_NAME, url: 'about:blank' } },
              { frame: { id: '1', name: '', url: 'http://localhost:3500/fixtures/dom.html' } },
              { frame: { id: 'snapshot-0', name: `${AUT_SNAPSHOT_FRAME_NAME_IDENTIFIER} - 0: 'foobar'`, url: 'about:blank' } },
              { frame: { id: 'snapshot-1', name: `${AUT_SNAPSHOT_FRAME_NAME_IDENTIFIER} - 1: 'foobar'`, url: 'about:blank' } },
              { frame: { id: 'spec', name: `${SPEC_FRAME_NAME_IDENTIFIER}: '/__cypress/iframes/spec.js'`, url: 'http://localhost:3500/__cypress/iframes/spec.js' } },
            ],
          },
        })

        sendDebuggerCommand.withArgs('Runtime.evaluate').resolves({
          result: {
            type: 'string',
            value: 'http://localhost:3500/fixtures/dom.html',
          },
        })

        // @ts-expect-error - executionContexts is private and the context is a partial stub
        cdpAutomation.executionContexts.set(123, {
          auxData: {
            frameId: '1',
          },
        })

        expect(await onRequest('get:aut:url')).toBe('http://localhost:3500/fixtures/dom.html')

        expectCalledWith(sendDebuggerCommand, 'Runtime.evaluate', {
          expression: 'window.location.href',
          contextId: 123,
        })
      })

      it('fails rather than picking a runner frame when the AUT frame is gone', async () => {
        sendDebuggerCommand.withArgs('Page.getFrameTree').resolves({
          frameTree: {
            frame: { id: 'root', url: 'about:blank' },
            childFrames: [
              { frame: { id: 'reporter', name: REPORTER_FRAME_NAME, url: 'about:blank' } },
              { frame: { id: 'snapshot-0', name: `${AUT_SNAPSHOT_FRAME_NAME_IDENTIFIER} - 0: 'foobar'`, url: 'about:blank' } },
              { frame: { id: 'spec', name: `${SPEC_FRAME_NAME_IDENTIFIER}: '/__cypress/iframes/spec.js'`, url: 'http://localhost:3500/__cypress/iframes/spec.js' } },
              { frame: { id: 'bridge', name: `${SPEC_BRIDGE_FRAME_NAME_IDENTIFIER}: http://localhost:3500`, url: 'http://localhost:3500/__cypress/spec-bridge-iframes' } },
            ],
          },
        })

        await expect(onRequest('get:aut:url')).rejects.toThrow('Could not find AUT frame')
      })

      it('fails silently if the frame cannot be found', async () => {
        await expect(onRequest('get:aut:url')).rejects.toThrow('Could not find AUT frame')
      })
    })

    describe('reload:aut:frame', () => {
      it('reloads the application', async () => {
        sendDebuggerCommand.withArgs('Page.getFrameTree').resolves({
          frameTree:
            {
              childFrames: [
                {
                  frame: {
                    id: '1',
                    name: 'Your project: foobar',
                    url: 'http://localhost:3500/fixtures/dom.html',
                  },
                },
              ],
            },
        })

        // @ts-expect-error - executionContexts is private and the context is a partial stub
        cdpAutomation.executionContexts.set(123, {
          auxData: {
            frameId: '1',
          },
        })

        const resp = await onRequest('reload:aut:frame', { forceReload: false })

        expect(resp).toBeUndefined()

        expectCalledWith(sendDebuggerCommand, 'Runtime.evaluate', {
          expression: 'window.location.reload(false)',
          contextId: 123,
        })
      })

      it('reloads the application via the force option', async () => {
        sendDebuggerCommand.withArgs('Page.getFrameTree').resolves({
          frameTree:
            {
              childFrames: [
                {
                  frame: {
                    id: '1',
                    name: 'Your project: foobar',
                    url: 'http://localhost:3500/fixtures/dom.html',
                  },
                },
              ],
            },
        })

        // @ts-expect-error - executionContexts is private and the context is a partial stub
        cdpAutomation.executionContexts.set(123, {
          auxData: {
            frameId: '1',
          },
        })

        const resp = await onRequest('reload:aut:frame', { forceReload: true })

        expect(resp).toBeUndefined()

        expectCalledWith(sendDebuggerCommand, 'Runtime.evaluate', {
          expression: 'window.location.reload(true)',
          contextId: 123,
        })
      })

      it('fails if the frame cannot be found', async () => {
        await expect(onRequest('reload:aut:frame', { forceReload: false })).rejects.toThrow('Could not find AUT frame')
      })
    })

    describe('navigate:aut:history', () => {
      it('navigates the AUT history', async () => {
        sendDebuggerCommand.withArgs('Page.getFrameTree').resolves({
          frameTree:
            {
              childFrames: [
                {
                  frame: {
                    id: '1',
                    name: 'Your project: foobar',
                    url: 'http://localhost:3500/fixtures/dom.html',
                  },
                },
              ],
            },
        })

        // @ts-expect-error - executionContexts is private and the context is a partial stub
        cdpAutomation.executionContexts.set(123, {
          auxData: {
            frameId: '1',
          },
        })

        const resp = await onRequest('navigate:aut:history', { historyNumber: 1 })

        expect(resp).toBeUndefined()

        expectCalledWith(sendDebuggerCommand, 'Runtime.evaluate', {
          expression: 'window.history.go(1)',
          contextId: 123,
        })
      })

      it('fails if the frame cannot be found', async () => {
        await expect(onRequest('navigate:aut:history', { historyNumber: 1 })).rejects.toThrow('Could not find AUT frame')
      })
    })

    describe('remote:agent with a tab', () => {
      const tabRequest = { method: 'click', context: {}, args: {}, tab: { url: 'login' } }

      it('fails clearly when the browser has no tab tracking', async () => {
        expect(await onRequest('remote:agent', tabRequest)).toEqual({
          ok: false,
          error: { name: 'Error', message: '`cy.tab()` is not supported in Electron yet.', retry: false },
        })
      })

      it('looks for the tab among the ones it was given', async () => {
        const getTabs = vi.fn(() => [])

        cdpAutomation.useRemoteTabs(getTabs)

        expect(await onRequest('remote:agent', { ...tabRequest, method: 'resolve' })).toEqual({ ok: true, value: { elements: [] } })
        expect(getTabs).toHaveBeenCalled()
      })
    })

    describe('experimental driver events', () => {
      const remoteEvents = ['Runtime.exceptionThrown', 'Runtime.bindingCalled', 'Page.frameStoppedLoading', 'Page.navigatedWithinDocument']
      // every run listens for these too: AUT document requests, and beforeunload dialogs to accept
      const sharedEvents = ['Network.requestWillBeSent', 'Page.javascriptDialogOpening']

      it('does not listen for them without the remote AUT script', () => {
        remoteEvents.forEach((event) => expect(callsWith(onFn, event)).toHaveLength(0))
        sharedEvents.forEach((event) => expect(callsWith(onFn, event)).toHaveLength(1))
      })

      it('listens for them once the remote AUT script is added', async () => {
        vi.spyOn(CdpRemoteAgent.prototype, 'preload').mockResolvedValue()

        await cdpAutomation.addRemoteAutScript({ primaryOrigin: 'http://www.foobar.com', namespace: '__cypress' })

        remoteEvents.forEach((event) => expect(callsWith(onFn, event)).toHaveLength(1))
        sharedEvents.forEach((event) => expect(callsWith(onFn, event)).toHaveLength(2))
      })
    })

    describe('Runtime.exceptionThrown', () => {
      const emit = async (event: string, params: unknown) => {
        for (const [, listener] of callsWith(onFn, event)) {
          await listener(params)
        }
      }

      beforeEach(async () => {
        automation.push = vi.fn()
        vi.spyOn(CdpRemoteAgent.prototype, 'preload').mockResolvedValue()

        await cdpAutomation.addRemoteAutScript({ primaryOrigin: 'http://www.foobar.com', namespace: '__cypress' })

        const client = {
          send: createStub(() => Promise.resolve({})),
          on: vi.fn(),
          off: vi.fn(),
        }

        client.send.withArgs('Page.getFrameTree').resolves({
          frameTree: {
            frame: { id: 'root', url: 'about:blank' },
            childFrames: [{ frame: { id: '1', name: 'Your project: foobar', url: 'http://www.foobar.com/' } }],
          },
        })

        await cdpAutomation.seedFrameTree(client as any)

        emit('Runtime.executionContextCreated', { context: { id: 7, auxData: { frameId: '1', isDefault: true } } })
        emit('Runtime.executionContextCreated', { context: { id: 8, auxData: { frameId: '1', isDefault: false } } })
        emit('Runtime.executionContextCreated', { context: { id: 9, auxData: { frameId: 'root', isDefault: true } } })

        sendDebuggerCommand.withArgs('Runtime.callFunctionOn').resolves({ result: { value: { name: 'Error', message: 'app boom', stack: 'Error: app boom' } } })
        sendDebuggerCommand.withArgs('Runtime.releaseObject').resolves({})
      })

      it('pushes an error thrown in the AUT\'s main world', async () => {
        await emit('Runtime.exceptionThrown', { exceptionDetails: { executionContextId: 7, text: 'Uncaught', exception: { type: 'object', objectId: 'err' } } })

        expect(automation.push).toHaveBeenCalledWith('remote:uncaught:exception', {
          handlerType: 'error',
          error: { name: 'Error', message: 'app boom', stack: 'Error: app boom' },
        })
      })

      it('pushes a stub call from the AUT\'s main world only', async () => {
        await emit('Runtime.bindingCalled', { name: '__cypressRemoteStubCall', executionContextId: 7, payload: '{"id":"stub-1","args":[1]}' })
        await emit('Runtime.bindingCalled', { name: '__cypressRemoteStubCall', executionContextId: 9, payload: '{"id":"stub-1","args":[2]}' })

        expect(automation.push).toHaveBeenCalledOnce()
        expect(automation.push).toHaveBeenCalledWith('remote:stub:call', { id: 'stub-1', args: [1] })
      })

      it('answers a dialog, then reports it', async () => {
        sendDebuggerCommand.withArgs('Page.handleJavaScriptDialog').resolves({})

        await emit('Page.javascriptDialogOpening', { type: 'confirm', message: 'sure?' })
        await emit('Page.javascriptDialogOpening', { type: 'prompt', message: 'name?' })

        expectCalledWith(sendDebuggerCommand, 'Page.handleJavaScriptDialog', { accept: true })
        expectCalledWith(sendDebuggerCommand, 'Page.handleJavaScriptDialog', { accept: false })
        expect(automation.push).toHaveBeenCalledWith('remote:dialog', { type: 'confirm', message: 'sure?', accepted: true })
        expect(automation.push).toHaveBeenCalledWith('remote:dialog', { type: 'prompt', message: 'name?', accepted: false })
      })

      it('pushes the AUT frame\'s navigations only', async () => {
        const request = (params) => ({ request: { url: 'http://www.foobar.com/', method: 'GET', headers: {} }, wallTime: 0, ...params })

        await emit('Network.requestWillBeSent', request({ requestId: 'nav', loaderId: 'nav', frameId: '1', type: 'Document' }))
        await emit('Network.requestWillBeSent', request({ requestId: 'img', loaderId: 'nav', frameId: '1', type: 'Image' }))
        await emit('Network.requestWillBeSent', request({ requestId: 'child', loaderId: 'child', frameId: 'root', type: 'Document' }))
        await emit('Page.navigatedWithinDocument', { frameId: '1', url: 'http://www.foobar.com/#a', navigationType: 'fragment' })
        await emit('Page.navigatedWithinDocument', { frameId: '1', url: 'http://www.foobar.com/b', navigationType: 'historyApi' })
        await emit('Page.frameStoppedLoading', { frameId: '1' })
        await emit('Page.navigatedWithinDocument', { frameId: 'root', url: 'http://localhost/#a', navigationType: 'fragment' })

        expect(automation.push.mock.calls).toEqual([
          ['remote:navigation', { event: 'started' }],
          ['remote:navigation', { event: 'withinDocument', source: 'hashchange' }],
          ['remote:navigation', { event: 'withinDocument', source: 'history' }],
          ['remote:navigation', { event: 'stopped' }],
        ])
      })

      it('ignores errors from an isolated world or another frame', async () => {
        await emit('Runtime.exceptionThrown', { exceptionDetails: { executionContextId: 8, text: 'Uncaught', exception: { type: 'object', objectId: 'err' } } })
        await emit('Runtime.exceptionThrown', { exceptionDetails: { executionContextId: 9, text: 'Uncaught', exception: { type: 'object', objectId: 'err' } } })

        expect(automation.push).not.toHaveBeenCalled()
      })
    })

    describe('get:aut:title', () => {
      it('is able to get the AUT title', async () => {
        sendDebuggerCommand.withArgs('Page.getFrameTree').resolves({
          frameTree:
            {
              childFrames: [
                {
                  frame: {
                    id: '1',
                    name: 'Your project: foobar',
                    url: 'http://localhost:3500/fixtures/dom.html',
                  },
                },
              ],
            },
        })

        sendDebuggerCommand.withArgs('Runtime.evaluate').resolves({
          result: {
            type: 'string',
            value: 'mock title',
          },
        })

        // @ts-expect-error - executionContexts is private and the context is a partial stub
        cdpAutomation.executionContexts.set(123, {
          auxData: {
            frameId: '1',
          },
        })

        const resp = await onRequest('get:aut:title')

        expect(resp).toBe('mock title')

        expectCalledWith(sendDebuggerCommand, 'Runtime.evaluate', {
          expression: 'window.document.title',
          contextId: 123,
        })
      })

      it('does not throw if the AUT frame cannot be found by name', async () => {
        sendDebuggerCommand.withArgs('Page.getFrameTree').resolves({
          frameTree:
            {
              childFrames: [
                {
                  frame: {
                    id: '1',
                    name: '123456789',
                    url: 'http://localhost:3500/fixtures/dom.html',
                  },
                },
              ],
            },
        })

        sendDebuggerCommand.withArgs('Runtime.evaluate').resolves({
          result: {
            type: 'string',
            value: 'mock title',
          },
        })

        // @ts-expect-error - executionContexts is private and the context is a partial stub
        cdpAutomation.executionContexts.set(123, {
          auxData: {
            frameId: '1',
          },
        })

        const resp = await onRequest('get:aut:title')

        expect(resp).toBe('mock title')

        expectCalledWith(sendDebuggerCommand, 'Runtime.evaluate', {
          expression: 'window.document.title',
          contextId: 123,
        })
      })

      it('fails if the frame cannot be found', async () => {
        await expect(onRequest('get:aut:title')).rejects.toThrow('Could not find AUT frame')
      })
    })

    describe('activate:aut:frame', () => {
      beforeEach(() => {
        sendDebuggerCommand.withArgs('Page.getFrameTree').resolves({
          frameTree: {
            frame: { id: 'top' },
            childFrames: [{
              frame: { id: 'aut', name: 'Your project: Fixture Project', url: 'http://localhost:3500/fixtures/dom.html' },
            }],
          },
        })

        sendDebuggerCommand.withArgs('Page.createIsolatedWorld').resolves({ executionContextId: 456 })
      })

      it('evaluates a no-op with a user gesture in an isolated world of the AUT frame, without dispatching input', async () => {
        sendDebuggerCommand.withArgs('Runtime.evaluate').resolves({ result: { type: 'undefined' } })

        await onRequest('activate:aut:frame', {})

        expectCalledWith(sendDebuggerCommand, 'Page.createIsolatedWorld', {
          frameId: 'aut',
          worldName: '__cypress_user_activation__',
        })

        expectCalledWith(sendDebuggerCommand, 'Runtime.evaluate', {
          expression: 'void 0',
          contextId: 456,
          userGesture: true,
        })

        expectNotCalledWith(sendDebuggerCommand, 'Input.dispatchMouseEvent')
        expectNotCalledWith(sendDebuggerCommand, 'Input.dispatchKeyEvent')
      })

      it('rejects if the evaluation throws', async () => {
        sendDebuggerCommand.withArgs('Runtime.evaluate').resolves({ result: { type: 'object' }, exceptionDetails: { text: 'Uncaught' } })

        await expect(onRequest('activate:aut:frame', {})).rejects.toThrow('Unable to activate the AUT frame: Uncaught')
      })

      describe('when the frame was activated before', () => {
        beforeEach(async () => {
          sendDebuggerCommand.withArgs('Runtime.evaluate').resolves({ result: { type: 'undefined' } })

          await onRequest('activate:aut:frame', {})
        })

        it('evaluates in the world it made instead of making another', async () => {
          await onRequest('activate:aut:frame', {})

          expect(sendDebuggerCommand.withArgs('Page.createIsolatedWorld').calls).toHaveLength(1)
          expect(sendDebuggerCommand.withArgs('Runtime.evaluate', { expression: 'void 0', contextId: 456, userGesture: true }).calls).toHaveLength(2)
        })

        it('makes another once Chromium clears every context', async () => {
          sendDebuggerCommand.withArgs('Page.createIsolatedWorld').resolves({ executionContextId: 789 })

          onFn.withArgs('Runtime.executionContextsCleared').yield()

          await onRequest('activate:aut:frame', {})

          expect(sendDebuggerCommand.withArgs('Page.createIsolatedWorld').calls).toHaveLength(2)
        })

        it('makes another once Chromium reports the world destroyed', async () => {
          sendDebuggerCommand.withArgs('Page.createIsolatedWorld').resolves({ executionContextId: 789 })

          onFn.withArgs('Runtime.executionContextDestroyed').yield({ executionContextId: 456, executionContextUniqueId: 'unique-456' })

          await onRequest('activate:aut:frame', {})

          expect(sendDebuggerCommand.withArgs('Page.createIsolatedWorld').calls).toHaveLength(2)
          expectCalledWith(sendDebuggerCommand, 'Runtime.evaluate', { expression: 'void 0', contextId: 789, userGesture: true })
        })

        it('makes another once the frame\'s document has gone and taken the world with it', async () => {
          sendDebuggerCommand.withArgs('Runtime.evaluate', { expression: 'void 0', contextId: 456, userGesture: true }).rejects(new Error('Cannot find context with specified id'))
          sendDebuggerCommand.withArgs('Page.createIsolatedWorld').resolves({ executionContextId: 789 })
          sendDebuggerCommand.withArgs('Runtime.evaluate', { expression: 'void 0', contextId: 789, userGesture: true }).resolves({ result: { type: 'undefined' } })

          await onRequest('activate:aut:frame', {})

          expect(sendDebuggerCommand.withArgs('Page.createIsolatedWorld').calls).toHaveLength(2)
          expectCalledWith(sendDebuggerCommand, 'Runtime.evaluate', { expression: 'void 0', contextId: 789, userGesture: true })
        })
      })
    })

    describe('.onBeforeUnloadDialogOpening', () => {
      const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
      const dialog = { url: 'http://localhost:3500/fixtures/dom.html', message: '', hasBrowserHandler: true }

      beforeEach(() => {
        automation.push = vi.fn().mockResolvedValue(undefined)

        sendDebuggerCommand.withArgs('Page.getFrameTree').resolves({
          frameTree: { frame: { id: 'top' }, childFrames: [{ frame: { id: 'aut', name: 'Your project: Fixture Project' } }] },
        })

        sendDebuggerCommand.withArgs('Page.handleJavaScriptDialog').resolves()
      })

      it('accepts and reports a beforeunload dialog from the AUT', async () => {
        onFn.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, frameId: 'aut', type: 'beforeunload' })

        await flush()

        expectCalledWith(sendDebuggerCommand, 'Page.handleJavaScriptDialog', { accept: true })
        expectCalledWith(automation.push, 'beforeunload:dialog:accepted', { message: '', url: dialog.url })
      })

      // an open dialog blocks Page.getFrameTree until it is answered
      it('does not query the frame tree while the dialog is open', async () => {
        const frameTreeQueries = sendDebuggerCommand.withArgs('Page.getFrameTree').calls.length

        onFn.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, frameId: 'aut', type: 'beforeunload' })

        await flush()

        expect(sendDebuggerCommand.withArgs('Page.getFrameTree').calls).toHaveLength(frameTreeQueries)
      })

      it('leaves a beforeunload dialog from the top frame for the user', async () => {
        // @ts-expect-error - _getAutFrame is private, and looks up the frame tree
        await cdpAutomation._getAutFrame()

        onFn.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, frameId: 'top', type: 'beforeunload' })

        await flush()

        expectNotCalledWith(sendDebuggerCommand, 'Page.handleJavaScriptDialog')
        expect(automation.push).not.toHaveBeenCalled()
      })

      it('knows the top frame from when it attached, before anything looked up the AUT frame', async () => {
        const send = createStub()

        send.withArgs('Page.getFrameTree').resolves({ frameTree: { frame: { id: 'top' }, childFrames: [] } })
        send.withArgs('Page.handleJavaScriptDialog').resolves()

        const on = createStub()

        await CdpAutomation.create(send, on, vi.fn(), vi.fn(), automation)

        on.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, frameId: 'top', type: 'beforeunload' })

        await flush()

        expectNotCalledWith(send, 'Page.handleJavaScriptDialog')
        expect(automation.push).not.toHaveBeenCalled()
      })

      it('leaves the runner\'s dialog without a frame id when it saw the top frame before the runner loaded', async () => {
        const send = createStub()

        send.withArgs('Page.getFrameTree').resolves({ frameTree: { frame: { id: 'top', url: 'about:blank' }, childFrames: [] } })
        send.withArgs('Page.handleJavaScriptDialog').resolves()

        const on = createStub()

        await CdpAutomation.create(send, on, vi.fn(), vi.fn(), automation)

        on.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, url: 'http://localhost:3500/__/#/specs/runner?file=cypress/e2e/editor.cy.ts', frameId: undefined, type: 'beforeunload' })

        await flush()

        expectNotCalledWith(send, 'Page.handleJavaScriptDialog')
      })

      it('tells the runner\'s dialog by its url when it doesn\'t know the top frame', async () => {
        const send = createStub()

        send.withArgs('Page.getFrameTree').rejects(new Error('Target closed'))
        send.withArgs('Page.handleJavaScriptDialog').resolves()

        const on = createStub()

        await CdpAutomation.create(send, on, vi.fn(), vi.fn(), automation)

        on.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, url: 'http://localhost:3500/__/#/specs/runner?file=cypress/e2e/editor.cy.ts', frameId: 'top', type: 'beforeunload' })

        await flush()

        expectNotCalledWith(send, 'Page.handleJavaScriptDialog')
      })

      describe('when the frame tree lookup at attach failed', () => {
        let send: ReturnType<typeof createStub>
        let on: ReturnType<typeof createStub>

        beforeEach(async () => {
          send = createStub()
          send.withArgs('Page.getFrameTree').rejects(new Error('Target closed'))
          send.withArgs('Page.handleJavaScriptDialog').resolves()

          on = createStub()

          const automationWithoutTopFrame = await CdpAutomation.create(send, on, vi.fn(), vi.fn(), automation)

          // Safe because _listenForFrameTreeChanges only subscribes with the client's `on` and calls its `send`
          automationWithoutTopFrame._listenForFrameTreeChanges({ on, send } as any)
          on.withArgs('Page.frameNavigated').yield({ frame: { id: 'top', url: 'http://localhost:3500/__/' } })
        })

        // Firebase Auth serves its sign-in handler under the same path as Cypress's runner
        it('knows the top frame from the runner page\'s navigation, so an AUT page under `/__/` is accepted', async () => {
          on.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, url: 'https://app.example.com/__/auth/handler', frameId: 'aut', type: 'beforeunload' })

          await flush()

          expectCalledWith(send, 'Page.handleJavaScriptDialog', { accept: true })
        })

        it('tells an AUT page under `/__/` from the runner\'s page when the dialog has no frame id', async () => {
          on.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, url: 'http://localhost:3500/__/#/specs/runner?file=cypress/e2e/editor.cy.ts', frameId: undefined, type: 'beforeunload' })
          on.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, url: 'https://app.example.com/__/auth/handler', frameId: undefined, type: 'beforeunload' })

          await flush()

          expect(send.withArgs('Page.handleJavaScriptDialog').calls).toHaveLength(1)
          expectCalledWith(automation.push, 'beforeunload:dialog:accepted', { message: '', url: 'https://app.example.com/__/auth/handler' })
        })
      })

      it('only reports a dialog the browser accepts itself', async () => {
        cdpAutomation.browserAcceptsBeforeUnloadDialogs = true

        onFn.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, frameId: 'aut', type: 'beforeunload' })

        await flush()

        expectNotCalledWith(sendDebuggerCommand, 'Page.handleJavaScriptDialog')
        expectCalledWith(automation.push, 'beforeunload:dialog:accepted', { message: '', url: dialog.url })
      })

      it('tells the runner\'s dialog by its url when the event has no frame id', async () => {
        onFn.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, url: 'http://localhost:3500/__/#/specs/runner?file=cypress/e2e/editor.cy.ts', frameId: undefined, type: 'beforeunload' })
        onFn.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, frameId: undefined, type: 'beforeunload' })

        await flush()

        expect(sendDebuggerCommand.withArgs('Page.handleJavaScriptDialog').calls).toHaveLength(1)
        expectCalledWith(automation.push, 'beforeunload:dialog:accepted', { message: '', url: dialog.url })
      })

      it('leaves a beforeunload dialog to the experimental driver, which answers every dialog itself', async () => {
        // @ts-expect-error - answersAutDialogs is private, and set by addRemoteAutScript
        cdpAutomation.answersAutDialogs = true

        onFn.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, frameId: 'aut', type: 'beforeunload' })

        await flush()

        expectNotCalledWith(sendDebuggerCommand, 'Page.handleJavaScriptDialog')
        expect(automation.push).not.toHaveBeenCalled()
      })

      it('leaves other dialog types alone', async () => {
        onFn.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, frameId: 'aut', type: 'confirm' })

        await flush()

        expectNotCalledWith(sendDebuggerCommand, 'Page.handleJavaScriptDialog')
        expect(automation.push).not.toHaveBeenCalled()
      })

      it('does not report a dialog it failed to accept', async () => {
        sendDebuggerCommand.withArgs('Page.handleJavaScriptDialog').rejects(new Error('No dialog is showing'))

        onFn.withArgs('Page.javascriptDialogOpening').yield({ ...dialog, frameId: 'aut', type: 'beforeunload' })

        await flush()

        expect(automation.push).not.toHaveBeenCalled()
      })
    })

    describe('isAUTFrame', () => {
      afterEach(() => {
        delete process.env.CYPRESS_INTERNAL_E2E_TESTING_SELF
      })

      it('matches the top-level AUT child frame', async () => {
        // @ts-expect-error - private cache used by _isAUTFrame
        cdpAutomation.frameTree = {
          frame: { id: 'root', url: 'about:blank' },
          childFrames: [
            {
              frame: {
                id: 'aut-outer',
                name: 'Your project: foobar',
                url: 'http://localhost:3500/',
              },
            },
          ],
        }

        expect(await cdpAutomation.isAUTFrame('aut-outer')).toBe(true)
        expect(await cdpAutomation.isAUTFrame('other')).toBe(false)
      })

      it('matches the nested AUT frame under cy-in-cy', async () => {
        process.env.CYPRESS_INTERNAL_E2E_TESTING_SELF = '1'

        // @ts-expect-error - private cache used by _isAUTFrame
        cdpAutomation.frameTree = {
          frame: { id: 'root', url: 'about:blank' },
          childFrames: [
            {
              frame: {
                id: 'aut-outer',
                name: 'Your project: outer',
                url: 'http://localhost:3000/__/',
              },
              childFrames: [
                {
                  frame: {
                    id: 'aut-inner',
                    name: 'Your project: inner',
                    url: 'http://localhost:3500/',
                  },
                },
              ],
            },
          ],
        }

        expect(await cdpAutomation.isAUTFrame('aut-inner')).toBe(true)
        expect(await cdpAutomation.isAUTFrame('aut-outer')).toBe(false)
      })

      it('keeps matching the AUT frame after the AUT overwrites window.name', async () => {
        // @ts-expect-error - private cache used by _isAUTFrame
        cdpAutomation.frameTree = {
          frame: { id: 'root', url: 'about:blank' },
          childFrames: [
            {
              frame: {
                id: 'reporter',
                name: REPORTER_FRAME_NAME,
                url: 'about:blank',
              },
            },
            {
              frame: {
                id: 'aut',
                name: 'Your project: foobar',
                url: 'about:blank',
              },
            },
          ],
        }

        expect(await cdpAutomation.isAUTFrame('aut')).toBe(true)

        // @ts-expect-error - private cache used by _isAUTFrame
        cdpAutomation.frameTree = {
          frame: { id: 'root', url: 'about:blank' },
          childFrames: [
            {
              frame: {
                id: 'reporter',
                name: REPORTER_FRAME_NAME,
                url: 'about:blank',
              },
            },
            {
              frame: {
                id: 'aut',
                name: 'application-window-123',
                url: 'http://localhost:3500/',
              },
            },
          ],
        }

        expect(await cdpAutomation.isAUTFrame('aut')).toBe(true)
        expect(await cdpAutomation.isAUTFrame('reporter')).toBe(false)
      })

      it('stops matching the remembered AUT frame once it detaches', async () => {
        // @ts-expect-error - private cache used by _isAUTFrame
        cdpAutomation.frameTree = {
          frame: { id: 'root', url: 'about:blank' },
          childFrames: [
            {
              frame: {
                id: 'aut',
                name: 'Your project: foobar',
                url: 'about:blank',
              },
            },
          ],
        }

        expect(await cdpAutomation.isAUTFrame('aut')).toBe(true)

        // @ts-expect-error - private cache used by _isAUTFrame
        cdpAutomation.frameTree = {
          frame: { id: 'root', url: 'about:blank' },
          childFrames: [],
        }

        expect(await cdpAutomation.isAUTFrame('aut')).toBe(false)
      })
    })

    describe('onAUTFrameNavigated', () => {
      it('notifies subscribers with the committed URL for AUT frame navigations only', async () => {
        // @ts-expect-error - private cache used by _isAUTFrame
        cdpAutomation.frameTree = {
          frame: { id: 'root', url: 'about:blank' },
          childFrames: [
            {
              frame: {
                id: 'aut-outer',
                name: 'Your project: foobar',
                url: 'http://localhost:3500/',
              },
            },
          ],
        }

        const client = {
          send: createStub(() => Promise.resolve({})),
          on: vi.fn(),
          off: vi.fn(),
        }

        cdpAutomation._listenForFrameTreeChanges(client as any)

        const onFrameNavigated = callsWith(client.on, 'Page.frameNavigated')[0][1]
        const listener = vi.fn()
        const unsubscribe = cdpAutomation.onAUTFrameNavigated(listener)

        onFrameNavigated({ frame: { id: 'other-frame', url: 'https://other.test/' } })
        onFrameNavigated({ frame: { id: 'aut-outer', url: 'https://app.test/dashboard' } })

        await Promise.resolve()
        await Promise.resolve()

        expect(listener).toHaveBeenCalledOnce()
        expectCalledWith(listener, 'https://app.test/dashboard')

        unsubscribe()
        onFrameNavigated({ frame: { id: 'aut-outer', url: 'https://app.test/next' } })

        await Promise.resolve()
        await Promise.resolve()

        expect(listener).toHaveBeenCalledOnce()
      })
    })
  })
})
