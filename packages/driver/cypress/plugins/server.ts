import fs from 'fs-extra'
import { readdir } from 'fs/promises'
import zlib from 'zlib'
import auth from 'basic-auth'
import bodyParser from 'body-parser'
import compression from 'compression'
import cookieParser from 'cookie-parser'
import cors from 'cors'
import errorhandler from 'errorhandler'
import express from 'express'
import http from 'http'
import methodOverride from 'method-override'
import multer from 'multer'
import path from 'path'
import type { Server } from 'net'
import Promise from 'bluebird'
import { authCreds } from '../fixtures/auth_creds'
import { DEFAULT_BASE_PORT, getPorts, shiftPorts } from './ports'

// required rather than imported: @packages/https-proxy leaves its test directory out
// of type checking, so importing this helper would pull its latent type errors into
// the driver's program
const { create: createHttpsServer } = require('@packages/https-proxy/test/helpers/https_server')

const upload = multer({ dest: 'cypress/_test-output/' })

// express types `query` values as a union of string, array and nested object; these
// fixture routes are only ever called with plain strings, so they read them as such
type QueryRequest = express.Request<Record<string, string>, any, any, Record<string, string>>

const PATH_TO_SERVER_PKG = path.dirname(require.resolve('@packages/server'))

const STATIC_ROOT = path.join(__dirname, '..')

