import type { ResponseEndedWithEmptyBodyOptions, ResponseStreamTimedOutOptions } from '@packages/types'

// What the stubs record from each protocol hook and write out for the specs to compare. The server
// passes most payloads through untyped, so they stay `any` here.
export type ProtocolEvents = {
  beforeSpec: any[]
  afterSpec: boolean[]
  beforeTest: any[]
  preAfterTest: { test: any, options: any }[]
  afterTest: any[]
  addRunnables: any[]
  connectToBrowser: boolean[]
  commandLogAdded: any[]
  commandLogChanged: any[]
  viewportChanged: any[]
  urlChanged: any[]
  pageLoading: any[]
  resetTest: string[]
  responseEndedWithEmptyBody: ResponseEndedWithEmptyBodyOptions[]
  responseStreamTimedOut: ResponseStreamTimedOutOptions[]
}
