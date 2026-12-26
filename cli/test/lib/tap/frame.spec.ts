import { beforeEach, describe, expect, it, vi } from 'vitest'
import { stripVTControlCharacters } from 'util'

import logger from '../../../lib/logger'
import { resolveSession } from '../../../lib/cypress-sessions'
import { withTapConnection } from '../../../lib/tap/tap-connection'
import { resolveAutFrame, assertFrameReadable, withResolvedAutFrame } from '../../../lib/tap/aut/frame'
import type { TapConnection } from '../../../lib/tap/tap-connection'
import type { TapCliOptions } from '../../../lib/tap/types'
import type { TapNativeResults } from '../../../lib/tap/render'

vi.mock('../../../lib/cypress-sessions', async (importActual) => {
  const actual = await importActual<typeof import('../../../lib/cypress-sessions')>()

  return { ...actual, resolveSession: vi.fn() }
})

vi.mock('../../../lib/tap/tap-connection', async (importActual) => {
  const actual = await importActual<typeof import('../../../lib/tap/tap-connection')>()

  return { ...actual, withTapConnection: vi.fn() }
})

const SESSION_ID = 'S1'

// A frame tree matching the real runner page: the AUT child frame plus the
// snapshot double-buffers and the spec bridge, which the resolver must ignore.
const frameTree = (autUrl = 'http://localhost:5555/index.html') => {
  return {
    frame: { id: 'top', name: '', url: 'http://localhost:5555/__/' },
    childFrames: [
      { frame: { id: 'aut-frame-id', name: 'Your project: \'Test Project\'', url: autUrl } },
      { frame: { id: 'snap-0', name: 'AUT Snapshot - 0: \'Test Project\'', url: 'about:blank' } },
      { frame: { id: 'spec', name: 'Your Spec: \'/…/login.cy.js\'', url: 'http://localhost:5555/__cypress/iframes/x' } },
    ],
  }
}

// The experimental driver's snapshot frame, which the app hides with `visibility`
// whenever it isn't showing a snapshot.
const withRemoteSnapshotFrame = (tree: ReturnType<typeof frameTree>) => {
  return {
    ...tree,
    childFrames: [
      ...tree.childFrames,
      { frame: { id: 'remote-snap', name: 'AUT Snapshot - remote: \'Test Project\'', url: 'http://localhost:5555/__/' } },
    ],
  }
}

const makePageClient = (tree: ReturnType<typeof frameTree>, { snapshotVisible = false } = {}) => {
  return {
    Page: {
      enable: vi.fn().mockResolvedValue(undefined),
      getFrameTree: vi.fn().mockResolvedValue({ frameTree: tree }),
    },
    DOM: {
      getFrameOwner: vi.fn().mockResolvedValue({ backendNodeId: 42 }),
      resolveNode: vi.fn().mockResolvedValue({ object: { objectId: 'owner-iframe' } }),
    },
    Runtime: {
      callFunctionOn: vi.fn().mockResolvedValue({ result: { value: snapshotVisible } }),
      releaseObject: vi.fn().mockResolvedValue(undefined),
    },
  }
}

describe('lib/tap/aut/frame resolveAutFrame', () => {
  it('resolves the AUT child frame by its name prefix, ignoring snapshot buffers and the spec bridge', async () => {
    const client = makePageClient(frameTree())

    const frame = await resolveAutFrame(client as any, SESSION_ID)

    expect(frame).to.deep.eq({ frameId: 'aut-frame-id' })
    // getFrameTree takes no params — CRI routes the session id by type.
    expect(client.Page.getFrameTree).toHaveBeenCalledWith(SESSION_ID)
  })

  it('resolves the experimental driver\'s snapshot frame while it shows a snapshot', async () => {
    const client = makePageClient(withRemoteSnapshotFrame(frameTree()), { snapshotVisible: true })

    const frame = await resolveAutFrame(client as any, SESSION_ID)

    expect(frame).to.deep.eq({ frameId: 'remote-snap' })
    expect(client.DOM.getFrameOwner).toHaveBeenCalledWith({ frameId: 'remote-snap' }, SESSION_ID)
    expect(client.Runtime.releaseObject).toHaveBeenCalledWith({ objectId: 'owner-iframe' }, SESSION_ID)
  })

  it('resolves the AUT frame while the experimental driver\'s snapshot frame is hidden', async () => {
    const client = makePageClient(withRemoteSnapshotFrame(frameTree()), { snapshotVisible: false })

    const frame = await resolveAutFrame(client as any, SESSION_ID)

    expect(frame).to.deep.eq({ frameId: 'aut-frame-id' })
  })

  it('resolves the AUT frame when the snapshot frame goes away while it is checked', async () => {
    const client = makePageClient(withRemoteSnapshotFrame(frameTree()), { snapshotVisible: true })

    client.DOM.getFrameOwner.mockRejectedValue(new Error('Frame with the given id was not found.'))

    const frame = await resolveAutFrame(client as any, SESSION_ID)

    expect(frame).to.deep.eq({ frameId: 'aut-frame-id' })
  })

  it('does not look for a shown snapshot frame under the legacy driver, which has none', async () => {
    const client = makePageClient(frameTree())

    await resolveAutFrame(client as any, SESSION_ID)

    expect(client.DOM.getFrameOwner).not.toHaveBeenCalled()
  })

  it('throws NO_AUT_FRAME when no frame matches (no spec loaded yet)', async () => {
    const client = makePageClient({
      frame: { id: 'top', name: '', url: 'http://localhost:5555/__/' },
      childFrames: [{ frame: { id: 'snap-0', name: 'AUT Snapshot - 0: \'x\'', url: 'about:blank' } }],
    })

    await expect(resolveAutFrame(client as any, SESSION_ID)).rejects.toMatchObject({
      name: 'TapError',
      code: 'NO_AUT',
    })
  })
})

