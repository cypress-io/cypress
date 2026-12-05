import execa from 'execa'
import Debug from 'debug'

const debug = Debug('cypress:server:video:ffmpeg')

export type FfmpegLookup =
  | { found: true, path: string }
  | { found: false, reason: 'notFound' }
  | { found: false, reason: 'cannotRun', path: string, fromEnv: boolean, error: Error }
  | { found: false, reason: 'noLibx264', path: string, fromEnv: boolean }

// A line of `ffmpeg -encoders` output looks like ` V....D libx264  libx264 H.264 / AVC ...`
const LIBX264_ENCODER = /^\s*V\S*\s+libx264\s/m

/**
 * Finds the ffmpeg that video recording runs: the one at `FFMPEG_PATH` when that is
 * set, otherwise `ffmpeg` on the PATH. Cypress encodes videos with libx264, so a build
 * without it is reported as unusable rather than left to fail on every spec.
 */
export async function findFfmpeg (env: NodeJS.ProcessEnv = process.env): Promise<FfmpegLookup> {
  const fromEnv = !!env.FFMPEG_PATH
  const path = env.FFMPEG_PATH || 'ffmpeg'

  let encoders: string

  try {
    ({ stdout: encoders } = await execa(path, ['-hide_banner', '-encoders'], { timeout: 10000 }))
  } catch (error) {
    debug('could not run ffmpeg %o', { path, fromEnv, error })

    if (!fromEnv && error.code === 'ENOENT') {
      return { found: false, reason: 'notFound' }
    }

    return { found: false, reason: 'cannotRun', path, fromEnv, error }
  }

  if (!LIBX264_ENCODER.test(encoders)) {
    debug('ffmpeg has no libx264 encoder %o', { path, fromEnv })

    return { found: false, reason: 'noLibx264', path, fromEnv }
  }

  debug('using ffmpeg %o', { path, fromEnv })

  return { found: true, path }
}
