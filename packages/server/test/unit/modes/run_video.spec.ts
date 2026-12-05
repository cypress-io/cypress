import os from 'os'
import path from 'path'
import fs from 'fs-extra'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserVideoController, WriteVideoFrame } from '@packages/types'
import * as videoCapture from '../../../lib/video_capture'
import { flushVideoFrames, startVideoRecording, VIDEO_FLUSH_TIMEOUT_MS } from '../../../lib/modes/run'

// Building the real schemas in this worker loads a second `graphql` realm, which `graphql` rejects.
vi.mock('@packages/data-context/graphql/schema', () => ({ graphqlSchema: {} }))

vi.mock('../../../lib/util/electron-app', () => ({ isRunningAsElectronProcess: () => false }))

vi.mock('../../../lib/video_capture', async (importOriginal) => {
  return {
    ...await importOriginal<typeof import('../../../lib/video_capture')>(),
    start: vi.fn(),
  }
})

const makeFfmpegController = () => {
  return {
    writeVideoFrame: vi.fn(),
    endVideoCapture: vi.fn(async () => {}),
    startedVideoCapture: new Date(),
    restart: vi.fn(),
  }
}

describe('modes/run video', () => {
  describe('flushVideoFrames', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    const controllerWith = (flushFrames?: () => Promise<void>) => ({ flushFrames } as unknown as BrowserVideoController)

    it('stops waiting for a flush that never finishes once the timeout passes', async () => {
      let finished = false
      const flush = flushVideoFrames(controllerWith(() => new Promise(() => {}))).then(() => {
        finished = true
      })

      await vi.advanceTimersByTimeAsync(VIDEO_FLUSH_TIMEOUT_MS - 1)
      expect(finished).toBe(false)

      await vi.advanceTimersByTimeAsync(1)
      await flush
      expect(finished).toBe(true)
    })

    it('does not let a failed flush fail the run', async () => {
      await expect(flushVideoFrames(controllerWith(() => Promise.reject(new Error('Page.captureScreenshot timed out'))))).resolves.toBeUndefined()
    })

    it('does nothing for a controller that cannot flush', async () => {
      await expect(flushVideoFrames(controllerWith())).resolves.toBeUndefined()
    })
  })

  describe('startVideoRecording', () => {
    let videosFolder: string

    beforeEach(async () => {
      videosFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'cy-videos-'))
    })

    afterEach(async () => {
      vi.restoreAllMocks()
      await fs.remove(videosFolder)
    })

    const project: any = { on: vi.fn(), removeAllListeners: vi.fn() }
    const recordingFor = (relativeToCommonRoot: string, previous?) => {
      return startVideoRecording({ project, spec: { relativeToCommonRoot } as any, videosFolder, overwrite: true, previous })
    }

    it('writes a flush that finishes after single-tab mode moves to the next spec into the spec that started it', async () => {
      const loginSpecFfmpeg = makeFfmpegController()
      const checkoutSpecFfmpeg = makeFfmpegController()

      vi.mocked(videoCapture.start).mockResolvedValueOnce(loginSpecFfmpeg as any).mockResolvedValueOnce(checkoutSpecFfmpeg as any)

      let writeFromFlush: WriteVideoFrame | undefined
      const recording = await recordingFor('cypress/e2e/login.cy.ts')

      await recording.api.useFfmpegVideoController({
        flushFrames: (write) => {
          writeFromFlush = write

          return new Promise(() => {})
        },
      })

      void recording.controller!.flushFrames!()

      await recordingFor('cypress/e2e/checkout.cy.ts', recording)
      expect(videoCapture.start).toHaveBeenCalledTimes(2)

      const lateFrame = Buffer.from('frame from the login spec')

      writeFromFlush!(lateFrame)

      expect(loginSpecFfmpeg.writeVideoFrame).toHaveBeenCalledWith(lateFrame)
      expect(checkoutSpecFfmpeg.writeVideoFrame).not.toHaveBeenCalled()
    })
  })
})
