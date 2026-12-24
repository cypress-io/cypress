import Bluebird from 'bluebird'
import Debug from 'debug'
import ffmpeg from 'fluent-ffmpeg'
import utils from 'fluent-ffmpeg/lib/utils'
import { PassThrough, Writable } from 'stream'
// sets fluent-ffmpeg's path to the ffmpeg bundled with Cypress
import '@packages/server/lib/video_capture'

const debug = Debug('cypress:system-tests:video')

export function getMsFromDuration (duration) {
  return utils.timemarkToSeconds(duration) * 1000
}

type CodecData = {
  format: string
  audio: string
  audio_details: string
  video: string
  video_details: string
  duration: string
}

export function getCodecData (src): Bluebird<CodecData> {
  return new Bluebird<CodecData>((resolve, reject) => {
    return ffmpeg()
    .on('stderr', (stderr) => {
      return debug('get codecData stderr log %o', { message: stderr })
    }).on('codecData', resolve)
    .on('error', reject)
    .input(src)
    .format('null')
    .output(new Writable({ write (_chunk, _encoding, callback) { callback() } }))
    .run()
  }).tap((data) => {
    return debug('codecData %o', {
      src,
      data,
    })
  }).tapCatch((err) => {
    return debug('getting codecData failed', { err })
  })
}

export type Chapter = {
  timeBase: string
  start: number
  end: number
  title: string
}

const unescape = (value: string) => value.replace(/\\(.)/g, '$1')

export function parseFfmetadataChapters (metadata: string): Chapter[] {
  return metadata.split(/^\[CHAPTER\]$/m).slice(1).map((section) => {
    const fields: Record<string, string> = {}

    for (const line of section.split('\n')) {
      const match = /^([^=]+)=(.*)$/.exec(line)

      if (match) {
        fields[match[1]] = unescape(match[2])
      }
    }

    return {
      timeBase: fields.TIMEBASE,
      start: Number(fields.START),
      end: Number(fields.END),
      title: fields.title,
    }
  })
}

export function getChapters (fileName: string): Promise<Chapter[]> {
  return new Promise((resolve, reject) => {
    const output = new PassThrough()
    let metadata = ''

    output.on('data', (chunk) => {
      metadata += chunk
    })

    ffmpeg(fileName)
    .format('ffmetadata')
    .on('error', reject)
    .on('end', () => resolve(parseFfmetadataChapters(metadata)))
    .pipe(output, { end: true })
  })
}
