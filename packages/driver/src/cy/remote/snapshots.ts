import Promise from 'bluebird'
import type { RemoteSnapshotRequest, RemoteSnapshotResult } from '@packages/types'
import type { ICypress } from '../../cypress'
import type { RemoteSubject } from './locators'
import { getContext, splitAtFrames } from '.'

// a capture still running after this lets the next command go ahead, at the cost of a snapshot
// that may show that command's changes
const CAPTURE_WAIT_MS = 5000

// these leave the page, which loses a snapshot's canvases if they haven't been collected yet
const NAVIGATING_AUTOMATION = ['reload:aut:frame', 'navigate:aut:history']

// the snapshots' own calls, which the waits are made of
const SNAPSHOT_AUTOMATION = ['remote:snapshot', 'remote:snapshot:settle', 'remote:snapshots:clear', 'remote:snapshots:delete']

// What a command log snapshot holds in the experimental driver. The DOM stays on the server, and
// the runner fetches it by id when the snapshot is shown.
class RemoteSnapshotHandle {
  // a subject in an iframe or another tab has its click coordinates measured there, not in the AUT's document
  constructor (readonly id: PromiseLike<string>, readonly subjectOutsideAutDocument: boolean) {}
}

const isRemoteSnapshot = (value: unknown): value is RemoteSnapshot => typeof value === 'object' && value !== null && Reflect.get(value, 'remote') instanceof RemoteSnapshotHandle

const isSnapshotResult = (value: unknown): value is RemoteSnapshotResult => typeof value === 'object' && value !== null && typeof Reflect.get(value, 'id') === 'string'

export interface RemoteSnapshot {
  name?: string
  timestamp: number
  remote: RemoteSnapshotHandle
}

export const createRemoteSnapshots = (Cypress: ICypress) => {
  // a test's cy.stub(Cypress, 'automation') logs each call with a snapshot, so a snapshot's own calls must skip it
  const { automation } = Cypress
  // until the server has read the page
  let capturing: Promise<unknown> | undefined
  // until it has also stored the snapshot
  let storing: Promise<unknown> | undefined

  // each snapshot's wait joins the ones before it, and ends when the last one does
  const join = (current: Promise<unknown> | undefined, next: Promise<unknown>, clear: (settled: Promise<unknown>) => void) => {
    const settled: Promise<unknown> = Promise.all([current, next.timeout(CAPTURE_WAIT_MS).catch(() => {})]).finally(() => clear(settled))

    return settled
  }

  const take = (subject?: RemoteSubject) => {
    const { tab, frames, steps } = splitAtFrames(subject?.steps ?? [])
    // A snapshot is of the AUT, so a subject in another tab has nothing in it to highlight. The
    // subject is found again to highlight it, which would repeat an .invoke() call's side effects.
    const invokes = subject?.steps.some((step) => step.type === 'evaluate' && step.kind === 'invoke')
    const highlight: RemoteSnapshotRequest['highlight'] = subject && !tab && !invokes ? { frames, steps } : undefined
    const request: RemoteSnapshotRequest = { context: getContext(Cypress), highlight }
    const id = Promise.resolve(automation.call(Cypress, 'remote:snapshot', request))
    .then((result: unknown) => {
      if (!isSnapshotResult(result)) {
        throw new Error('The server gave no snapshot id.')
      }

      return result.id
    })

    // a failed capture shows as a snapshot the runner can't load
    id.catch(() => {})
    const stored = id.then((snapshotId) => automation.call(Cypress, 'remote:snapshot:settle', { id: snapshotId }))

    capturing = join(capturing, id, (settled) => {
      if (capturing === settled) {
        capturing = undefined
      }
    })

    storing = join(storing, stored, (settled) => {
      if (storing === settled) {
        storing = undefined
      }
    })

    return new RemoteSnapshotHandle(id, Boolean(tab) || frames.length > 0)
  }

  const clear = () => {
    capturing = undefined
    storing = undefined

    return Promise.resolve(automation.call(Cypress, 'remote:snapshots:clear', {})).catch(() => {})
  }

  // until the snapshots taken so far are stored, for something about to leave the page
  const stored = () => Promise.resolve(storing)

  // a snapshot must see the page before the commands that follow it change it
  const beforeAutomation = (message: string) => {
    if (SNAPSHOT_AUTOMATION.includes(message)) {
      return undefined
    }

    return NAVIGATING_AUTOMATION.includes(message) ? storing : capturing
  }

  // the failing command's snapshots are still capturing when test isolation blanks the page
  const beforeBlankPage = () => storing

  // the server holds a snapshot until the command log drops it
  const release = (snapshots: unknown[]) => {
    const ids = snapshots.filter(isRemoteSnapshot).map(({ remote }) => Promise.resolve(remote.id).catch(() => undefined))

    if (!ids.length) {
      return
    }

    // a failed capture has no id, and nothing on the server to delete
    void Promise.all(ids).then((resolved) => {
      return automation.call(Cypress, 'remote:snapshots:delete', { ids: resolved.filter((id): id is string => typeof id === 'string') })
    }).catch(() => {})
  }

  return { take, stored, clear, beforeAutomation, beforeBlankPage, release }
}