const createApp = (port: number, basePort: number, shiftedFixtures: Map<string, string>) => {
  const app = express()

  app.set('port', port)

  app.set('view engine', 'html')

  app.all('/no-cors', (req, res) => {
    res.end(req.method)
  })

  app.use(cors())
  app.use(cookieParser())
  app.use(compression())
  app.use(bodyParser.urlencoded({ extended: false }))
  app.use(bodyParser.json())
  app.use(bodyParser.raw())
  app.use(methodOverride())

  app.head('/', (req, res) => {
    return res.sendStatus(200)
  })

  app.get('/', (req, res) => {
    return res.send('<html><body>root page</body></html>')
  })

  app.get('/timeout', (req: QueryRequest, res) => {
    return Promise
    .delay(Number(req.query.ms) || 0)
    .then(() => {
      return res.send('<html><body>timeout</body></html>')
    })
  })

  app.get('/redirect-timeout', (req, res) => {
    return Promise
    .delay(100)
    .then(() => {
      return res.send('<html><body>timeout</body></html>')
    })
  })

  // a page whose `load` event is held back by an image that takes `ms` to arrive;
  // the page is `no-store` so history navigation back to it fetches it again, and
  // each fetch points at a new image url because the browser reuses an image it
  // already holds for the same url, `no-store` or not
  let slowImageId = 0

  app.get('/slow-load', (req: QueryRequest, res) => {
    slowImageId++

    return res.set('cache-control', 'no-store')
    .send(`<html><body>slow load<img src="/slow-image?ms=${Number(req.query.ms) || 0}&id=${slowImageId}"></body></html>`)
  })

  app.get('/slow-image', (req: QueryRequest, res) => {
    return Promise
    .delay(Number(req.query.ms) || 0)
    .then(() => {
      return res.set('cache-control', 'no-store')
      .type('gif')
      .send(Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64'))
    })
  })

  app.get('/custom-headers', (req, res) => {
    return res.set('x-foo', 'bar')
    .send('<html><body>hello there</body></html>')
  })

  app.get('/status-code', (req: QueryRequest, res) => {
    if (req.query.message) {
      res.statusMessage = req.query.message
    }

    // deliberately uncoerced: express only strips the body headers when `statusCode` is
    // the number 204 or 304, so a numeric code here would change the response the
    // net_stubbing 204 spy (#8999) was written against
    res.sendStatus((req.query.code || 200) as unknown as number)
  })

  app.all('/redirect', (req: QueryRequest, res) => {
    if (req.query.chunked) {
      res.setHeader('transfer-encoding', 'chunked')
      res.removeHeader('content-length')
    }

    res.statusCode = Number(req.query.code || 301)
    res.setHeader('Location', req.query.href)
    res.end()
  })

  app.get('/node_modules/*', (req, res) => {
    return res.sendFile(path.join('node_modules', req.params[0]), {
      root: path.join(__dirname, '../..'),
    })
  })

  app.get('/xml', (req, res) => {
    return res.type('xml').send('<foo>bar</foo>')
  })

  app.get('/arraybuffer', (req, res) => {
    return fs.readFile(path.join(PATH_TO_SERVER_PKG, 'test/support/fixtures/sample.pdf'), (err, bytes) => {
      if (err) {
        return res.status(500).send(err.stack)
      }

      res.type('pdf')

      return res.send(bytes)
    })
  })

  app.get('/binary', (req, res) => {
    const uint8 = new Uint8Array(3)

    uint8[0] = 120
    uint8[1] = 42
    uint8[2] = 7

    res.setHeader('Content-Type', 'application/octet-stream')

    return res.send(Buffer.from(uint8))
  })

  app.post('/binary', (req, res) => {
    res.setHeader('Content-Type', 'application/octet-stream')

    return res.send(req.body)
  })

  app.get('*/1mb', (req, res) => {
    return res.type('text').send('X'.repeat(1024 * 1024))
  })

  app.get('/basic_auth', (req, res) => {
    const user = auth(req)

    if (user?.name === authCreds.username && user?.pass === authCreds.password) {
      return res.send('<html><body>basic auth worked</body></html>')
    }

    return res
    .set('WWW-Authenticate', 'Basic')
    .type('html')
    .sendStatus(401)
  })

  app.get('/json-content-type', (req: QueryRequest, res) => {
    res.setHeader('content-type', req.query.contentType || 'application/json')

    return res.end('{}')
  })

  app.get('/html-content-type-with-charset-param', (req, res) => {
    res.setHeader('Content-Type', 'text/html;charset=utf-8')

    return res.end('<html><head><title>Test</title></head><body><center>Hello</center></body></html>')
  })

  app.get('/invalid-content-type', (req, res) => {
    res.setHeader('Content-Type', 'text/image; charset=utf-8')

    return res.end('<html><head><title>Test</title></head><body><center>Hello</center></body></html>')
  })

  app.get('/undefined-content-type', (req, res) => {
    return res.end('<html>some stuff that looks like<span>html</span></html>')
  })

  app.all('/dump-method', (req, res) => {
    return res.send(`<html><body>request method: ${req.method}</body></html>`)
  })

  app.all('/dump-qs', (req, res) => {
    return res.send(`<html><body>it worked!<br>request querystring:<br>${JSON.stringify(req.query)}</body></html>`)
  })

  app.post('/post-only', (req, res) => {
    return res.send(`<html><body>it worked!<br>request body:<br>${JSON.stringify(req.body)}</body></html>`)
  })

  app.get('/verify-content-length-is-absent', (req, res) => {
    return res.send(req.headers['content-length'] === undefined)
  })

  app.get('/dump-headers', (req, res) => {
    return res.send(`<html><body>request headers:<br>${JSON.stringify(req.headers)}</body></html>`)
  })

  app.all('/dump-octet-body', (req, res) => {
    return res.json({ hex: req.body.toString('hex') })
  })

  app.all('/dump-form-data', upload.single('file'), (req, res) => {
    // @types/multer is not installed, so the upload middleware's `req.file` is untyped
    const { originalname } = (req as any).file

    return res.send(`<html><body>it worked!<br>request body:<br>${JSON.stringify(req.body)}<br>original name:<br>${originalname}</body></html>`)
  })

  app.get('/status-404', (req, res) => {
    return res
    .status(404)
    .send('<html><body>not found</body></html>')
  })

  app.get('/status-500', (req, res) => {
    return res
    .status(500)
    .send('<html><body>server error</body></html>')
  })

  app.get('/prelogin', (req: QueryRequest, res) => {
    const { redirect, override } = req.query
    let cookie = 'prelogin=true'

    // if testing overridden cookies, need to make it cross-origin so it's
    // included in the cross-origin `/login` request
    if (override) {
      cookie += '; SameSite=None; Secure'
    }

    res
    .header('Set-Cookie', cookie)
    .redirect(302, redirect)
  })

  app.get('/cookie-login', (req: QueryRequest, res) => {
    const { cookie, localhostCookie, username, redirect } = req.query

    res
    .header('Set-Cookie', decodeURIComponent(cookie))
    .redirect(302, `/verify-cookie-login?username=${username}&redirect=${redirect}&cookie=${localhostCookie}`)
  })

  const getUserCookie = (req) => {
    return req.cookies.user || req.cookies['__Host-user'] || req.cookies['__Secure-user']
  }

  app.get('/verify-cookie-login', (req: QueryRequest, res) => {
    if (!getUserCookie(req)) {
      return res
      .send('<html><body><h1>Not logged in</h1></body></html>')
    }

    const { cookie, username, redirect } = req.query

    return res.send(`
      <html>
        <body>
          <h1>Redirecting ${username}...</h1>
          <script>
            setTimeout(() => {
              window.location.href = '${redirect}?username=${username}&cookie=${cookie}'
            }, 500)
          </script>
        </body>
      </html>
    `)
  })

  app.get('/login', (req: QueryRequest, res) => {
    const { cookie, username } = req.query

    if (!username) {
      return res.send('<html><body><h1>Must specify username to log in</h1></body></html>')
    }

    if (!req.cookies.prelogin) {
      return res.send('<html><body><h1>Social login failed</h1></body></html>')
    }

    const decodedCookie = decodeURIComponent(cookie)

    return res
    .append('Set-Cookie', decodedCookie)
    .append('Set-Cookie', 'prelogin=verified')
    .redirect(302, '/welcome')
  })

  app.get('/logout', (req, res) => {
    res
    .header('Set-Cookie', 'user=')
    .redirect(302, '/welcome')
  })

  app.get('/welcome', (req, res) => {
    const user = getUserCookie(req)

    if (!user) {
      return res.send('<html><body><h1>No user found</h1></body></html>')
    }

    if (req.cookies.prelogin !== 'verified') {
      return res.send('<html><body><h1>Login not verified</h1></body></html>')
    }

    return res.send(`<html><body><h1>Welcome, ${user}!</h1></body></html>`)
  })

  app.get('/test-request', (req, res) => {
    res.sendStatus(200)
  })

  app.get('/set-cookie', (req: QueryRequest, res) => {
    const { cookie } = req.query

    res
    .append('Set-Cookie', cookie)
    .sendStatus(200)
  })

  app.get('/set-same-site-none-cookie-on-redirect', (req: QueryRequest, res) => {
    const { redirect, cookie } = req.query
    const cookieDecoded = decodeURIComponent(cookie)

    const cookieVal = `${cookieDecoded}; SameSite=None; Secure`

    res
    .header('Set-Cookie', cookieVal)
    .redirect(302, redirect)
  })

  app.get('/test-request-credentials', (req, res) => {
    const { origin } = new URL(req.headers.referer!)

    res
    .setHeader('Access-Control-Allow-Origin', origin)
    .setHeader('Access-Control-Allow-Credentials', 'true')
    .sendStatus(200)
  })

  app.get('/set-cookie-credentials', (req: QueryRequest, res) => {
    const { cookie } = req.query
    const { origin } = new URL(req.headers.referer!)

    res
    .setHeader('Access-Control-Allow-Origin', origin)
    .setHeader('Access-Control-Allow-Credentials', 'true')
    .append('Set-Cookie', cookie)
    .sendStatus(200)
  })

  let _var = ''

  app.get('/set-var', (req: QueryRequest, res) => {
    _var = req.query.v
    res.sendStatus(200)
  })

  app.get('/get-var', (req, res) => {
    res.send(_var)
  })

  app.get('/download-basic-auth.csv', (req, res) => {
    const user = auth(req)

    if (user?.name === authCreds.username && user?.pass === authCreds.password) {
      return res.sendFile(path.join(__dirname, '..', 'fixtures', 'downloads_records.csv'))
    }

    return res
    .set('WWW-Authenticate', 'Basic')
    .type('html')
    .sendStatus(401)
  })

  app.post('/upload', (req, res) => {
    res.sendStatus(200)
  })

  app.get('/memory', (req, res) => {
    res.send(`
      <html>
        <body></body>
        <script>
          for (let i = 0; i < 100; i++) {
            const el = document.createElement('p')
            el.id = 'p' + i
            el.innerHTML = 'x'.repeat(100000)

            document.body.appendChild(el)
          }
        </script>
      </html>
    `)
  })

  app.get('/aut-commands', async (req, res) => {
    const script = shiftPorts((await fs.readFile(path.join(__dirname, '..', 'fixtures', 'aut-commands.js'))).toString(), basePort)

    res.send(`
      <html>
        <body>
          <input type="file" />
          <script>${script}</script>
        </body>
      </html>
    `)
  })

  const CONTENT_TYPES = {
    html: 'text/html',
    js: 'application/javascript',
    css: 'text/css',
  }

  app.get('/encoding/:encodingType/:assetType', (req, res) => {
    const { encodingType, assetType } = req.params

    const body = (() => {
      const text = `encoding-${encodingType}-${assetType}`

      if (assetType === 'html') {
        return `<html><head><link rel="stylesheet" href="/encoding/${encodingType}/css"></head><body><p id="encoding-test">${text}</p><p id="encoding-js"></p></body><script src="/encoding/${encodingType}/js"></script></html>`
      }

      if (assetType === 'js') {
        return `document.getElementById('encoding-js').textContent = "${text}";`
      }

      return `#encoding-test { content: "${text}"; font-size: 42px; }`
    })()

    const contentType = CONTENT_TYPES[assetType]

    res.setHeader('Content-Type', contentType)

    // Prevent caching
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
    res.setHeader('Pragma', 'no-cache')
    res.setHeader('Expires', '0')

    let buffer
    let contentEncoding

    if (encodingType === 'br') {
      contentEncoding = 'br'
      buffer = zlib.brotliCompressSync(Buffer.from(body, 'utf8'))
    } else if (encodingType === 'gzip') {
      contentEncoding = 'gzip'
      buffer = zlib.gzipSync(Buffer.from(body, 'utf8'))
    } else if (encodingType === 'layered-gzip-br') {
      contentEncoding = 'gzip, br'
      const gzipped = zlib.gzipSync(Buffer.from(body, 'utf8'))

      buffer = zlib.brotliCompressSync(gzipped)
    } else if (encodingType === 'layered-br-gzip') {
      contentEncoding = 'br, gzip'
      const brCompressed = zlib.brotliCompressSync(Buffer.from(body, 'utf8'))

      buffer = zlib.gzipSync(brCompressed)
    } else if (encodingType === 'invalid-br') {
      contentEncoding = 'br'
      // Valid HTML so the page loads; js and css subresources remain invalid.
      buffer = assetType === 'html'
        ? zlib.brotliCompressSync(Buffer.from(body, 'utf8'))
        : Buffer.from('invalid brotli', 'utf8')
    } else if (encodingType === 'invalid-gzip') {
      contentEncoding = 'gzip'
      buffer = assetType === 'html'
        ? zlib.gzipSync(Buffer.from(body, 'utf8'))
        : Buffer.from('invalid gzip', 'utf8')
    }

    res.setHeader('Content-Encoding', contentEncoding)
    res.send(buffer)
  })

  app.get(/\.(html|js)$/, (req, res, next) => {
    const shifted = shiftedFixtures.get(req.path)

    if (shifted === undefined) {
      return next()
    }

    return res.type(path.extname(req.path)).send(shifted)
  })

  app.use(express.static(STATIC_ROOT))

  app.use(errorhandler())

  return app
}

const listen = (server: Server, port: number) => {
  return new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, () => {
      server.off('error', reject)
      resolve()
    })
  })
}

