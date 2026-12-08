/**
 * @vitest-environment jsdom
 */
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import { handleOriginFn } from '../../../src/cross-origin/origin_fn'
import { syncConfigToCurrentOrigin } from '../../../src/util/config'

vi.mock('../../../src/util/config', () => {
  return {
    syncConfigToCurrentOrigin: vi.fn(),
    syncExposeToCurrentOrigin: vi.fn(),
  }
})

describe('handleOriginFn', () => {
  let runOriginFn: (options: Record<string, unknown>) => void
  let toPrimary: ReturnType<typeof vi.fn>
  let cyState: Record<string, any>
  let cy: { reset: ReturnType<typeof vi.fn>, state: (...args: [key: any, value?: any]) => any }

  const runOptions = {
    config: {},
    args: undefined,
    expose: {},
    fn: '() => {}',
    skipConfigValidation: false,
    logCounter: 12,
    state: {
      autLocation: 'http://www.foobar.com:3500/fixtures/secondary-origin.html',
      viewportWidth: 1000,
      viewportHeight: 660,
      runnable: {
        id: 'r3',
        type: 'test',
        title: 'logs in on the secondary origin',
        ctx: {},
        _currentRetry: 0,
        _timeout: 4000,
        titlePath: ['cy.origin', 'logs in on the secondary origin'],
      },
    },
  }

  const sentToPrimary = async (event: string) => {
    await vi.waitFor(() => {
      expect(toPrimary).toHaveBeenCalledWith(event, expect.anything(), expect.anything())
    })

    return toPrimary.mock.calls.find(([sent]) => sent === event)
  }

  beforeEach(() => {
    toPrimary = vi.fn()
    cyState = {}

    cy = {
      reset: vi.fn(),
      state: (...args: [key: any, value?: any]) => {
        const [key, value] = args

        if (typeof key === 'object') {
          Object.assign(cyState, key)

          return
        }

        if (args.length > 1) {
          cyState[key] = value

          return
        }

        return cyState[key]
      },
    }

    const Cypress = {
      config: vi.fn(),
      mocha: { createTest: (title: string) => ({ title }) },
      primaryOriginCommunicator: { emit: vi.fn() },
      specBridgeCommunicator: {
        toPrimary,
        on: (event: string, handler: typeof runOriginFn) => {
          if (event === 'run:origin:fn') {
            runOriginFn = handler
          }
        },
      },
    }

    vi.stubGlobal('Cypress', Cypress)

    // @ts-expect-error - fakes cover only what handleOriginFn uses
    handleOriginFn(Cypress, cy)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reports a failure to set up state without syncing globals back to the primary', async () => {
    runOriginFn({ ...runOptions, state: { ...runOptions.state, runnable: undefined } })

    const [, details, options] = (await sentToPrimary('ran:origin:fn'))!

    expect(details.err).toBeInstanceOf(TypeError)
    expect(details.err.message).toBe('Cannot read properties of undefined (reading \'type\')')
    expect(options).toEqual({ syncGlobals: false })
    expect(cyState.runnable).toBeUndefined()
  })

  it('marks the runnable as passed when setup fails after it is stored', async () => {
    // Synthetic: stands in for any failure once the runnable from the primary is stored
    const err = new Error('synthetic failure while syncing config')

    vi.mocked(syncConfigToCurrentOrigin).mockImplementationOnce(() => {
      throw err
    })

    runOriginFn(runOptions)

    const [, details, options] = (await sentToPrimary('ran:origin:fn'))!

    expect(details).toEqual({ err })
    expect(options).toEqual({ syncGlobals: false })
    expect(cyState.runnable).toMatchObject({ id: 'r3', state: 'passed' })
  })
})
