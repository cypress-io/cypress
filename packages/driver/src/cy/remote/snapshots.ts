import Promise from 'bluebird'
import type { RemoteSnapshotRequest, RemoteSnapshotResult } from '@packages/types'
import type { ICypress } from '../../cypress'
import type { RemoteLocator } from './remote_element'
import { getContext, splitAtFrames } from '.'

// a capture still running after this lets the next command go ahead, at the cost of a snapshot
// that may show that command's changes
const CAPTURE_WAIT_MS = 5000

// What a command log snapshot holds in the experimental driver. The DOM stays on the server, and
// the runner fetches it by id when the snapshot is shown.
class RemoteSnapshotHandle {
  constructor (readonly id: PromiseLike<string>) {}
}

const isSnapshotResult = (value: unknown): value is RemoteSnapshotResult => typeof value === 'object' && value !== null && typeof Reflect.get(value, 'id') === 'string'

export interface RemoteSnapshot {
  name?: string
  timestamp: number
  remote: RemoteSnapshotHandle
}

export const createRemoteSnapshots = (Cypress: ICypress) => {
  const { automation, action } = Cypress
  let capturing: Promise<unknown> | undefined

  // a snapshot must see the page before the commands that follow it change it
  Cypress.automation = (message, ...args) => {
    return capturing ? capturing.then(() => automation.call(Cypress, message, ...args)) : automation.call(Cypress, message, ...args)
  }

  // the failing command's snapshots are still capturing when test isolation blanks the page
  Cypress.action = (eventName, ...args) => {
    return eventName === 'cy:visit:blank' && capturing ? capturing.then(() => action.call(Cypress, eventName, ...args)) : action.call(Cypress, eventName, ...args)
  }

  const highlightOf = (subject?: RemoteLocator): RemoteSnapshotRequest['highlight'] => {
    if (!subject) {
      return undefined
    }

    const { tab, frames, steps } = splitAtFrames(subject.steps)

    // a snapshot is of the AUT, so a subject in another tab has nothing in it to highlight
    return tab ? undefined : { frames, steps }
  }

  const take = (subject?: RemoteLocator) => {
    const request: RemoteSnapshotRequest = { context: getContext(Cypress), highlight: highlightOf(subject) }
    const id = Promise.resolve(automation.call(Cypress, 'remote:snapshot', request))
    .then((result: unknown) => {
      if (!isSnapshotResult(result)) {
        throw new Error('The server gave no snapshot id.')
      }

      return result.id
    })

    // a failed capture shows as a snapshot the runner can't load
    id.catch(() => {})
    const settled = Promise.all([capturing, id.timeout(CAPTURE_WAIT_MS).catch(() => {})]).finally(() => {
      if (capturing === settled) {
        capturing = undefined
      }
    })

    capturing = settled

    return new RemoteSnapshotHandle(id)
  }

  const clear = () => {
    capturing = undefined

    return Promise.resolve(automation.call(Cypress, 'remote:snapshots:clear', {})).catch(() => {})
  }

  return { take, clear }
}
