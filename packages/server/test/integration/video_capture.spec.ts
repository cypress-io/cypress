import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as videoCapture from '../../lib/video_capture'
import { findFfmpeg } from '../../lib/util/ffmpeg'
import path from 'path'
import fse from 'fs-extra'
import os from 'os'
import { execFile } from 'child_process'
import { path as ffmpegPath } from '@ffmpeg-installer/ffmpeg'

const image1Path = path.join(__dirname, '..', '..', '..', 'icons', 'assets', 'cypress.iconset', 'icon_16x16.png')
const image2Path = path.join(__dirname, '..', '..', '..', 'icons', 'assets', 'cypress.iconset', 'icon_32x32.png')
const image3Path = path.join(__dirname, '..', '..', '..', 'icons', 'assets', 'cypress.iconset', 'icon_128x128.png')

const tmpDirs: string[] = []

// Captured from Chromium with Page.startScreencast and Page.captureScreenshot. The 80x60 frame and
// screenshot were taken at a device scale factor of 1 and the 160x120 screenshot at 2.
const videoFixture = (name: string) => fse.readFileSync(path.join(__dirname, '..', 'support', 'fixtures', 'video', name))
const screencastFrame = videoFixture('screencast-frame-80x60.jpg')
const screenshot = videoFixture('screenshot-80x60.jpg')
const largerScreenshot = videoFixture('screenshot-160x120.jpg')

function makeTmpVideoPath () {
  const dir = fse.mkdtempSync(path.join(os.tmpdir(), 'cy-video-'))

  tmpDirs.push(dir)

  return path.join(dir, 'video.mp4')
}

// ffmpeg with no output file exits non-zero, but still prints the input's metadata to stderr
function getDurationSeconds (videoName: string): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile(ffmpegPath, ['-hide_banner', '-i', videoName], (_err, _stdout, stderr) => {
      const match = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(stderr)

      if (!match) return reject(new Error(`no duration in ffmpeg output: ${stderr}`))

      const [, hours, minutes, seconds] = match

      resolve(Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds))
    })
  })
}

async function startSpiedVideoCapture (videoName, options = {}) {
  const props = await videoCapture.start({ videoName, ...options })

  const END_OF_FILE_ERROR = `ffmpeg exited with code 1: Output #0, mp4, to '${videoName}':
Output file #0 does not contain any stream\n`

  const write = vi.spyOn(props._pt, 'write')

  function writeVideoFrameAsBuffer (data) {
    const buf = Buffer.from(data)

    props.writeVideoFrame(buf)

    return buf
  }

  return {
    ...props,
    write,
    writeVideoFrameAsBuffer,
    END_OF_FILE_ERROR,
  }
}

