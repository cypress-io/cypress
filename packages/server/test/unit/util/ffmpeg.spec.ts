import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { findFfmpeg } from '../../../lib/util/ffmpeg'

const execaState = vi.hoisted(() => ({ stub: undefined as unknown as Mock }))

vi.mock('execa', () => {
  return {
    default: (...args: unknown[]) => execaState.stub(...args),
  }
})

// Excerpts of `ffmpeg -hide_banner -encoders` from an ffmpeg 4.4 build with libx264
// and from a macOS build without it
const ENCODERS_HEADER = `Encoders:
 V..... = Video
 A..... = Audio
 S..... = Subtitle
 .F.... = Frame-level multithreading
 ..S... = Slice-level multithreading
 ...X.. = Codec is experimental
 ....B. = Supports draw_horiz_band
 .....D = Supports direct rendering method 1
 ------
 V..... a64multi             Multicolor charset for Commodore 64 (codec a64_multi)`

const ENCODERS_WITH_LIBX264 = `${ENCODERS_HEADER}
 V..... libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 (codec h264)
 V..... libx264rgb           libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 RGB (codec h264)
 V..... h264_videotoolbox    VideoToolbox H.264 Encoder (codec h264)
 V.S... mpeg4                MPEG-4 part 2`

const ENCODERS_WITHOUT_LIBX264 = `${ENCODERS_HEADER}
 V....D h264_videotoolbox    VideoToolbox H.264 Encoder (codec h264)
 V.S... mpeg4                MPEG-4 part 2`

function spawnError (path: string, code: string) {
  return Object.assign(new Error(`Command failed with ${code}: ${path} -hide_banner -encoders\nspawn ${path} ${code}`), { code })
}

describe('lib/util/ffmpeg', () => {
  beforeEach(() => {
    execaState.stub = vi.fn().mockResolvedValue({ stdout: ENCODERS_WITH_LIBX264 })
  })

  it('uses ffmpeg on the PATH when FFMPEG_PATH is not set', async () => {
    const result = await findFfmpeg({})

    expect(result).toEqual({ found: true, path: 'ffmpeg' })
    expect(execaState.stub).toHaveBeenCalledWith('ffmpeg', ['-hide_banner', '-encoders'], expect.objectContaining({ timeout: expect.any(Number) }))
  })

  it('uses FFMPEG_PATH when it is set', async () => {
    const result = await findFfmpeg({ FFMPEG_PATH: '/opt/ffmpeg/bin/ffmpeg' })

    expect(result).toEqual({ found: true, path: '/opt/ffmpeg/bin/ffmpeg' })
    expect(execaState.stub).toHaveBeenCalledWith('/opt/ffmpeg/bin/ffmpeg', ['-hide_banner', '-encoders'], expect.anything())
  })

  it('reports ffmpeg as not found when it is not on the PATH', async () => {
    execaState.stub.mockRejectedValue(spawnError('ffmpeg', 'ENOENT'))

    expect(await findFfmpeg({})).toEqual({ found: false, reason: 'notFound' })
  })

  it('does not fall back to the PATH when FFMPEG_PATH points at a missing file', async () => {
    const error = spawnError('/opt/ffmpeg/bin/ffmpeg', 'ENOENT')

    execaState.stub.mockRejectedValue(error)

    expect(await findFfmpeg({ FFMPEG_PATH: '/opt/ffmpeg/bin/ffmpeg' })).toEqual({ found: false, reason: 'cannotRun', path: '/opt/ffmpeg/bin/ffmpeg', fromEnv: true, error })
    expect(execaState.stub).toHaveBeenCalledTimes(1)
  })

  it('reports an ffmpeg on the PATH that cannot run', async () => {
    const error = spawnError('ffmpeg', 'EACCES')

    execaState.stub.mockRejectedValue(error)

    expect(await findFfmpeg({})).toEqual({ found: false, reason: 'cannotRun', path: 'ffmpeg', fromEnv: false, error })
  })

  it('rejects an ffmpeg without the libx264 encoder', async () => {
    execaState.stub.mockResolvedValue({ stdout: ENCODERS_WITHOUT_LIBX264 })

    expect(await findFfmpeg({})).toEqual({ found: false, reason: 'noLibx264', path: 'ffmpeg', fromEnv: false })
  })

  it('does not mistake libx264rgb for libx264', async () => {
    execaState.stub.mockResolvedValue({ stdout: ENCODERS_WITHOUT_LIBX264.replace('h264_videotoolbox    VideoToolbox H.264 Encoder (codec h264)', 'libx264rgb           libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 RGB (codec h264)') })

    expect(await findFfmpeg({ FFMPEG_PATH: '/usr/bin/ffmpeg' })).toEqual({ found: false, reason: 'noLibx264', path: '/usr/bin/ffmpeg', fromEnv: true })
  })
})
