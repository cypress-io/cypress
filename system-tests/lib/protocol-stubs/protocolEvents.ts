import type { ResponseEndedWithEmptyBodyOptions, ResponseStreamTimedOutOptions } from '@packages/types'

// `AppCaptureProtocolInterface` types most hook payloads as `any`, so the events the stubs record
// from them stay `any` too.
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