describe('Video Capture', () => {
  beforeAll(async () => {
    const ffmpeg = await findFfmpeg()

    if (!ffmpeg.found) {
      throw new Error(`These specs need an ffmpeg with libx264 on the PATH or at FFMPEG_PATH (${ffmpeg.reason})`)
    }

    videoCapture.setFfmpegPath(ffmpeg.path)
  })

  afterEach(async () => {
    vi.restoreAllMocks()

    await Promise.all(tmpDirs.splice(0).map((dir) => fse.remove(dir)))
  })

  describe('#start.writeVideoFrame', () => {
    let tmpFilename

    beforeEach(() => {
      tmpFilename = makeTmpVideoPath()
    })

    it('writes video frames to passthru stream', async () => {
      const { write, writeVideoFrameAsBuffer, endVideoCapture, END_OF_FILE_ERROR } = await startSpiedVideoCapture(tmpFilename)

      const [buf] = [
        writeVideoFrameAsBuffer('foo'),
        writeVideoFrameAsBuffer('foobar'),
      ]

      expect(write).toHaveBeenCalledWith(buf)

      await expect(endVideoCapture()).rejects.toThrow(END_OF_FILE_ERROR)
    })

    it('does not write anything on empty chunk', async () => {
      const { write, writeVideoFrameAsBuffer, endVideoCapture, END_OF_FILE_ERROR } = await startSpiedVideoCapture(tmpFilename)

      const [, buf2] = [
        writeVideoFrameAsBuffer('foo'),
        writeVideoFrameAsBuffer('foobar'),
        writeVideoFrameAsBuffer(''),
      ]

      expect(write).toHaveBeenLastCalledWith(buf2)

      await expect(endVideoCapture()).rejects.toThrow(END_OF_FILE_ERROR)
    })

    // https://github.com/cypress-io/cypress/issues/16648
    describe('deduping frames', () => {
      it('does not dedupe when not webminput', async () => {
        const { writeVideoFrameAsBuffer, write } = await startSpiedVideoCapture(tmpFilename)

        writeVideoFrameAsBuffer('foo')
        writeVideoFrameAsBuffer('foo')
        writeVideoFrameAsBuffer('foo')
        writeVideoFrameAsBuffer('foo')
        expect(write).toHaveBeenCalledTimes(4)
      })
    })

    it('reports whether each frame was written', async () => {
      const { writeVideoFrame, endVideoCapture } = await startSpiedVideoCapture(tmpFilename, { webmInput: true })

      expect(writeVideoFrame(fse.readFileSync(image1Path))).toBe(true)
      expect(writeVideoFrame(fse.readFileSync(image1Path)), 'a chunk with an earlier chunk\'s length').toBe(false)
      expect(writeVideoFrame(Buffer.from('')), 'an empty chunk').toBe(false)

      // ffmpeg can't decode these PNGs as webm, so ending capture fails; only the write results matter here
      await endVideoCapture(false).catch(() => {})

      expect(writeVideoFrame(fse.readFileSync(image2Path)), 'a frame after capture ended').toBe(false)
    })

    it('drops frames while the encoder is busy, except a final frame', async () => {
      const { writeVideoFrame, write, endVideoCapture } = await startSpiedVideoCapture(tmpFilename)

      write.mockReturnValueOnce(false)
      expect(writeVideoFrame(screencastFrame), 'the frame that fills the stream').toBe(true)
      expect(writeVideoFrame(screencastFrame), 'a frame while the encoder is busy').toBe(false)

      expect(writeVideoFrame(screenshot, { final: true }), 'a final frame while the encoder is busy').toBe(true)
      expect(write).toHaveBeenCalledTimes(2)
      expect(write).toHaveBeenLastCalledWith(screenshot)

      await endVideoCapture(false)
    })

    it('drops a final frame whose size differs from the video\'s first frame', async () => {
      const { writeVideoFrame, endVideoCapture } = await startSpiedVideoCapture(tmpFilename)

      expect(writeVideoFrame(screencastFrame)).toBe(true)
      expect(writeVideoFrame(largerScreenshot, { final: true }), 'a final frame of another size').toBe(false)
      expect(writeVideoFrame(screenshot, { final: true }), 'a final frame of the same size').toBe(true)

      // ffmpeg can't detect the format of two of these small JPEGs piped back to back, so ending capture
      // fails; only the write results matter here
      await endVideoCapture(false).catch(() => {})
    })

    it('writes a final frame of any size as a new video\'s first frame', async () => {
      const previousVideo = await startSpiedVideoCapture(tmpFilename)

      previousVideo.writeVideoFrame(screencastFrame)
      await previousVideo.endVideoCapture(false)

      const { writeVideoFrame, endVideoCapture } = await startSpiedVideoCapture(makeTmpVideoPath())

      expect(writeVideoFrame(largerScreenshot, { final: true })).toBe(true)

      await endVideoCapture(false)
    })

    it('does dedupe when webminput', async () => {
      const { writeVideoFrameAsBuffer, write } = await startSpiedVideoCapture(tmpFilename, { webmInput: true })

      writeVideoFrameAsBuffer('foo')
      writeVideoFrameAsBuffer('foo')
      writeVideoFrameAsBuffer('foo')
      writeVideoFrameAsBuffer('foo')
      expect(write).toHaveBeenCalledOnce()
    })
  })

  describe('#start.startedVideoCapture', () => {
    let tmpFilename

    beforeEach(() => {
      tmpFilename = makeTmpVideoPath()
    })

    it('is the time the first frame was written, not when ffmpeg started', async () => {
      const controller = await videoCapture.start({ videoName: tmpFilename })

      await new Promise((resolve) => setTimeout(resolve, 100))

      const beforeFirstFrame = Date.now()

      controller.writeVideoFrame(fse.readFileSync(image1Path))

      expect(controller.startedVideoCapture.getTime()).toBeGreaterThanOrEqual(beforeFirstFrame)

      await controller.endVideoCapture(false)
    })

    it('is not changed by subsequent frames', async () => {
      const controller = await videoCapture.start({ videoName: tmpFilename })

      controller.writeVideoFrame(fse.readFileSync(image1Path))

      const firstFrameAt = controller.startedVideoCapture

      await new Promise((resolve) => setTimeout(resolve, 50))

      controller.writeVideoFrame(fse.readFileSync(image2Path))
      controller.writeVideoFrame(fse.readFileSync(image3Path))

      expect(controller.startedVideoCapture).toBe(firstFrameAt)

      await controller.endVideoCapture(false)
    })
  })

  describe('#start.endVideoCapture', () => {
    let tmpFilename

    beforeEach(() => {
      tmpFilename = makeTmpVideoPath()
    })

    it('ends immediately if more than two frames written', async () => {
      const { writeVideoFrame, endVideoCapture } = await startSpiedVideoCapture(tmpFilename)

      writeVideoFrame(fse.readFileSync(image1Path))
      writeVideoFrame(fse.readFileSync(image2Path))
      writeVideoFrame(fse.readFileSync(image3Path))

      const waitForMoreFrames = false

      await endVideoCapture(waitForMoreFrames)
    })

    // https://github.com/cypress-io/cypress/issues/6408
    it('waits for at least 2 stream writes before ending if spec not skipped by the cloud', async () => {
      const { writeVideoFrame, endVideoCapture } = await startSpiedVideoCapture(tmpFilename)

      writeVideoFrame(fse.readFileSync(image1Path))

      const waitForMoreFrames = true
      const endVideoCaptureResult = endVideoCapture(waitForMoreFrames)

      writeVideoFrame(fse.readFileSync(image2Path))

      await endVideoCaptureResult
    })

    it('ends immediately if less than two frames have been written and spec is skipped by the cloud', async () => {
      const { writeVideoFrame, endVideoCapture } = await startSpiedVideoCapture(tmpFilename)

      writeVideoFrame(fse.readFileSync(image1Path))
      const waitForMoreFrames = false

      await endVideoCapture(waitForMoreFrames)
    })

    // https://github.com/cypress-io/cypress/issues/2370
    it('holds the final frame for a second after the last one is written', async () => {
      const { writeVideoFrame, endVideoCapture } = await startSpiedVideoCapture(tmpFilename)

      writeVideoFrame(fse.readFileSync(image3Path))
      await new Promise((resolve) => setTimeout(resolve, 100))
      writeVideoFrame(fse.readFileSync(image3Path))

      await endVideoCapture(false)

      expect(await getDurationSeconds(tmpFilename)).toBeGreaterThanOrEqual(1)
    })
  })
})
