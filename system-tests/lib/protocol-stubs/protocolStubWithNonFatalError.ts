import type { AppCaptureProtocolInterface, CDPClient, ResponseEndedWithEmptyBodyOptions, ResponseStreamOptions, ResponseStreamTimedOutOptions } from '@packages/types'
import type { Readable } from 'stream'
import { UPLOAD_STALL_SAMPLING_INTERVAL } from './uploadStallSamplingInterval'

export class AppCaptureProtocol implements AppCaptureProtocolInterface {
  getDbMetadata (): { offset: number, size: number } {
    return {
      offset: 0,
      size: 0,
    }
  }

  beforeSpec ({ archivePath, db }): void {}
  responseStreamReceived (options: ResponseStreamOptions): Readable {
    return options.responseStream
  }

  addRunnables (runnables: any): void {}
  commandLogAdded = (log) => {
    throw new Error('Error reacting to commandLogAdded')
  }

  commandLogChanged (log: any): void {}
  viewportChanged (input: any): void {}
  urlChanged (input: any): void {}
  beforeTest (test: Record<string, any>): Promise<void> {
    return Promise.resolve()
  }

  preAfterTest (test: Record<string, any>, options: Record<string, any>): Promise<void> {
    return Promise.resolve()
  }

  afterTest (test: Record<string, any>): Promise<void> {
    return Promise.resolve()
  }

  uploadStallSamplingInterval () {
    return UPLOAD_STALL_SAMPLING_INTERVAL
  }

  cleanup () {}

  cdpReconnect (): Promise<void> {
    return Promise.resolve()
  }

  afterSpec (): Promise<undefined> {
    return Promise.resolve(undefined)
  }

  connectToBrowser (cdpClient: CDPClient): Promise<void> {
    return Promise.resolve()
  }

  pageLoading (input: any): void {}
  resetTest (testId: string): void {}
  declare responseEndedWithEmptyBody: (options: ResponseEndedWithEmptyBodyOptions) => void
  declare responseStreamTimedOut: (options: ResponseStreamTimedOutOptions) => void
}
