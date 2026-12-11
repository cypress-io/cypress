import type { QueryStep } from '../../remote/protocol'

// These types live apart from locators.ts because dom/ imports element_snapshot.ts, which
// needs them. locators.ts imports error_utils, and pulling that in from dom/ drags most of
// the driver into the type check of packages that only import dom/, such as the reporter.

export type LocatorKind = 'element' | 'document' | 'window'

interface LocatorBase<K extends LocatorKind> {
  readonly __cypressLocator: K
  readonly version: 1
  // the query steps the agent runs in the AUT to find what the locator points at
  readonly steps: readonly QueryStep[]
  // how the command log and error messages describe it
  readonly selector: string
}

// Whatever elements the steps match when a command runs them, which may be none or several
export type ElementLocator = LocatorBase<'element'>

// The document the steps end in: the AUT's, or that of the frame or tab they enter
export type DocumentLocator = LocatorBase<'document'>

// The window of the frame or tab the steps enter, or the AUT's when there are none, and a
// property path into it. Its values can't be read from the spec, so it only targets cy.stub and cy.spy.
export interface WindowLocator extends LocatorBase<'window'> {
  readonly path: readonly string[]
}

export type Locator = ElementLocator | DocumentLocator | WindowLocator

// a locator whose steps the agent resolves to elements
export type RemoteSubject = ElementLocator | DocumentLocator
