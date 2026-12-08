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
    writeVideoFrame: vi.fn(() => true),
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

    const controllerWith = (flushFrames?: () => Promise<void>): BrowserVideoController => {
      return {
        endVideoCapture: async () => {},
        startedVideoCapture: new Date(),
        restart: async () => {},
        writeVideoFrame: () => true,
        flushFrames,
      }
    }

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
      // stands in for whatever error a browser's flush rejects with
      const flushError = new Error('flush failed')

      await expect(flushVideoFrames(controllerWith(() => Promise.reject(flushError)))).resolves.toBeUndefined()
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

    // Safe because startVideoRecording only reads spec.relativeToCommonRoot, and only calls on and
    // removeAllListeners on the project and sets its videoRecording
    const project = { on: vi.fn(), removeAllListeners: vi.fn() } as unknown as Parameters<typeof startVideoRecording>[0]['project']
    const recordingFor = (relativeToCommonRoot: string, previous?) => {
      const spec = { relativeToCommonRoot } as Parameters<typeof startVideoRecording>[0]['spec']

      return startVideoRecording({ project, spec, videosFolder, overwrite: true, previous })
    }

    it('writes a flush that finishes after single-tab mode moves to the next spec into the spec that started it', async () => {
      const loginSpecFfmpeg = makeFfmpegController()
      const checkoutSpecFfmpeg = makeFfmpegController()

      // Safe because run.ts only uses the controller fields these stubs have, not the ffmpeg command or stream
      type FfmpegController = Awaited<ReturnType<typeof videoCapture.start>>

      vi.mocked(videoCapture.start)
      .mockResolvedValueOnce(loginSpecFfmpeg as unknown as FfmpegController)
      .mockResolvedValueOnce(checkoutSpecFfmpeg as unknown as FfmpegController)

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

      expect(loginSpecFfmpeg.writeVideoFrame).toHaveBeenCalledWith(lateFrame, { queueIfBusy: true })
      expect(checkoutSpecFfmpeg.writeVideoFrame).not.toHaveBeenCalled()
    })
  })
})
