import type Bluebird from 'bluebird'
import type { RemoteDialog, RemoteNavigation, RemotePageHookError, RemoteUncaughtException, RemoteVisitResult } from '@packages/types'
import type { ClockRequests, RemoteClock } from '../remote/clock'
import type { ScreenshotPage } from '../commands/screenshot'

type CommandModule = (Commands, Cypress, cy, state, config) => void

interface VisitCallbacks {
  token: string
  args: unknown
  onBeforeLoad?: string
  onLoad?: string
}

// How the runner reaches the AUT. Only the members the experimental driver changes are optional.
// how a page's load handlers ended: `navigatedAway` when the page left before they finished, so its load never ends
export type PageLoadStatus = 'loaded' | 'failed' | 'navigatedAway'

export interface Driver {
  // Registered ahead of the built-in commands. A built-in with the same name as one of these isn't registered.
  commands: CommandModule[]
  // false when the driver reaches the AUT through automation, whatever its origin
  readsAutDirectly: boolean
  onRemoteDialog?: (dialog: RemoteDialog) => void
  onRemoteNavigation?: (navigation: RemoteNavigation) => unknown
  onRemoteUncaughtException?: (uncaught: RemoteUncaughtException) => void
  // errors the test's page handlers threw in the AUT before the page's scripts ran
  onRemotePageHookErrors?: (errors: RemotePageHookError[]) => void
  // runs the test's page handlers once a page has loaded and fails the test with what the first one threw
  runPageLoadHooks?: () => Bluebird<PageLoadStatus>
  // cy.reset() removes every cy listener, including the driver's own
  onListenersRemoved?: () => void
  // runs before each command, so the AUT is up to date with what the test did before it
  beforeCommand?: () => Bluebird<unknown>
  // AUT errors reach the driver asynchronously, so this waits for any thrown before it was called
  flushRemoteErrors?: () => Bluebird<unknown>
  getAutHostname?: () => string | undefined
  // the clock's calls that haven't reached the AUT yet
  clockRequests?: ClockRequests
  createClock?: (now: number | undefined, methods: string[] | undefined) => RemoteClock
  createScreenshotPage?: (subject: unknown) => ScreenshotPage
  visit?: {
    // `args` is only in the experimental driver's VisitOptions type, which the driver's own source doesn't load
    serializeCallbacks: (userOptions: Partial<Cypress.VisitOptions> & { args?: unknown }) => VisitCallbacks
    // explains an error the callbacks threw only because they ran in the AUT
    fromCallbackError: (error: NonNullable<RemoteVisitResult['error']>) => Error
    // changes only the hash to `url` with `navigate`, resolving once the AUT's hashchange listeners have run
    changeHash: (url: string, navigate: () => unknown) => Bluebird<unknown>
    getAutHref: () => Bluebird<string | undefined>
  }
}
