import type Bluebird from 'bluebird'
import type { RemoteDialog, RemoteNavigation, RemoteUncaughtException } from '@packages/types'
import type { RemoteClock } from '../remote/clock'
import type { ScreenshotPage } from '../commands/screenshot'
import type { RemoteSnapshot } from '../remote/snapshots'
import type { Log } from '../../cypress/log'

type CommandModule = (Commands, Cypress, cy, state, config) => void

interface VisitCallbacks {
  token: string
  args: unknown
  onBeforeLoad?: string
  onLoad?: string
}

// How the runner reaches the AUT. Only the members the experimental driver changes are optional.
export interface Driver {
  // Registered ahead of the built-in commands. A built-in with the same name as one of these isn't registered.
  commands: CommandModule[]
  // false when the driver reaches the AUT through automation, whatever its origin
  readsAutDirectly: boolean
  onRemoteDialog?: (dialog: RemoteDialog) => void
  onRemoteNavigation?: (navigation: RemoteNavigation) => unknown
  onRemoteUncaughtException?: (uncaught: RemoteUncaughtException) => void
  // AUT errors reach the driver asynchronously, so this waits for any thrown before it was called
  flushRemoteErrors?: () => Bluebird<unknown>
  getAutHostname?: () => string | undefined
  // the AUT's URL when it's cross-origin, since nothing in it answers the legacy driver's postMessage
  getAutUrl?: () => PromiseLike<string>
  resetTimers?: () => unknown
  pauseTimers?: (shouldPause: boolean) => unknown
  // throws when cy.$$ can't reach the AUT
  beforeJquery?: (selector: unknown, context: unknown) => void
  // a command log snapshot, in place of a copy of the AUT's DOM
  takeSnapshot?: (name: string | undefined, relatedLog: Log | undefined) => RemoteSnapshot
  // what an automation call must wait for before it's sent, if anything
  beforeAutomation?: (message: string) => PromiseLike<unknown> | undefined
  // what test isolation must wait for before it blanks the page, if anything
  beforeBlankPage?: () => PromiseLike<unknown> | undefined
  // the snapshots of command logs dropped once their test is past numTestsKeptInMemory
  releaseSnapshots?: (snapshots: unknown[]) => void
  createClock?: (now: number | undefined, methods: string[] | undefined) => RemoteClock
  createScreenshotPage?: (subject: unknown) => ScreenshotPage
  visit?: {
    serializeCallbacks: (userOptions: Partial<Cypress.VisitOptions>) => VisitCallbacks
    waitForHashChange: (url: string) => Bluebird<unknown>
    getAutHref: () => Bluebird<string | undefined>
  }
}
