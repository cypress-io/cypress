import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createRemoteSnapshots } from '../../../../src/cy/remote/snapshots'

const SNAPSHOT_ID = '3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85'

// lets the promise chains in the wrapped automation run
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
      action: vi.fn((eventName: string) => {
        sent.push(eventName)

        return Promise.resolve()
      }),
    }
  })

  it('holds the next command\'s automation only until the page is read', async () => {
    const snapshots = createRemoteSnapshots(Cypress)

    snapshots.take()
    await Cypress.automation('get:aut:url', {})

    expect(sent).toEqual(['remote:snapshot', 'remote:snapshot:settle', 'get:aut:url'])
  })

  it('holds navigation and test isolation\'s reset until the snapshot is stored', async () => {
    const snapshots = createRemoteSnapshots(Cypress)

    snapshots.take()
    const reloaded = Cypress.automation('reload:aut:frame', {})
    const historyNavigated = Cypress.automation('navigate:aut:history', { historyNumber: -1 })
    const blanked = Cypress.action('cy:visit:blank', { testIsolation: true })

    await flush()
    expect(sent).toEqual(['remote:snapshot', 'remote:snapshot:settle'])

    store()
    await Promise.all([reloaded, historyNavigated, blanked])

    expect(sent).toEqual(['remote:snapshot', 'remote:snapshot:settle', 'reload:aut:frame', 'navigate:aut:history', 'cy:visit:blank'])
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

  it('passes other actions straight through', () => {
    const snapshots = createRemoteSnapshots(Cypress)

    snapshots.take()
    Cypress.action('cy:url:changed', '')

    expect(sent).toEqual(['remote:snapshot', 'cy:url:changed'])
  })
})
