import type Bluebird from 'bluebird'
import type { RemoteDialog, RemoteNavigation, RemoteUncaughtException } from '@packages/types'
import type { RemoteClock } from '../remote/clock'
import type { ScreenshotPage } from '../commands/screenshot'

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
  // The AUT's origins for cy.session and test isolation, most likely first. Without it, the runner's own origin.
  getAutOrigins?: () => Bluebird<string[]>
  createClock?: (now: number | undefined, methods: string[] | undefined) => RemoteClock
  createScreenshotPage?: (subject: unknown) => ScreenshotPage
  visit?: {
    // `args` is only in the experimental driver's VisitOptions type, which the driver's own source doesn't load
    serializeCallbacks: (userOptions: Partial<Cypress.VisitOptions> & { args?: unknown }) => VisitCallbacks
    // changes only the hash to `url` with `navigate`, resolving once the AUT's hashchange listeners have run
    changeHash: (url: string, navigate: () => unknown) => Bluebird<unknown>
    getAutHref: () => Bluebird<string | undefined>
  }
}
