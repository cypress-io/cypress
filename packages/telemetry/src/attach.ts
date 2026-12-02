import type { Span } from '@opentelemetry/api'
import type { startSpanOptions, findActiveSpanOptions, contextObject } from './telemetry/index'
import type {} from './browser-globals'

// Bundles that run alongside the app, like cypress_runner.js, use this entry
// instead of `./client` so they don't ship a second copy of the OpenTelemetry
// web SDK. Only type imports are allowed here: a value import from
// `@opentelemetry/*` or `./telemetry/index` would pull the SDK back in.
//
// The singleton is read on every call rather than once on load, so it doesn't
// matter whether this module loads before or after the app calls `init`. Where
// no page has initialized telemetry, such as the `cy.origin` spec bridge, every
// call is a no-op.
const singleton = () => window.cypressTelemetrySingleton

export const telemetry = {
  startSpan: (arg: startSpanOptions): Span | undefined | void => singleton()?.startSpan(arg),
  getSpan: (arg: string): Span | undefined => singleton()?.getSpan(arg),
  findActiveSpan: (arg: findActiveSpanOptions): Span | undefined => singleton()?.findActiveSpan(arg),
  endActiveSpanAndChildren: (arg?: Span): void => singleton()?.endActiveSpanAndChildren(arg),
  getActiveContextObject: (): contextObject => singleton()?.getActiveContextObject() ?? {},
}

export type { Span } from '@opentelemetry/api'
