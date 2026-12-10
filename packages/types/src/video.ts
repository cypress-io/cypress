// Progress callback called with percentage `0 <= p <= 1` of compression progress.
type OnProgress = (p: number) => void

export type ProcessOptions = {
  videoName: string
  compressedVideoName: string
  videoCompression: number
  chaptersConfig?: string
  onProgress?: OnProgress
  outputOptions?: string[]
  videoFilters?: string
}

/**
 * Returns whether the frame reached the video. Frames are dropped when they are empty, when a webm
 * chunk repeats an earlier chunk's length, when the encoder is busy, or once capture has ended.
 * A `final` frame, the one the video ends and holds on, is buffered rather than dropped while the
 * encoder is busy. It is dropped instead if it is an image whose size differs from the video's
 * first frame, since the encoder can't change size partway through.
 */
export type WriteVideoFrame = (data: Buffer, options?: { final?: boolean }) => boolean

export type VideoRecording = {
  api: RunModeVideoApi
  controller?: BrowserVideoController
}

/**
 * Interface yielded by the browser to control video recording.
 */
export type BrowserVideoController = {
  /**
   * A function that resolves once the video is fully captured and flushed to disk.
   */
  endVideoCapture: (waitForMoreFrames: boolean) => Promise<void>
  /**
   * Timestamp of when the video capture started - used for chapter timestamps.
   */
  startedVideoCapture: Date
  postProcessFfmpegOptions?: Partial<ProcessOptions>
  /**
   * Used in single-tab mode to restart the video capture to a new file without relaunching the browser.
   */
  restart: () => Promise<void>
  writeVideoFrame: WriteVideoFrame
  /**
   * Resolves once the frames the browser has rendered so far have been written, so ending capture
   * right after it doesn't drop the final state of the page.
   */
  flushFrames?: () => Promise<void>
}

export type FfmpegVideoControllerOptions = {
  /**
   * Set when the browser sends frames as webm chunks rather than individual images.
   */
  webmInput?: boolean
  /**
   * Hands the browser's latest frames to `writeVideoFrame`, which writes them as `final` frames,
   * before capture ends.
   */
  flushFrames?: (writeVideoFrame: WriteVideoFrame) => Promise<void>
}

/**
 * Interface passed to the browser to enable capturing video.
 */
export type RunModeVideoApi = {
  onError: (err: Error) => void
  videoName: string
  compressedVideoName: string
  /**
   * Create+use a new VideoController that uses ffmpeg to stream frames from `writeVideoFrame` to disk.
   */
  useFfmpegVideoController: (opts?: FfmpegVideoControllerOptions) => Promise<BrowserVideoController>
  /**
   * Register a non-ffmpeg video controller.
   */
  useVideoController: (videoController?: BrowserVideoController) => void
  /**
   * Registers a handler for project.on('capture:video:frames').
   */
  onProjectCaptureVideoFrames: (fn: (data: Buffer) => void) => void
}
