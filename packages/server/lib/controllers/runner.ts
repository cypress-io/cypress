import type { Request, Response } from 'express'
import { existsSync } from 'fs'
import path from 'path'
import send from 'send'
import { getPathToDist } from '@packages/resolve-dist'

// A request for `cypress_runner.js` gets `cypress_runner.js.br` when the
// browser accepts Brotli, `cypress_runner.js.gz` when it accepts gzip, and the
// file itself otherwise. The production build writes these siblings so the
// compression middleware, which skips a response that already has a
// Content-Encoding, doesn't compress the multi-megabyte bundle again for every
// spec. The middleware's Brotli encoder also sends nothing until it has read
// most of the file.
const SIBLINGS = [
  { encoding: 'br', extension: '.br' },
  { encoding: 'gzip', extension: '.gz' },
]

const CONTENT_TYPES: Record<string, string | undefined> = {
  '.js': 'application/javascript; charset=UTF-8',
  '.css': 'text/css; charset=UTF-8',
}

export const runner = {
  handle (req: Request, res: Response) {
    const root = getPathToDist('runner')
    const file = req.params[0] ?? ''
    const contentType = CONTENT_TYPES[path.extname(file)]

    if (!contentType) {
      return send(req, encodeURI(file), { root }).pipe(res)
    }

    res.vary('Accept-Encoding')

    // Asks about one encoding at a time so Brotli wins: given a list,
    // `acceptsEncodings` returns the first one the browser lists, and Chrome
    // lists gzip first.
    const sibling = SIBLINGS.find(({ encoding, extension }) => {
      return req.acceptsEncodings(encoding) && existsSync(path.join(root, `${file}${extension}`))
    })

    if (!sibling) {
      return send(req, encodeURI(file), { root }).pipe(res)
    }

    res.setHeader('Content-Encoding', sibling.encoding)
    res.setHeader('Content-Type', contentType)

    return send(req, encodeURI(`${file}${sibling.extension}`), { root }).pipe(res)
  },
}
