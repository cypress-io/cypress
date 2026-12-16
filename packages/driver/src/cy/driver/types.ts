import type Bluebird from 'bluebird'
import type { RemoteDialog, RemoteNavigation, RemotePageHookError, RemoteUncaughtException, RemoteVisitResult } from '@packages/types'
import type { ClockRequests, RemoteClock } from '../remote/clock'
import type { ScreenshotPage } from '../commands/screenshot'
import type { RemoteSnapshot } from '../remote/snapshots'
import type { Log } from '../../cypress/log'
import type { QueryFactory } from '../remote/custom_queries'

type CommandModule = (Commands, Cypress, cy, state, config) => void

interface VisitCallbacks {
  token: string
  args: unknown
  onBeforeLoad?: string
  onLoad?: string
}

// how a page's load handlers ended: `navigatedAway` when the page left before they finished, so its load never ends
export type PageLoadStatus = 'loaded' | 'failed' | 'navigatedAway'

// How the runner reaches the AUT. Leaving out an optional member keeps cy's default behavior.
export interface Driver {
  // Registered ahead of the built-in commands. A built-in with the same name as one of these isn't registered.
  commands: CommandModule[]
  // whether the runner reads the AUT's window itself; when false, it reaches the AUT through automation whatever its origin
  readsAutDirectly: boolean
  // handles a dialog the server reports the AUT opened
  onRemoteDialog?: (dialog: RemoteDialog) => void
  // handles a navigation of the AUT the server reports
  onRemoteNavigation?: (navigation: RemoteNavigation) => unknown
  // handles an uncaught error or rejection the server reports from the AUT
  onRemoteUncaughtException?: (uncaught: RemoteUncaughtException) => void
  // errors the test's page handlers threw in the AUT before the page's scripts ran
  onRemotePageHookErrors?: (errors: RemotePageHookError[]) => void
  // runs the test's page handlers once a page has loaded and fails the test with what the first one threw
  runPageLoadHooks?: () => Bluebird<PageLoadStatus>
  // cy.reset() removes every cy listener, including the driver's own
  onListenersRemoved?: () => void
  // runs before each command, so the AUT is up to date with what the test did before it
  beforeCommand?: () => Bluebird<unknown>
  // waits for AUT errors thrown before it was called to reach the driver
  flushRemoteErrors?: () => Bluebird<unknown>
  // the AUT's hostname, which cookie commands default their domain to
  getAutHostname?: () => string | undefined
  // the AUT's origins for cy.session and test isolation, most likely first; without it, the runner's own origin
  getAutOrigins?: () => Bluebird<string[]>
  // reads the AUT's URL when the AUT is cross-origin to the runner
  getAutUrl?: () => PromiseLike<string>
  // control the AUT's timers in place of the app:timers actions
  resetTimers?: () => unknown
  pauseTimers?: (shouldPause: boolean) => unknown
  // wraps a query the test added with Commands.addQuery() or overwrote with Commands.overwriteQuery()
  wrapCustomQuery?: (name: string, fn: QueryFactory, overwritten: boolean) => QueryFactory
  // called before each cy.$$ query, which it can stop by throwing
  beforeJquery?: (selector: unknown, context: unknown) => void
  // takes a command log snapshot in place of copying the AUT's DOM; one a spec bridge sends is still reified as legacy does
  takeSnapshot?: (name: string | undefined, relatedLog: Log | undefined) => RemoteSnapshot
  // what an automation call must wait for before it's sent, if anything
  beforeAutomation?: (message: string) => PromiseLike<unknown> | undefined
  // what test isolation must wait for before it blanks the page, if anything
  beforeBlankPage?: () => PromiseLike<unknown> | undefined
  // receives the snapshots of command logs dropped once their test is past numTestsKeptInMemory
  releaseSnapshots?: (snapshots: unknown[]) => void
  // the clock's calls that haven't reached the AUT yet
  clockRequests?: ClockRequests
  // the clock cy.clock controls in place of one installed on the AUT's window
  createClock?: (now: number | undefined, methods: string[] | undefined) => RemoteClock
  // what cy.screenshot changes in the AUT's document around a capture
  createScreenshotPage?: (subject: unknown) => ScreenshotPage
  // how cy.visit reaches the AUT when it can't read the AUT's window
  visit?: {
    // turns the onBeforeLoad and onLoad options into what runs them in the AUT; `args` is only in
    // the experimental driver's VisitOptions type, which the driver's own source doesn't load
    serializeCallbacks: (userOptions: Partial<Cypress.VisitOptions> & { args?: unknown }) => VisitCallbacks
    // explains an error the callbacks threw only because they ran in the AUT
    fromCallbackError: (error: NonNullable<RemoteVisitResult['error']>) => Error
    // changes only the hash to `url` with `navigate`, resolving once the AUT's hashchange listeners have run
    changeHash: (url: string, navigate: () => unknown) => Bluebird<unknown>
    // the AUT's current URL, which cy.visit compares with the one it's visiting
    getAutHref: () => Bluebird<string | undefined>
  }
}
