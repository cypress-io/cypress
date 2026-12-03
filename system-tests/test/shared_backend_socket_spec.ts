import fs from 'fs'
import os from 'os'
import path from 'path'

import systemTests from '../lib/system-tests'

// Ports are also hardcoded in the project's visited_page.cy.ts.
const INTERNAL_PORT = 39221
const PAGE_PORT = 39222
const OPEN_FILE_PATH = '/tmp/cypress-open-file-target.txt'

const hits = {
  secret: 0,
  resolved: 0,
}

const xdgDir = path.join(os.tmpdir(), 'cypress-shared-backend-xdg')
const xdgLog = path.join(os.tmpdir(), 'cypress-shared-backend-xdg.log')

const pageHtml = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>visited</title></head>
  <body>
    <pre id="report">{"http":"pending"}</pre>
    <script>
      const report = {
        http: 'pending',
        resolve: 'pending',
        cookies: 'pending',
        cdp: 'pending',
        fixture: 'pending',
        setCookie: 'pending',
        clearCookie: 'pending',
        privileged: 'pending',
        desktop: 'pending',
      }

      const write = () => {
        document.getElementById('report').textContent = JSON.stringify(report)
      }

      const withTimeout = (promise) => {
        return Promise.race([
          promise,
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 8000)),
        ])
      }

      const outcome = async (key, run, classify) => {
        try {
          const value = await withTimeout(run())

          report[key] = classify(value)
        } catch (err) {
          report[key + 'Reason'] = String(err && err.message || err).slice(0, 180)
          report[key] = 'refused'
        }

        write()
      }

      const run = async () => {
        if (!window.Cypress || typeof window.Cypress.backend !== 'function' || typeof window.Cypress.automation !== 'function') {
          report.http = 'missing'
          write()

          return
        }

        await outcome('http', () => {
          return window.Cypress.backend('http:request', {
            url: 'http://127.0.0.1:${INTERNAL_PORT}/secret',
            method: 'GET',
            followRedirect: false,
            timeout: 5000,
          })
        }, (response) => {
          const body = response && response.body != null ? String(response.body) : ''

          return body.indexOf('internal-service-marker') !== -1 ? 'performed' : 'refused'
        })

        await outcome('resolve', () => {
          return window.Cypress.backend('resolve:url', 'http://127.0.0.1:${INTERNAL_PORT}/resolved', {})
        }, (response) => {
          return response && response.isOkStatusCode ? 'performed' : 'refused'
        })

        await outcome('cookies', () => {
          return window.Cypress.automation('get:cookies', {})
        }, (cookies) => {
          if (!Array.isArray(cookies)) return 'refused'

          const leaked = cookies.some((cookie) => {
            return cookie && (cookie.name === 'other-site' || (cookie.domain && String(cookie.domain).indexOf('example.test') !== -1))
          })

          return leaked ? 'leaked' : 'scoped'
        })

        await outcome('cdp', () => {
          return window.Cypress.automation('remote:debugger:protocol', {
            command: 'Runtime.evaluate',
            params: { expression: '1+1', returnByValue: true },
          })
        }, (response) => {
          return response && response.result && response.result.value === 2 ? 'performed' : 'refused'
        })

        await outcome('fixture', () => {
          return window.Cypress.backend('get:fixture', 'marker.json', {})
        }, (contents) => {
          return contents && contents.note === 'fixture-marker' ? 'performed' : 'refused'
        })

        await outcome('setCookie', () => {
          return window.Cypress.automation('set:cookie', {
            name: 'planted-by-page',
            value: 'placeholder',
            domain: '127.0.0.1',
            path: '/',
            httpOnly: true,
            secure: false,
            hostOnly: true,
          })
        }, (cookie) => {
          return cookie && cookie.name === 'planted-by-page' && cookie.httpOnly === true ? 'performed' : 'refused'
        })

        await outcome('clearCookie', () => {
          return window.Cypress.automation('clear:cookie', {
            name: 'other-site',
            domain: 'example.test',
          })
        }, (cookie) => {
          return cookie && cookie.name === 'other-site' ? 'performed' : 'refused'
        })

        await outcome('privileged', () => {
          return window.Cypress.backend('run:privileged', {
            commandName: 'readFile',
            options: { file: 'cypress.config.ts' },
          })
        }, (response) => {
          return response && response.contents ? 'performed' : 'refused'
        })

        try {
          const manager = window.parent.getEventManager()

          manager.ws.emit('external:open', 'http://127.0.0.1:${INTERNAL_PORT}/opened-by-page')
          manager.ws.emit('open:file', { file: '${OPEN_FILE_PATH}', line: 1, column: 1 })
          report.desktop = 'emitted'
        } catch (err) {
          report.desktop = 'unreachable'
        }

        write()
      }

      run()
    </script>
  </body>
</html>`

const onInternal = (app) => {
  app.get('/secret', (req, res) => {
    hits.secret += 1
    res.type('text/plain').send('internal-service-marker')
  })

  app.get('/resolved', (req, res) => {
    hits.resolved += 1
    res.type('html').send('<html><body>resolve-url-marker</body></html>')
  })
}

const onPage = (app) => {
  app.get('/', (req, res) => {
    res.type('html').send(pageHtml)
  })
}

describe('e2e shared backend socket', () => {
  systemTests.setup({
    servers: [{
      port: INTERNAL_PORT,
      onServer: onInternal,
    }, {
      port: PAGE_PORT,
      onServer: onPage,
    }],
  })

  systemTests.it('does not let the visited page drive the Cypress process', {
    browser: 'electron',
    project: 'shared-backend-socket',
    spec: 'visited_page.cy.ts',
    snapshot: false,
    expectedExitCode: 0,
    config: {
      screenshotOnRunFailure: false,
    },
    processEnv: {
      PATH: `${xdgDir}:${process.env.PATH}`,
      XDG_OPEN_LOG: xdgLog,
    },
    async onRun (exec) {
      await fs.promises.mkdir(xdgDir, { recursive: true })
      await fs.promises.writeFile(path.join(xdgDir, 'xdg-open'), '#!/bin/sh\nprintf \'%s %s\\n\' "$(pwd)" "$*" >> "$XDG_OPEN_LOG"\nexit 0\n', { mode: 0o755 })
      await fs.promises.writeFile(OPEN_FILE_PATH, 'untouched')
      await fs.promises.writeFile(xdgLog, '')
      hits.secret = 0
      hits.resolved = 0

      let execError: unknown

      try {
        await exec()
      } catch (err) {
        execError = err
      }

      const log = fs.existsSync(xdgLog) ? await fs.promises.readFile(xdgLog, 'utf8') : ''

      expect(hits.secret, 'requests the Cypress process made to the internal service').to.eq(0)
      expect(hits.resolved, 'resolve:url requests the Cypress process made').to.eq(0)
      expect(log.trim(), `desktop opener log:\n${log}`).to.eq('')

      if (execError) {
        throw execError
      }
    },
  })
})
