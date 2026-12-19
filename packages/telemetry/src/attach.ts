import type { Span } from '@opentelemetry/api'
import type { startSpanOptions, findActiveSpanOptions, contextObject } from './telemetry/index'
import type {} from './browser-globals'

// Bundles that run alongside the app, like cypress_runner.js, use this entry
// instead of `./client` so they don't ship a second copy of the OpenTelemetry
// web SDK. Only type imports are allowed here: a value import from
// `@opentelemetry/*` or `./telemetry/index` would pull the SDK back in.
//
// Looking the singleton up on each call lets this module load before or after
// the app calls `init`. The `cy.origin` spec bridge has no app to initialize
// telemetry, so there every call is a no-op.
const singleton = () => window.cypressTelemetrySingleton

export const telemetry = {
  startSpan: (arg: startSpanOptions): Span | undefined => singleton()?.startSpan(arg),
  getSpan: (arg: string): Span | undefined => singleton()?.getSpan(arg),
  findActiveSpan: (arg: findActiveSpanOptions): Span | undefined => singleton()?.findActiveSpan(arg),
  endActiveSpanAndChildren: (arg?: Span): void => singleton()?.endActiveSpanAndChildren(arg),
  getActiveContextObject: (): contextObject => singleton()?.getActiveContextObject() ?? {},
}

export type { Span } from '@opentelemetry/api'
