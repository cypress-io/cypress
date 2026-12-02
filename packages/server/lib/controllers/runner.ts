import type { Request, Response } from 'express'
import fs from 'fs'
import path from 'path'
import send from 'send'
import { getPathToDist } from '@packages/resolve-dist'

// A request for `cypress_runner.js` gets `cypress_runner.js.br` (or `.gz`) when
// the browser accepts that encoding and the production build wrote the file.
// Setting `Content-Encoding` makes the `compression` middleware skip the
// response, so the bundle isn't compressed again for every spec. With
// Brotli's default window, that middleware sends nothing until most of the
// file is compressed.
const EXTENSION_BY_ENCODING = { br: '.br', gzip: '.gz' }
const CONTENT_TYPE_BY_EXTENSION = {
  '.js': 'application/javascript; charset=UTF-8',
  '.css': 'text/css; charset=UTF-8',
}

export const runner = {
  handle (req: Request, res: Response) {
    const root = getPathToDist('runner')
    const file = req.params[0] ?? ''
    const contentType = CONTENT_TYPE_BY_EXTENSION[path.extname(file)]
    // Ask about one encoding at a time so Brotli wins: `acceptsEncodings` with a
    // list returns the browser's first-listed match, and Chrome lists gzip first.
    const encoding = contentType && Object.keys(EXTENSION_BY_ENCODING).find((encoding) => {
      return req.acceptsEncodings(encoding) && fs.existsSync(path.join(root, `${file}${EXTENSION_BY_ENCODING[encoding]}`))
    })

    if (encoding) {
      res.setHeader('Vary', 'Accept-Encoding')
      res.setHeader('Content-Encoding', encoding)
      res.setHeader('Content-Type', contentType)

      return send(req, encodeURI(`${file}${EXTENSION_BY_ENCODING[encoding]}`), { root }).pipe(res)
    }

    return send(req, encodeURI(file), { root }).pipe(res)
  },
}