describe('lib/tap/aut/frame assertFrameReadable', () => {
  const sessionForRunState = (envelope: unknown) => {
    return { call: vi.fn().mockResolvedValue(envelope) } as unknown as TapConnection
  }

  it('resolves once the run has settled to passed', async () => {
    const session = sessionForRunState({ result: { spec: 'login.cy.js', totalSpecs: 1, state: 'passed' } })

    await expect(assertFrameReadable(session)).resolves.toBeUndefined()
    // Gated on the run-state the status command also reads.
    expect(session.call).toHaveBeenCalledWith('exec', ['run-state', {}, {}])
  })

  it('resolves once the run has settled to failed', async () => {
    const session = sessionForRunState({ result: { spec: 'login.cy.js', totalSpecs: 1, state: 'failed' } })

    await expect(assertFrameReadable(session)).resolves.toBeUndefined()
  })

  // Naming the spec is what makes the wait actionable — it says what to poll on.
  it('rejects mid-run with SPEC_IN_PROGRESS so a poller waits for the app to settle', async () => {
    const session = sessionForRunState({ result: { spec: 'login.cy.js', totalSpecs: 1, state: 'running' } })

    await expect(assertFrameReadable(session)).rejects.toMatchObject({
      name: 'TapError',
      code: 'SPEC_IN_PROGRESS',
      detail: 'The spec login.cy.js is currently running.',
    })
  })

  it('rejects with SPEC_NOT_STARTED — distinct from mid-run — when no spec has run', async () => {
    const session = sessionForRunState({ result: { spec: null, totalSpecs: 3 } })

    await expect(assertFrameReadable(session)).rejects.toMatchObject({
      name: 'TapError',
      code: 'SPEC_NOT_STARTED',
    })
  })

  it('rejects a spec still building with SPEC_NOT_STARTED — loading is not a verdict, so there is no run to read', async () => {
    const session = sessionForRunState({ result: { spec: 'login.cy.js', totalSpecs: 1, state: 'loading', startedAt: null } })

    await expect(assertFrameReadable(session)).rejects.toMatchObject({
      name: 'TapError',
      code: 'SPEC_NOT_STARTED',
    })
  })

  it('reads the frame of a finished spec whose other details have another shape', async () => {
    const session = sessionForRunState({ result: { spec: 'login.cy.js', state: 'passed', pinned: { test: 'r2', row: 3 } } })

    await expect(assertFrameReadable(session)).resolves.toBeUndefined()
  })

  it('rejects a state it does not know with SPEC_NOT_STARTED', async () => {
    const session = sessionForRunState({ result: { spec: 'login.cy.js', totalSpecs: 1, state: 'paused' } })

    await expect(assertFrameReadable(session)).rejects.toMatchObject({ name: 'TapError', code: 'SPEC_NOT_STARTED' })
  })

  it('rejects a run state that names no spec with PROTOCOL_MISMATCH', async () => {
    const session = sessionForRunState({ result: { state: 'passed' } })

    await expect(assertFrameReadable(session)).rejects.toMatchObject({
      name: 'TapError',
      code: 'PROTOCOL_MISMATCH',
    })
  })

  it('surfaces an app-side run-state error envelope as a TapError', async () => {
    const session = sessionForRunState({ error: { code: 'BOOM', detail: 'run-state blew up' } })

    await expect(assertFrameReadable(session)).rejects.toMatchObject({
      name: 'TapError',
      code: 'BOOM',
      detail: 'run-state blew up',
    })
  })
})

describe('lib/tap/aut/frame withResolvedAutFrame', () => {
  const stdout = (): string => vi.mocked(console.log).mock.calls.flat().join(' ')
  const stderr = (): string => vi.mocked(console.error).mock.calls.flat().join(' ')

  beforeEach(() => {
    const session = {
      call: vi.fn().mockResolvedValue({ result: { spec: 'login.cy.js', totalSpecs: 1, state: 'passed' } }),
      client: makePageClient(frameTree()),
      sessionId: SESSION_ID,
    } as unknown as TapConnection

    vi.mocked(resolveSession).mockResolvedValue({ session: {}, reason: 'only', candidateCount: 1 } as any)
    vi.mocked(withTapConnection).mockImplementation((_session: any, use: any) => use(session))

    logger.reset()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  const read = async (result: TapNativeResults['dom'], options: TapCliOptions = { json: true } as TapCliOptions): Promise<number> => {
    return withResolvedAutFrame(options, async () => result, 'dom')
  }

  const ambiguous: TapNativeResults['dom'] = {
    ambiguous: true,
    selector: '.item',
    count: 2,
    selectors: [{ index: 0, selector: '#first' }, { index: 1, selector: '#second' }],
  }

  it('prints the read and exits 0', async () => {
    expect(await read({ found: true, html: '<p>hi</p>' })).to.eq(0)
    expect(stdout()).toContain('"html": "<p>hi</p>"')
  })

  it('exits 1 on an ambiguous selector — the read that was asked for did not happen', async () => {
    expect(await read(ambiguous)).to.eq(1)
  })

  it('still prints the ambiguity answer as a result, so the matches to choose between survive the non-zero exit', async () => {
    await read(ambiguous)

    expect(JSON.parse(stdout())).to.deep.eq(ambiguous)
    expect(stderr()).to.eq('')
  })

  it('renders the ambiguity for a human on stdout too, exiting 1 all the same', async () => {
    expect(await read(ambiguous, {} as TapCliOptions)).to.eq(1)

    expect(stripVTControlCharacters(stdout())).toContain('matched 2 elements but must be unique')
    expect(stderr()).to.eq('')
  })
})
