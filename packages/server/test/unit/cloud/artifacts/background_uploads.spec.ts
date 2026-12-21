import { Console } from 'node:console'
import Bluebird from 'bluebird'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import * as capture from '../../../../lib/capture'
import { BackgroundUploads, bindBluebirdCallbacksToTheirContext } from '../../../../lib/cloud/artifacts/background_uploads'

const { mockWriteToTerminal } = vi.hoisted(() => ({ mockWriteToTerminal: vi.fn() }))

vi.mock('../../../../lib/capture', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../lib/capture')>()

  return { ...actual, writeToTerminal: mockWriteToTerminal }
})

describe('lib/cloud/artifacts/background_uploads', () => {
  let write: MockInstance<typeof process.stdout.write>
  let captured: ReturnType<typeof capture.stdout>

  beforeAll(() => {
    bindBluebirdCallbacksToTheirContext()
  })

  beforeEach(() => {
    mockWriteToTerminal.mockReset()
    write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    vi.stubGlobal('console', new Console({ stdout: process.stdout, stderr: process.stderr }))
    captured = capture.stdout()
  })

  afterEach(() => {
    capture.restore()
    write.mockRestore()
    vi.unstubAllGlobals()
  })

  it('keeps a Bluebird callback the running spec schedules in the same tick as a job\'s out of that job\'s output', async () => {
    const uploads = new BackgroundUploads()

    const started = uploads.start(() => {
      return Bluebird.resolve().then(() => {
        process.stdout.write('  - Video - Done Uploading 1.2 MB in 391ms 1/1\n')
      })
    })

    Bluebird.reject(new Error('getaddrinfo ENOTFOUND api.cypress.io')).catch(() => {
      process.stdout.write('  Running:  checkout.cy.ts\n')
    })

    await started
    await uploads.drain()

    expect(captured.data).toStrictEqual(['  Running:  checkout.cy.ts\n'])
    expect(mockWriteToTerminal).toHaveBeenCalledExactlyOnceWith('  - Video - Done Uploading 1.2 MB in 391ms 1/1\n')
  })

  it('keeps a Bluebird callback registered before the uploads were set up out of a job\'s output', async () => {
    let browserConnected: () => void = () => {}

    Bluebird.fromCallback<void>((cb) => browserConnected = () => cb(null)).then(() => {
      process.stdout.write('  Running:  checkout.cy.ts\n')
    })

    const uploads = new BackgroundUploads()

    await uploads.start(async () => {
      browserConnected()
      await Bluebird.delay(5)
      process.stdout.write('  - Video - Done Uploading 1.2 MB in 391ms 1/1\n')
    })

    await uploads.drain()

    expect(captured.data).toStrictEqual(['  Running:  checkout.cy.ts\n'])
    expect(mockWriteToTerminal).toHaveBeenCalledExactlyOnceWith('  - Video - Done Uploading 1.2 MB in 391ms 1/1\n')
  })
})