// Keyed by URL path, holding only the served .html and .js files that mention a default port
const loadShiftedFixtures = async (basePort: number) => {
  const shiftedFixtures = new Map<string, string>()

  if (basePort === DEFAULT_BASE_PORT) {
    return shiftedFixtures
  }

  const files = await readdir(STATIC_ROOT, { recursive: true })

  for (const file of files.filter((file) => /\.(?:html|js)$/.test(file))) {
    const text = await fs.readFile(path.join(STATIC_ROOT, file), 'utf8')
    const shifted = shiftPorts(text, basePort)

    if (shifted !== text) {
      shiftedFixtures.set(`/${file.split(path.sep).join('/')}`, shifted)
    }
  }

  return shiftedFixtures
}

export const startServers = async (basePort: number) => {
  const { http: httpPorts, https: httpsPorts } = getPorts(basePort)
  const shiftedFixtures = await loadShiftedFixtures(basePort)
  const servers = [
    ...httpPorts.map((port) => ({ port, label: '', server: http.createServer(createApp(port, basePort, shiftedFixtures)) })),
    // Have two HTTPS ports in order to test same-site cookie behavior in `cookie_behavior.cy.ts`
    // Cookies can be same site if the port is different, and we need a way to test this E2E
    // style to make sure we implement cookie handling correctly
    ...httpsPorts.map((port) => ({ port, label: '(HTTPS)', server: createHttpsServer(createApp(port, basePort, shiftedFixtures)) })),
  ]

  try {
    for (const { server, port } of servers) {
      await listen(server, port)
    }
  } catch (err) {
    servers.forEach(({ server }) => server.listening && server.close())

    throw err
  }

  servers.forEach(({ port, label }) => {
    // eslint-disable-next-line no-console
    console.log('Express server listening on port', port, label)
  })
}
