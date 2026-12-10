import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { QueryStep } from '../../../../src/remote/protocol'
import { createRemoteSubject } from '../../../../src/cy/remote/locators'
import { createRemoteSnapshots } from '../../../../src/cy/remote/snapshots'

const SNAPSHOT_ID = '3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85'

// lets the snapshot's promise chains run
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('experimental driver snapshots', () => {
  let store: () => void
  let sent: string[]
  let Cypress: any

  beforeEach(() => {
    const stored = new Promise<void>((resolve) => {
      store = resolve
    })

    sent = []
    Cypress = {
      browser: { name: 'chrome', family: 'chromium' },
      state: () => undefined,
      config: () => undefined,
      automation: vi.fn((message: string) => {
        sent.push(message)

        if (message === 'remote:snapshot') {
          return Promise.resolve({ id: SNAPSHOT_ID })
        }

        return message === 'remote:snapshot:settle' ? stored : Promise.resolve(null)
      }),
    }
  })

  it('holds the next command\'s automation only until the page is read', async () => {
    const snapshots = createRemoteSnapshots(Cypress)

    snapshots.take()
    await snapshots.beforeAutomation('get:aut:url')

    expect(sent).toEqual(['remote:snapshot', 'remote:snapshot:settle'])
  })

  it('holds navigation and test isolation\'s reset until the snapshot is stored', async () => {
    const snapshots = createRemoteSnapshots(Cypress)
    const released = vi.fn()

    snapshots.take()
    void Promise.all([snapshots.beforeAutomation('reload:aut:frame'), snapshots.beforeAutomation('navigate:aut:history'), snapshots.beforeBlankPage()]).then(released)

    await flush()
    expect(released).not.toHaveBeenCalled()

    store()
    await flush()
    expect(released).toHaveBeenCalled()
  })

  it('does not hold the snapshots\' own automation', () => {
    const snapshots = createRemoteSnapshots(Cypress)

    snapshots.take()

    expect(['remote:snapshot', 'remote:snapshot:settle', 'remote:snapshots:clear', 'remote:snapshots:delete'].map(snapshots.beforeAutomation)).toEqual([undefined, undefined, undefined, undefined])
  })

  it('deletes the stored snapshots the command log drops, skipping failed captures', async () => {
    const snapshots = createRemoteSnapshots(Cypress)
    const failed = createRemoteSnapshots({ ...Cypress, automation: vi.fn(() => Promise.reject(new Error('The page closed.'))) })

    snapshots.release([{ name: 'before', timestamp: 1, remote: snapshots.take() }, { name: 'after', timestamp: 2, remote: failed.take() }, { name: 'legacy', timestamp: 3, body: {} }])
    await flush()

    expect(Cypress.automation).toHaveBeenLastCalledWith('remote:snapshots:delete', { ids: [SNAPSHOT_ID] })
  })

  it('sends nothing when the command log drops no stored snapshots', () => {
    const snapshots = createRemoteSnapshots(Cypress)

    snapshots.release([{ name: 'legacy', timestamp: 1, body: {} }])

    expect(sent).toEqual([])
  })

  it('sends its own calls past a stub a test puts on Cypress.automation', () => {
    const snapshots = createRemoteSnapshots(Cypress)
    const stubbed = vi.fn()

    Cypress.automation = stubbed
    snapshots.take()

    expect(stubbed).not.toHaveBeenCalled()
    expect(sent).toEqual(['remote:snapshot'])
  })

  it('tells cy.visit when the snapshots taken so far are stored', async () => {
    const snapshots = createRemoteSnapshots(Cypress)
    const stored = vi.fn()

    snapshots.stored().then(stored)
    await flush()
    expect(stored).toHaveBeenCalledTimes(1)

    snapshots.take()
    snapshots.stored().then(stored)
    await flush()
    expect(stored).toHaveBeenCalledTimes(1)

    store()
    await flush()
    expect(stored).toHaveBeenCalledTimes(2)
  })

  it('holds nothing while no snapshot is being taken', () => {
    const snapshots = createRemoteSnapshots(Cypress)

    expect(snapshots.beforeAutomation('reload:aut:frame')).toBeUndefined()
    expect(snapshots.beforeBlankPage()).toBeUndefined()
  })

  it('marks a subject in an iframe or another tab as measured outside the AUT\'s document, and highlights it only in an iframe', () => {
    const snapshots = createRemoteSnapshots(Cypress)
    const subject = (steps: QueryStep[]) => createRemoteSubject(steps, '#save')
    const save: QueryStep = { type: 'get', selector: '#save' }

    const taken = [
      snapshots.take(subject([save])),
      snapshots.take(subject([{ type: 'get', selector: 'iframe' }, { type: 'frame', selector: 'iframe' }, save])),
      snapshots.take(subject([{ type: 'tab', url: 'https://example.com/receipt' }, save])),
    ]
    const highlights = Cypress.automation.mock.calls.filter(([message]) => message === 'remote:snapshot').map(([, request]) => request.highlight)

    expect(taken.map((handle) => handle.subjectOutsideAutDocument)).toEqual([false, true, true])
    expect(highlights.map((highlight) => highlight?.frames.length)).toEqual([0, 1, undefined])
  })

  it('highlights a subject .its() yields but not one .invoke() yields, which finding again would call again', () => {
    const snapshots = createRemoteSnapshots(Cypress)
    const table: QueryStep = { type: 'get', selector: '#orders' }

    snapshots.take(createRemoteSubject([table, { type: 'evaluate', kind: 'its', path: 'tBodies.0', args: [] }], '#orders'))
    snapshots.take(createRemoteSubject([table, { type: 'evaluate', kind: 'invoke', path: 'insertRow', args: [] }], '#orders'))

    const highlights = Cypress.automation.mock.calls.filter(([message]) => message === 'remote:snapshot').map(([, request]) => request.highlight)

    expect(highlights.map(Boolean)).toEqual([true, false])
  })
})
