import _ from 'lodash'
import path from 'path'
import r from '@cypress/request'
import rp from '@cypress/request-promise'
import compression from 'compression'
import dns from 'dns'
import express from 'express'
import http from 'http'
import url from 'url'
import { promisify } from 'util'
import zlib from 'zlib'
import evilDns from 'evil-dns'
import Promise from 'bluebird'
import nock from 'nock'
import SseStream from 'ssestream'
import EventSource from 'eventsource'
import dedent from 'dedent'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as httpsServer from '@packages/https-proxy/test/helpers/https_server'
import { setupFullConfigWithDefaults } from '@packages/config'
import Fixtures from '@tooling/system-tests'
import { scaffoldCommonNodeModules } from '@tooling/system-tests/lib/dep-installer'
import { getRunnerInjectionContents } from '@packages/resolve-dist'
import { nonceDirectives, unsupportedCSPDirectives } from '@packages/proxy/lib/http/util/csp-header'
import { getMetadataHeaderValue } from '@packages/proxy'
import { cypressInternalLoopbackToken } from '../../lib/adapters/internal-routes'
import { SocketE2E } from '../../lib/socket-e2e'
import * as config from '../../lib/config'
import { ServerBase } from '../../lib/server-base'
import type { Cfg } from '../../lib/project-base'
import * as ensureUrl from '../../lib/util/ensure-url'
import * as pluginsModule from '../../lib/plugins'
import preprocessor from '../../lib/plugins/preprocessor'
import * as resolve from '../../lib/util/resolve'
import { fs } from '../../lib/util/fs'
import { cache } from '../../lib/cache'
import { GracefulExit } from '../../lib/util/graceful-exit'
import { clearCtx, getCtx, makeDataContext, setCtx } from '../../lib/makeDataContext'

const gzipAsync = promisify(zlib.gzip)

// `GracefulExit.resetForTesting` refuses to clear its singleton without this.
const testGlobals = globalThis as { IS_TEST?: boolean }

testGlobals.IS_TEST = true

const originalEnv = _.clone(process.env)

// Per-test state shared between hooks and tests
const t: Record<string, any> = {}

interface SetupOptions {
  projectRoot?: string
  config?: Record<string, unknown>
}

const repoPackageJson = path.resolve(__dirname, '../../../../package.json')

// Express decodes the %2F after routing, so each ../ reaches the handler intact
const traversalTo = (absolutePath) => `${'..%2F'.repeat(20)}${encodeURIComponent(absolutePath)}`

const absolutePathRegex = /"\/[^{}]*?cy-projects/g
const sourceMapRegex = /\n\/\/# sourceMappingURL=.*/

const replaceAbsolutePaths = (content) => {
  return content.replace(absolutePathRegex, '"/<path-to-project>')
}

const removeWhitespace = function (c) {
  // trims and collapses whitespace
  c = c.trim().replace(/\s+/g, ' ')
  // split by newlines then join with space
  c = c.split('\n').join(' ')

  return c
}

const cleanResponseBody = (body) => {
  return replaceAbsolutePaths(removeWhitespace(body))
}

// A ~3 MB webpack-style bundle, dense with the frame checks the obstructive-code rewriter scans for.
function getHugeJsFile () {
  const modules = Array.from({ length: 9000 }, (_, id) => {
    return `/* ${id} */
/***/ (function(module, exports, __webpack_require__) {
var parentNode = document.body, self = this;
function isTopWindow (w) { return w === w.parent }
if (window.top !== window.self) { top.location = self.location }
module.exports = { id: ${id}, render: function () { return parentNode.appendChild(document.createElement('div')) } };
/***/ })`
  })

  return Promise.resolve(`/******/ (function(modules) {\n/******/ })([\n${modules.join(',\n')}\n]);\n`)
}

let ctx

beforeEach(async () => {
  GracefulExit.resetForTesting()
  await clearCtx()
  setCtx(makeDataContext({} as Parameters<typeof makeDataContext>[0]))

  if (!nock.isActive()) {
    nock.activate()
  }

  nock.disableNetConnect()
  nock.enableNetConnect(/localhost/)

  await cache.remove()
})

afterEach(async () => {
  await getCtx()._reset()
  await clearCtx()
  vi.restoreAllMocks()

  nock.cleanAll()
  nock.enableNetConnect()

  process.env = _.clone(originalEnv)
})

describe('Routes', () => {
  beforeEach(async function () {
    await scaffoldCommonNodeModules()
    ctx = getCtx()
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'

    vi.spyOn(ServerBase.prototype, 'reset').mockImplementation(() => undefined)
    vi.spyOn(pluginsModule, 'has').mockReturnValue(false)

    // nock judges a proxied request by its target host, though it only reaches the local proxy
    nock.enableNetConnect()

    Fixtures.scaffold()

    t.setup = async (initialUrl: string | SetupOptions | null, obj: SetupOptions = {}, spec, shouldCorrelatePreRequests = false) => {
      if (_.isObject(initialUrl)) {
        obj = initialUrl
        initialUrl = null
      }

      if (!obj.projectRoot) {
        obj.projectRoot = Fixtures.projectPath('e2e')
      }

      await ctx.lifecycleManager.setCurrentProject(obj.projectRoot)

      // get all the config defaults
      // and allow us to override them
      // for each test
      return setupFullConfigWithDefaults(obj, (...args) => getCtx().file.getFilesByGlob(...args))
      .then((cfg) => {
        // use a jar for each test
        // but reset it automatically
        // between test
        const jar = rp.jar()

        t.r = function (options = {}, cb) {
          _.defaults(options, {
            proxy: t.proxy,
            jar,
            simple: false,
            followRedirect: false,
            resolveWithFullResponse: true,
          })

          return r(options, cb)
        }

        // use a custom request promise
        // to automatically backfill these
        // options including our proxy
        t.rp = (options = {}) => {
          let targetUrl

          if (_.isString(options)) {
            targetUrl = options
            options = {}
          }

          return rp(_.defaults(options, {
            url: targetUrl,
            proxy: t.proxy,
            jar,
            simple: false,
            followRedirect: false,
            resolveWithFullResponse: true,
          }))
        }

        const open = () => {
          return ctx.lifecycleManager.waitForInitializeSuccess()
          .then(() => {
            return Promise.all([
            // open our https server
              httpsServer.start(8443),

              // and open our cypress server
              // Safe because ServerBase reads the testing type from open()'s options, not from the config
              (t.server = new ServerBase(cfg as unknown as Cfg)),

              t.server.open(cfg, {
                SocketCtor: SocketE2E,
                getSpec: () => spec,
                getCurrentBrowser: () => null,
                testingType: 'e2e',
                exit: false,
                shouldCorrelatePreRequests: () => shouldCorrelatePreRequests,
              })
              .spread(async (port) => {
                const automationStub = {
                  use: () => { },
                }

                // these requests arrive in absolute form, and CONNECT for https,
                // like a proxied browser — which only happens on the MITM path,
                // and the server refuses CONNECT until a launch resolves it
                await t.server.setNetworkMode(false)

                await t.server.startWebsockets(automationStub, config, {})

                if (initialUrl) {
                  t.server.remoteStates.set(initialUrl)
                }

                t.srv = t.server.getHttpServer()

                t.proxy = `http://localhost:${port}`

                t.networkProxy = t.server._networkProxy
              }),
            ])
          })
          .then(() => {
            ctx.lifecycleManager.setAndLoadCurrentTestingType('e2e')
          })
        }

        if (t.server) {
          return Promise.join(
            httpsServer.stop(),
            t.server.close(),
          )
          .then(open)
        }

        return open()
      })
    }
  })

  afterEach(function () {
    evilDns.clear()
    nock.cleanAll()
    preprocessor.close()
    t.project = null

    return Promise.join(
      t.server.close(),
      httpsServer.stop(),
      ctx.actions.project.clearCurrentProject(),
    )
    .then(() => {
      Fixtures.remove()
    })
  })

  describe('GET /', () => {
    beforeEach(function () {
      return t.setup()
    })

    // this tests a situation where we open our browser in another browser
    // without proxy mode set
    it('redirects to config.clientRoute without a remote origin and without a proxy', function () {
      return t.rp({
        url: t.proxy,
        proxy: null,
      })
      .then((res) => {
        expect(res.statusCode).toBe(302)

        expect(res.headers.location).toBe('/__/')
      })
    })

    it('does not redirect with remote origin set', function () {
      return t.setup('http://www.github.com')
      .then(() => {
        nock(t.server.remoteStates.current().origin)
        .get('/')
        .reply(200, '<html></html>', {
          'Content-Type': 'text/html',
        })

        return t.rp({
          url: 'http://www.github.com/',
          headers: {
            'Cookie': '__cypress.initial=true',
            'Accept-Encoding': 'identity',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)
          expect(res.body).toContain('<html>')
          expect(res.body).toContain('parent.Cypress')

          expect(res.body).toContain('</html>')
        })
      })
    })

    it('does not redirect when visiting http site which isnt cypress server', function () {
      // this tests the 'default' state of cypress when a server
      // is instantiated. i noticed that before you do your first
      // cy.visit() that all http sites would redirect which is
      // incorrect. we only want the cypress port to redirect initially

      nock('http://www.momentjs.com')
      .get('/')
      .reply(200)

      return t.rp('http://www.momentjs.com/')
      .then((res) => {
        expect(res.statusCode).toBe(200)

        expect(res.headers.location).not.toBe('/__/')
      })
    })

    it('proxies through https', function () {
      return t.setup('https://localhost:8443')
      .then(() => {
        return t.rp({
          url: 'https://localhost:8443/',
          headers: {
            'Accept': 'text/html, application/xhtml+xml, */*',
            'Accept-Encoding': 'identity',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)
          expect(res.body).not.toContain('Cypress')

          expect(res.body).toContain('<body>https server</body>')
        })
      })
    })
  })

  describe('GET /__', () => {
    beforeEach(function () {
      return t.setup({ projectName: 'foobarbaz' })
    })

    it('routes config.clientRoute to serve cypress client app html', function () {
      return t.rp(`${t.proxy}/__`)
      .then((res) => {
        expect(res.statusCode).toBe(200)

        expect(res.body).toMatch(/window.__Cypress__ = true/)

        expect(res.headers['origin-agent-cluster']).toBe('?0')
      })
    })

    it('serves the \'not launched through Cypress\' page for an origin that is neither this server nor the primary', function () {
      return t.rp('http://localhost:2020/__')
      .then((res) => {
        expect(res.statusCode).toBe(200)

        expect(res.body).toMatch(/This browser was not launched through Cypress\./)
      })
    })

    it('correctly sets the "origin-agent-cluster" to opt in to setting document.domain on spec bridge iframes', function () {
      return t.rp('http://localhost:2020/__cypress/spec-bridge-iframes')
      .then((res) => {
        expect(res.statusCode).toBe(200)

        expect(res.headers['origin-agent-cluster']).toBe('?0')
      })
    })

    it('sets title to projectName', function () {
      return t.rp(`${t.proxy}/__`)
      .then((res) => {
        expect(res.statusCode).toBe(200)

        expect(res.body).toContain('<title>e2e</title>')
      })
    })

    it('omits x-powered-by', function () {
      return t.rp('http://localhost:2020/__')
      .then((res) => {
        expect(res.statusCode).toBe(200)

        expect(res.headers['x-powered-by']).toBeOneOf([null, undefined])
      })
    })

    it('proxies through https', function () {
      return t.setup('https://localhost:8443')
      .then(() => {
        return t.rp('https://localhost:8443/__')
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toMatch(/window.__Cypress__ = true/)
        })
      })
    })

    // TODO: no automation in unified app
    it('clientRoute routes to \'not launched through Cypress\' without a proxy set', function () {
      return t.rp({
        url: `${t.proxy}/__`,
        proxy: null,
      })
      .then((res) => {
        expect(res.statusCode).toBe(200)

        expect(res.body).toMatch(/This browser was not launched through Cypress\./)
      })
    })

    it('other URLs redirect to clientRoute without a proxy set', function () {
      // test something that isn't the clientRoute
      return t.rp({
        url: `${t.proxy}/__cypress/automation/getLocalStorage`,
        proxy: null,
      })
      .then((res) => {
        expect(res.statusCode).toBe(302)

        expect(res.headers['location']).toBe('/__/')
      })
    })

    it('internal loopback header bypasses forceProxy redirect without a proxy set', function () {
      // serve-internal-routes hits Express as a path-only request; without the
      // trusted token _forceProxyMiddleware would 302 to clientRoute.
      return t.rp({
        url: `${t.proxy}/__cypress/automation/getLocalStorage`,
        proxy: null,
        headers: {
          'x-cypress-internal-loopback': '1',
          'x-cypress-internal-loopback-token': cypressInternalLoopbackToken,
        },
        followRedirect: false,
      })
      .then((res) => {
        expect(res.statusCode).toBe(200)
        expect(res.headers['location']).toBeUndefined()
      })
    })

    it('spoofed loopback header without the process token does not bypass forceProxy', function () {
      return t.rp({
        url: `${t.proxy}/__cypress/automation/getLocalStorage`,
        proxy: null,
        headers: {
          'x-cypress-internal-loopback': 'https://evil.example/__/',
        },
        followRedirect: false,
      })
      .then((res) => {
        expect(res.statusCode).toBe(302)
        expect(res.headers['location']).toBe('/__/')
      })
    })

    it('routes at the primary origin', function () {
      return t.setup('http://localhost:9999/app')
      .then(() => {
        return t.rp('http://localhost:9999/__')
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toMatch(/window.__Cypress__ = true/)
        })
      })
    })
  })

  describe('on the browser (CDP) network path', () => {
    beforeEach(async function () {
      await t.setup({ projectName: 'foobarbaz' })

      // the browser (CDP) network path is claimed by the runtime that serves it, so installing one
      // against a stub CRI client is what puts the server on that path
      await t.server.createCdpFetchNetworkRuntime({
        send: vi.fn().mockResolvedValue({}),
        on: vi.fn(),
        off: vi.fn(),
      })
    })

    it('does not redirect non-proxied traffic to clientRoute', function () {
      return t.rp({
        url: `${t.proxy}/__cypress/automation/getLocalStorage`,
        proxy: null,
      })
      .then((res) => {
        expect(res.statusCode).not.toBe(302)
        expect(res.headers.location).toBeUndefined()
      })
    })

    it('serves the runner app from clientRoute instead of the Whoops page', function () {
      return t.rp({
        url: `${t.proxy}/__`,
        proxy: null,
      })
      .then((res) => {
        expect(res.statusCode).toBe(200)
        expect(res.body).not.toMatch(/This browser was not launched through Cypress\./)
        expect(res.body).toMatch(/window.__Cypress__ = true/)
      })
    })
  })

  describe('GET /__cypress/iframes/*', () => {
    beforeEach(function () {
      return t.setup('http://localhost:8443')
    })

    it('does not let the spec path close the inline script', function () {
      const specPath = 'x</script><script>window.injected=1</script>.cy.js'

      return t.rp(`http://localhost:8443/__cypress/iframes/${encodeURIComponent(specPath)}`)
      .then((res) => {
        expect(res.statusCode).toBe(200)
        expect(res.body).not.toContain('<script>window.injected')

        const scripts = JSON.parse(res.body.match(/window\.Cypress\.onSpecWindow\(window, (.+)\);/)[1])

        expect(_.map(scripts, 'relative')).toContain(specPath)
      })
    })
  })

  describe('privileged channel', () => {
    beforeEach(function () {
      return t.setup('http://www.foobar.com:8080')
    })

    it('includes the privileged channel in the spec frame on the primary origin', async function () {
      const res = await t.rp('http://www.foobar.com:8080/__cypress/iframes/cypress/e2e/spec.cy.js')

      expect(res.statusCode).toBe(200)
      expect(res.body).toContain('add-verified-command')
    })

    it('omits the privileged channel from the spec frame on another origin', async function () {
      const res = await t.rp('http://www.other.com:8080/__cypress/iframes/cypress/e2e/spec.cy.js')

      expect(res.statusCode).toBe(200)
      expect(res.body).not.toContain('add-verified-command')
    })

    it('omits the privileged channel from a spec bridge for an origin the spec has not passed to cy.origin()', async function () {
      const res = await t.rp('http://www.other.com:8080/__cypress/spec-bridge-iframes')

      expect(res.statusCode).toBe(200)
      expect(res.body).toContain('cypress_cross_origin_runner.js')
      expect(res.body).not.toContain('add-verified-command')
    })
  })

  describe('privileged channel with the experimental driver', () => {
    beforeEach(function () {
      process.env.CYPRESS_INTERNAL_EXPERIMENTAL_DRIVER = '1'

      // the experimental driver requires baseUrl, which the server checks it can connect to
      vi.spyOn(ensureUrl, 'isListening').mockResolvedValue(undefined)

      return t.setup('http://www.foobar.com:8080', {
        config: {
          port: 2000,
          baseUrl: 'http://www.foobar.com:8080',
        },
      })
    })

    it('serves the runner app at the runner\'s origin', async function () {
      const res = await t.rp('http://cypress-runner.foobar.com:8080/__/')

      expect(res.statusCode).toBe(200)
      expect(res.body).not.toMatch(/This browser was not launched through Cypress\./)
      expect(res.body).toMatch(/window.__Cypress__ = true/)
    })

    it('includes the privileged channel in the spec frame on the runner\'s origin', async function () {
      const res = await t.rp('http://cypress-runner.foobar.com:8080/__cypress/iframes/cypress/e2e/spec.cy.js')

      expect(res.statusCode).toBe(200)
      expect(res.body).toContain('add-verified-command')
    })

    it('omits the privileged channel from the spec frame on another origin', async function () {
      const res = await t.rp('http://www.other.com:8080/__cypress/iframes/cypress/e2e/spec.cy.js')

      expect(res.statusCode).toBe(200)
      expect(res.body).not.toContain('add-verified-command')
    })
  })

  describe('GET /__cypress/runner/*', () => {
    beforeEach(function () {
      return t.setup('http://localhost:8443')
    })

    it('can get cypress_runner.js', function () {
      return t.rp('http://localhost:8443/__cypress/runner/cypress_runner.js')
      .then((res) => {
        expect(res.statusCode).toBe(200)

        expect(res.body).toMatch(/React/)
      })
    })

    it('can get cypress_runner.css', function () {
      return t.rp('http://localhost:8443/__cypress/runner/cypress_runner.css')
      .then((res) => {
        expect(res.statusCode).toBe(200)

        expect(res.body).toMatch(/\.reporter/)
      })
    })

    it('refuses a path that escapes the runner dist', function () {
      return t.rp(`http://localhost:8443/__cypress/runner/${traversalTo(repoPackageJson)}`)
      .then((res) => {
        expect(res.statusCode).toBe(403)
      })
    })
  })

  describe('GET /__cypress/assets/*', () => {
    beforeEach(function () {
      return t.setup('http://localhost:8443')
    })

    it('refuses a path that escapes the app dist', function () {
      return t.rp(`http://localhost:8443/__cypress/assets/${traversalTo(repoPackageJson)}`)
      .then((res) => {
        expect(res.statusCode).toBe(403)
      })
    })
  })

  describe('GET /__cypress/bundled/*', () => {
    beforeEach(function () {
      return t.setup('http://localhost:8443')
    })

    it('refuses a path that escapes the bundles folder', function () {
      return t.rp(`http://localhost:8443/__cypress/bundled/${traversalTo(repoPackageJson)}`)
      .then((res) => {
        expect(res.statusCode).toBe(403)
      })
    })
  })

  describe('GET /__cypress/automation', () => {
    beforeEach(function () {
      return t.setup('http://localhost:8443')
    })

    it('sends getLocalStorage', function () {
      return t.rp(`http://localhost:8443/__cypress/automation/getLocalStorage`)
      .then((res) => {
        expect(res.statusCode).toBe(200)

        expect(res.body).toMatch(/parent\.postMessage/)
        expect(res.body).toMatch(/localStorage/)
        expect(res.body).toMatch(/sessionStorage/)
      })
    })

    it('sends setLocalStorage', function () {
      return t.rp(`http://localhost:8443/__cypress/automation/setLocalStorage`)
      .then((res) => {
        expect(res.statusCode).toBe(200)

        expect(res.body).toMatch(/parent\.postMessage/)
        expect(res.body).toMatch(/set:storage/)
        expect(res.body).toMatch(/localStorage/)
        expect(res.body).toMatch(/sessionStorage/)
      })
    })
  })

  function pollUntilEventsIpcLoaded () {
    return new Promise((resolve) => {
      let i = 0

      const interval = setInterval(() => {
        if (ctx.lifecycleManager.isFullConfigReady) {
          clearInterval(interval)
          resolve()
        }

        i += 1

        if (i > 50) {
          throw new Error(dedent`
            setupNodeEvents and plugins did not complete after 10 seconds.
            There might be an endless loop or an uncaught exception that isn't bubbling up.`)
        }
      }, 200)
    })
  }

  // The route only preprocesses a project's specs and support file, and these
  // tests request fixture files outside their project's default specPattern.
  async function loadProjectWithSpecs (projectRoot, relativeSpecs) {
    await pollUntilEventsIpcLoaded()
    ctx.project.setSpecs(relativeSpecs.map((relative) => ({ absolute: path.join(projectRoot, relative), relative })))
  }

  describe('GET /__cypress/tests', () => {
    describe('ids with typescript', () => {
      beforeEach(function () {
        Fixtures.scaffold('ids')

        return t.setup({
          projectRoot: Fixtures.projectPath('ids'),
        })
      })

      it('processes foo.js spec', async function () {
        await loadProjectWithSpecs(Fixtures.projectPath('ids'), ['cypress/e2e/foo.js'])
        const res = await t.rp('http://localhost:2020/__cypress/tests?p=cypress/e2e/foo.js')

        expect(res.statusCode).toBe(200)
        expect(res.body).toMatch(sourceMapRegex)
        expect(res.body).toContain('foo.js')
      })

      it('processes dom.jsx spec', async function () {
        await loadProjectWithSpecs(Fixtures.projectPath('ids'), ['cypress/e2e/baz.js'])
        const res = await t.rp('http://localhost:2020/__cypress/tests?p=cypress/e2e/baz.js')

        expect(res.statusCode).toBe(200)
        expect(res.body).toMatch(sourceMapRegex)
        expect(res.body).toContain('React.createElement(')
      })

      it('processes spec into modern javascript', async function () {
        await loadProjectWithSpecs(Fixtures.projectPath('ids'), ['cypress/e2e/es6.js'])
        const res = await t.rp('http://localhost:2020/__cypress/tests?p=cypress/e2e/es6.js')

        expect(res.statusCode).toBe(200)
        // "modern" features should remain and not be transpiled into es5
        expect(res.body).toContain('const numbers')
        expect(res.body).toContain('[...numbers]')
        expect(res.body).toContain('async function')
        expect(res.body).toContain('await Promise')
      })

      it('serves error javascript file when the file is missing', async function () {
        await loadProjectWithSpecs(Fixtures.projectPath('ids'), ['does/not/exist.js'])
        const res = await t.rp('http://localhost:2020/__cypress/tests?p=does/not/exist.js')

        expect(res.statusCode).toBe(200)
        expect(res.body).toContain('Module not found')
        expect(res.body).toContain('Cypress.action("spec:script:error", {')
      })

      it('refuses a project file that is not a spec or the support file', async function () {
        await pollUntilEventsIpcLoaded()
        const res = await t.rp('http://localhost:2020/__cypress/tests?p=cypress.config.js')

        expect(res.statusCode).toBe(200)
        expect(res.body).toContain('Cypress.action("spec:script:error", {')
        expect(res.body).toContain('cypress.config.js is not a spec file or the support file of this project.')
        expect(res.body).not.toContain('module.exports')
      })

      it('refuses a path that escapes the project', async function () {
        await pollUntilEventsIpcLoaded()
        const res = await t.rp('http://localhost:2020/__cypress/tests?p=../e2e/cypress.config.js')

        expect(res.statusCode).toBe(200)
        expect(res.body).toContain('../e2e/cypress.config.js is not a spec file or the support file of this project.')
        expect(res.body).not.toContain('module.exports')
      })
    })

    describe('ids without typescript', () => {
      beforeEach(function () {
        Fixtures.scaffold('ids')

        vi.spyOn(resolve, 'typescript').mockImplementation(() => {
          return null
        })

        return t.setup({
          projectRoot: Fixtures.projectPath('ids'),
        })
      })

      it('processes foo.js spec', async function () {
        await loadProjectWithSpecs(Fixtures.projectPath('ids'), ['cypress/e2e/foo.js'])
        const res = await t.rp('http://localhost:2020/__cypress/tests?p=cypress/e2e/foo.js')

        expect(res.statusCode).toBe(200)
        expect(res.body).toMatch(sourceMapRegex)
        expect(res.body).toContain('foo.js')
      })

      it('processes dom.jsx spec', async function () {
        await loadProjectWithSpecs(Fixtures.projectPath('ids'), ['cypress/e2e/baz.js'])
        const res = await t.rp('http://localhost:2020/__cypress/tests?p=cypress/e2e/baz.js')

        expect(res.statusCode).toBe(200)
        expect(res.body).toMatch(sourceMapRegex)
        expect(res.body).toContain('React.createElement(')
      })

      it('serves error javascript file when the file is missing', async function () {
        await loadProjectWithSpecs(Fixtures.projectPath('ids'), ['does/not/exist.js'])
        const res = await t.rp('http://localhost:2020/__cypress/tests?p=does/not/exist.js')

        expect(res.statusCode).toBe(200)
        expect(res.body).toContain('Cypress.action("spec:script:error", {')
        expect(res.body).toContain('Module not found')
      })
    })

    describe('failures', () => {
      beforeEach(function () {
        Fixtures.scaffold('failures')

        return t.setup({
          projectRoot: Fixtures.projectPath('failures'),
          config: {
            supportFile: false,
          },
        })
      })

      it('serves error javascript file when there\'s a syntax error', async function () {
        await loadProjectWithSpecs(Fixtures.projectPath('failures'), ['cypress/e2e/syntax_error.js'])
        const res = await t.rp('http://localhost:2020/__cypress/tests?p=cypress/e2e/syntax_error.js')

        expect(res.statusCode).toBe(200)
        expect(res.body).toContain('Cypress.action("spec:script:error", {')
        expect(res.body).toContain('Unexpected token')
      })
    })

    describe('no-server', () => {
      beforeEach(function () {
        Fixtures.scaffold('no-server')

        return t.setup({
          projectRoot: Fixtures.projectPath('no-server'),
          config: {
            specPattern: 'my-tests/**/*',
            supportFile: 'helpers/includes.js',
          },
        })
      })

      it('processes my-tests/test1.js spec', async function () {
        await pollUntilEventsIpcLoaded()
        const res = await t.rp('http://localhost:2020/__cypress/tests?p=my-tests/test1.js')

        expect(res.statusCode).toBe(200)
        expect(res.body).toMatch(sourceMapRegex)
        expect(res.body).toContain(`expect('no-server')`)
      })

      it('processes helpers/includes.js supportFile', async function () {
        await pollUntilEventsIpcLoaded()
        const res = await t.rp('http://localhost:2020/__cypress/tests?p=helpers/includes.js')

        expect(res.statusCode).toBe(200)
        expect(res.body).toMatch(sourceMapRegex)
        expect(res.body).toContain(`console.log('includes')`)
      })
    })
  })

  describe('GET *', () => {
    describe('basic request', () => {
      beforeEach(function () {
        return t.setup('http://www.github.com')
      })

      it('basic 200 html response', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/')
        .reply(200, 'hello from bar!', {
          'Content-Type': 'text/html',
        })

        return t.rp({
          url: 'http://www.github.com/',
          headers: {
            'Cookie': '__cypress.initial=true',
            'Accept-Encoding': 'identity',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toContain('hello from bar!')
        })
      })
    })

    describe('basic request with correlation', () => {
      beforeEach(function () {
        return t.setup('http://www.github.com', undefined, undefined, true).then(() => {
          t.networkProxy.setPreRequestTimeout(2000)
        })
      })

      it('properly correlates when CDP failures come first', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/')
        .reply(200, 'hello from bar!', {
          'Content-Type': 'text/html',
        })

        t.networkProxy.addPendingBrowserPreRequest({
          requestId: '1',
          method: 'GET',
          url: 'http://www.github.com/',
        })

        t.networkProxy.removePendingBrowserPreRequest({
          requestId: '1',
        })

        const requestPromise = t.rp({
          url: 'http://www.github.com/',
          headers: {
            'Cookie': '__cypress.initial=true',
            'Accept-Encoding': 'identity',
          },
        })

        t.networkProxy.addPendingBrowserPreRequest({
          requestId: '1',
          method: 'GET',
          url: 'http://www.github.com/',
        })

        return requestPromise.then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toContain('hello from bar!')
        })
      }, 1500)

      it('properly correlates when proxy failure come first', function () {
        const followupPreRequestTimeout = 1000

        t.networkProxy.setPreRequestTimeout(50)

        nock(t.server.remoteStates.current().origin)
        .get('/')
        .delay(50)
        .once()
        .reply(200, 'hello from bar!', {
          'Content-Type': 'text/html',
        })

        t.rp({
          url: 'http://www.github.com/',
          headers: {
            'Cookie': '__cypress.initial=true',
            'Accept-Encoding': 'identity',
          },
          // Timeout needs to be less than the prerequest timeout + the nock delay
          timeout: 75,
        }).catch(() => {})

        // Wait 100 ms to make sure the request times out
        return Promise.delay(100).then(() => {
          t.networkProxy.setPreRequestTimeout(followupPreRequestTimeout)
          nock(t.server.remoteStates.current().origin)
          .get('/')
          .once()
          .reply(200, 'hello from baz!', {
            'Content-Type': 'text/html',
          })

          // This should not immediately correlate. If it does, then the next request will timeout
          t.networkProxy.addPendingBrowserPreRequest({
            requestId: '1',
            method: 'GET',
            url: 'http://www.github.com/',
          })

          const followupStart = Date.now()
          const followupRequestPromise = t.rp({
            url: 'http://www.github.com/',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })

          return followupRequestPromise.then((res) => {
            // If the followup hit the pre-request timeout, the proxy incorrectly correlated
            // with the stale pre-request from the first (timed-out) request.
            expect(Date.now() - followupStart, 'followup request hit the pre-request timeout').toBeLessThan(followupPreRequestTimeout)
            expect(res.statusCode).toBe(200)

            expect(res.body).toContain('hello from baz!')
          })
        })
      })

      it('properly correlates when request has | character', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/?foo=bar|baz')
        .reply(200, 'hello from bar!', {
          'Content-Type': 'text/html',
        })

        const requestPromise = t.rp({
          url: 'http://www.github.com/?foo=bar|baz',
          headers: {
            'Accept-Encoding': 'identity',
          },
        })

        t.networkProxy.addPendingBrowserPreRequest({
          requestId: '1',
          method: 'GET',
          url: 'http://www.github.com/?foo=bar|baz',
        })

        return requestPromise.then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toContain('hello from bar!')
        })
      }, 1500)

      it('properly correlates when request has | character with addPendingUrlWithoutPreRequest', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/?foo=bar|baz')
        .reply(200, 'hello from bar!', {
          'Content-Type': 'text/html',
        })

        const requestPromise = t.rp({
          url: 'http://www.github.com/?foo=bar|baz',
          headers: {
            'Accept-Encoding': 'identity',
          },
        })

        t.networkProxy.addPendingUrlWithoutPreRequest('http://www.github.com/?foo=bar|baz')

        return requestPromise.then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toContain('hello from bar!')
        })
      }, 1500)

      it('properly correlates when request has encoded | character', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/?foo=bar%7Cbaz')
        .reply(200, 'hello from bar!', {
          'Content-Type': 'text/html',
        })

        const requestPromise = t.rp({
          url: 'http://www.github.com/?foo=bar%7Cbaz',
          headers: {
            'Accept-Encoding': 'identity',
          },
        })

        t.networkProxy.addPendingBrowserPreRequest({
          requestId: '1',
          method: 'GET',
          url: 'http://www.github.com/?foo=bar%7Cbaz',
        })

        return requestPromise.then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toContain('hello from bar!')
        })
      }, 1500)

      it('properly correlates when request has encoded " " (space) character', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/?foo=bar%20baz')
        .reply(200, 'hello from bar!', {
          'Content-Type': 'text/html',
        })

        const requestPromise = t.rp({
          url: 'http://www.github.com/?foo=bar%20baz',
          headers: {
            'Accept-Encoding': 'identity',
          },
        })

        t.networkProxy.addPendingBrowserPreRequest({
          requestId: '1',
          method: 'GET',
          url: 'http://www.github.com/?foo=bar%20baz',
        })

        return requestPromise.then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toContain('hello from bar!')
        })
      }, 1500)

      it('properly correlates when request has encoded " character', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/?foo=bar%22')
        .reply(200, 'hello from bar!', {
          'Content-Type': 'text/html',
        })

        const requestPromise = t.rp({
          url: 'http://www.github.com/?foo=bar%22',
          headers: {
            'Accept-Encoding': 'identity',
          },
        })

        t.networkProxy.addPendingBrowserPreRequest({
          requestId: '1',
          method: 'GET',
          url: 'http://www.github.com/?foo=bar%22',
        })

        return requestPromise.then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toContain('hello from bar!')
        })
      }, 1500)

      it('handles malformed URIs', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/?foo=%A4')
        .reply(200, 'hello from bar!', {
          'Content-Type': 'text/html',
        })

        const requestPromise = t.rp({
          url: 'http://www.github.com/?foo=%A4',
          headers: {
            'Accept-Encoding': 'identity',
          },
        })

        t.networkProxy.addPendingBrowserPreRequest({
          requestId: '1',
          method: 'GET',
          url: 'http://www.github.com/?foo=%A4',
        })

        return requestPromise.then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toContain('hello from bar!')
        })
      }, 1500)
    })

    describe('gzip', () => {
      beforeEach(function () {
        return t.setup('http://www.github.com')
      })

      it('unzips, injects, and then rezips initial content (full injection)', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/gzip')
        .matchHeader('accept-encoding', 'gzip')
        .replyWithFile(200, Fixtures.path('server/gzip.html.gz'), {
          'Content-Type': 'text/html',
          'Content-Encoding': 'gzip',
        })

        return t.rp({
          url: 'http://www.github.com/gzip',
          gzip: true,
          headers: {
            'Cookie': '__cypress.initial=true',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)
          expect(res.body).toContain('window.Cypress=parent.Cypress')
          expect(res.body).toContain('gzip</html>')
        })
      })

      it('unzips, injects, and then rezips regular http content (partial injection)', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/gzip')
        .matchHeader('accept-encoding', 'gzip')
        .replyWithFile(200, Fixtures.path('server/gzip.html.gz'), {
          'Content-Type': 'text/html',
          'Content-Encoding': 'gzip',
        })

        return t.rp({
          url: 'http://www.github.com/gzip',
          gzip: true,
          headers: {
            'Cookie': '__cypress.initial=false',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toBe('<html> <head> <script type=\'text/javascript\'> </script> </head>gzip</html>')
        })
      })

      it('unzips, injects, and then rezips cross-origin http content (fullCrossOrigin injection)', function () {
        nock('http://www.cypress.io')
        .get('/gzip')
        .matchHeader('accept-encoding', 'gzip')
        .replyWithFile(200, Fixtures.path('server/gzip.html.gz'), {
          'Content-Type': 'text/html',
          'Content-Encoding': 'gzip',
        })

        return t.rp({
          url: 'http://www.cypress.io/gzip',
          gzip: true,
          headers: {
            'Cookie': '__cypress.initial=true',
            'x-cypress-is-aut-frame': getMetadataHeaderValue(),
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)
          expect(res.body).toContain('injection_cross_origin.js')
          expect(res.body).toContain('gzip</html>')
        })
      })

      it('does not inject on regular gzip\'d content', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/gzip')
        .matchHeader('accept-encoding', 'gzip')
        .replyWithFile(200, Fixtures.path('server/gzip.html.gz'), {
          'Content-Type': 'text/html',
          'Content-Encoding': 'gzip',
        })

        return t.rp({
          url: 'http://www.github.com/gzip',
          gzip: true,
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)
          expect(res.body).toBe('<html>gzip</html>')
        })
      })

      // https://github.com/cypress-io/cypress/issues/1746
      it('can ungzip utf-8 javascript and inject without corrupting it', function () {
        let js = ''

        const app = express()

        app.use(compression({ chunkSize: 64, threshold: 1 }))

        app.get('/', (req, res) => {
          res.setHeader('content-type', 'text/javascript; charset=UTF-8')
          res.setHeader('transfer-encoding', 'chunked')

          const write = (chunk) => {
            js += chunk

            return res.write(chunk)
          }

          // note - this is unintentionally invalid JS, just try executing it anywhere
          write('function ')
          _.times(100, () => {
            return write('😡😈'.repeat(10))
          })

          write(' () { }')

          return res.end()
        })

        const server = http.createServer(app)

        return Promise.fromCallback((cb) => {
          return server.listen(12345, () => cb(null))
        }).then(() => {
          return t.rp({
            url: 'http://localhost:12345',
            gzip: true,
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toStrictEqual(js)
          })
        }).finally(() => {
          return Promise.fromCallback((cb) => {
            return server.close(cb)
          })
        })
      })
    })

    describe('brotli', () => {
      const response = '<html>brotli</html>'
      const compressed = zlib.brotliCompressSync(Buffer.from(response, 'utf8'))

      beforeEach(function () {
        return t.setup('http://www.github.com')
      })

      it('decompresses, injects, and then recompresses initial content (full injection)', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/brotli')
        .matchHeader('accept-encoding', 'br')
        .reply(200, compressed, {
          'Content-Type': 'text/html',
          'Content-Encoding': 'br',
        })

        return t.rp({
          url: 'http://www.github.com/brotli',
          encoding: null,
          headers: {
            'Accept-Encoding': 'br',
            'Cookie': '__cypress.initial=true',
          },
        })
        .then((res) => {
          const body = Buffer.isBuffer(res.body) ? res.body : Buffer.from(res.body)
          const decompressed = zlib.brotliDecompressSync(body).toString('utf8')

          expect(res.statusCode).toBe(200)
          expect(res.headers['content-encoding']).toBe('br')
          expect(decompressed).toContain('window.Cypress=parent.Cypress')
          expect(decompressed).toContain('brotli</html>')
        })
      })

      it('decompresses, injects, and then recompresses regular http content (partial injection)', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/brotli')
        .matchHeader('accept-encoding', 'br')
        .reply(200, compressed, {
          'Content-Type': 'text/html',
          'Content-Encoding': 'br',
        })

        return t.rp({
          url: 'http://www.github.com/brotli',
          encoding: null,
          headers: {
            'Cookie': '__cypress.initial=false',
            'Accept-Encoding': 'br',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          },
        })
        .then((res) => {
          const body = Buffer.isBuffer(res.body) ? res.body : Buffer.from(res.body)
          const decompressed = zlib.brotliDecompressSync(body).toString('utf8')

          expect(res.statusCode).toBe(200)
          expect(res.headers['content-encoding']).toBe('br')
          expect(decompressed).toBe('<html> <head> <script type=\'text/javascript\'> </script> </head>brotli</html>')
        })
      })

      it('decompresses, injects, and then recompresses cross-origin http content (fullCrossOrigin injection)', function () {
        nock('http://www.cypress.io')
        .get('/brotli')
        .matchHeader('accept-encoding', 'br')
        .reply(200, compressed, {
          'Content-Type': 'text/html',
          'Content-Encoding': 'br',
        })

        return t.rp({
          url: 'http://www.cypress.io/brotli',
          encoding: null,
          headers: {
            'Accept-Encoding': 'br',
            'x-cypress-is-aut-frame': getMetadataHeaderValue(),
          },
        })
        .then((res) => {
          const body = Buffer.isBuffer(res.body) ? res.body : Buffer.from(res.body)
          const decompressed = zlib.brotliDecompressSync(body).toString('utf8')

          expect(res.statusCode).toBe(200)
          expect(res.headers['content-encoding']).toBe('br')
          expect(decompressed).toContain('injection_cross_origin.js')
          expect(decompressed).toContain('brotli</html>')
        })
      })

      it('does not inject on regular brotli\'d content', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/brotli')
        .matchHeader('accept-encoding', 'br')
        .reply(200, compressed, {
          'Content-Type': 'text/html',
          'Content-Encoding': 'br',
        })

        return t.rp({
          url: 'http://www.github.com/brotli',
          encoding: null,
          headers: {
            'Accept-Encoding': 'br',
          },
        })
        .then((res) => {
          const body = Buffer.isBuffer(res.body) ? res.body : Buffer.from(res.body)
          const decompressed = zlib.brotliDecompressSync(body).toString('utf8')

          expect(res.statusCode).toBe(200)
          expect(res.headers['content-encoding']).toBe('br')
          expect(decompressed).toBe('<html>brotli</html>')
        })
      })
    })

    describe('layered encoding', () => {
      beforeEach(function () {
        return t.setup('http://www.github.com')
      })

      it('decompresses, injects, and recompresses content-encoding "gzip, br" (full injection)', function () {
        const plaintext = '<html>layered-gzip-br</html>'
        const gzipThenBr = zlib.brotliCompressSync(zlib.gzipSync(Buffer.from(plaintext, 'utf8')))

        nock(t.server.remoteStates.current().origin)
        .get('/layered')
        .matchHeader('accept-encoding', 'gzip,br')
        .reply(200, gzipThenBr, {
          'Content-Type': 'text/html',
          'Content-Encoding': 'gzip, br',
        })

        return t.rp({
          url: 'http://www.github.com/layered',
          encoding: null,
          headers: {
            'Accept-Encoding': 'gzip, br',
            'Cookie': '__cypress.initial=true',
          },
        })
        .then((res) => {
          const body = Buffer.isBuffer(res.body) ? res.body : Buffer.from(res.body)
          const afterBr = zlib.brotliDecompressSync(body)
          const decompressed = zlib.gunzipSync(afterBr).toString('utf8')

          expect(res.statusCode).toBe(200)
          expect(res.headers['content-encoding']).toBe('gzip, br')
          expect(decompressed).toContain('window.Cypress=parent.Cypress')
          expect(decompressed).toContain('layered-gzip-br</html>')
        })
      })

      it('decompresses, injects, and recompresses content-encoding "br, gzip" (full injection)', function () {
        const plaintext = '<html>layered-br-gzip</html>'
        const brThenGzip = zlib.gzipSync(zlib.brotliCompressSync(Buffer.from(plaintext, 'utf8')))

        nock(t.server.remoteStates.current().origin)
        .get('/layered')
        .matchHeader('accept-encoding', 'br,gzip')
        .reply(200, brThenGzip, {
          'Content-Type': 'text/html',
          'Content-Encoding': 'br, gzip',
        })

        return t.rp({
          url: 'http://www.github.com/layered',
          encoding: null,
          headers: {
            'Accept-Encoding': 'br, gzip',
            'Cookie': '__cypress.initial=true',
          },
        })
        .then((res) => {
          const body = Buffer.isBuffer(res.body) ? res.body : Buffer.from(res.body)
          const afterGzip = zlib.gunzipSync(body)
          const decompressed = zlib.brotliDecompressSync(afterGzip).toString('utf8')

          expect(res.statusCode).toBe(200)
          expect(res.headers['content-encoding']).toBe('br, gzip')
          expect(decompressed).toContain('window.Cypress=parent.Cypress')
          expect(decompressed).toContain('layered-br-gzip</html>')
        })
      })

      it('does not inject on layered content (no initial cookie)', function () {
        const plaintext = '<html>layered-no-inject</html>'
        const gzipThenBr = zlib.brotliCompressSync(zlib.gzipSync(Buffer.from(plaintext, 'utf8')))

        nock(t.server.remoteStates.current().origin)
        .get('/layered')
        .matchHeader('accept-encoding', 'gzip,br')
        .reply(200, gzipThenBr, {
          'Content-Type': 'text/html',
          'Content-Encoding': 'gzip, br',
        })

        return t.rp({
          url: 'http://www.github.com/layered',
          encoding: null,
          headers: {
            'Accept-Encoding': 'gzip, br',
          },
        })
        .then((res) => {
          const body = Buffer.isBuffer(res.body) ? res.body : Buffer.from(res.body)
          const afterBr = zlib.brotliDecompressSync(body)
          const decompressed = zlib.gunzipSync(afterBr).toString('utf8')

          expect(res.statusCode).toBe(200)
          expect(res.headers['content-encoding']).toBe('gzip, br')
          expect(decompressed).toBe('<html>layered-no-inject</html>')
        })
      })
    })

    describe('accept-encoding', () => {
      beforeEach(function () {
        return t.setup('http://www.github.com')
      })

      it('strips unsupported deflate encoding', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/accept')
        .matchHeader('accept-encoding', 'gzip,br')
        .reply(200, '<html>accept</html>')

        return t.rp({
          url: 'http://www.github.com/accept',
          headers: {
            'accept-encoding': 'gzip,deflate,br',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toBe('<html>accept</html>')
        })
      })

      it('sets accept-encoding header to "identity" when nothing is supported', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/accept')
        .matchHeader('accept-encoding', 'identity')
        .reply(200, '<html>accept</html>')

        return t.rp({
          url: 'http://www.github.com/accept',
          gzip: true,
          headers: {
            'accept-encoding': 'foo,bar,baz',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toBe('<html>accept</html>')
        })
      })

      it('sets accept-encoding header to "gzip,identity" when no header is passed', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/accept')
        .matchHeader('accept-encoding', 'gzip,identity')
        .reply(200, '<html>accept</html>')

        return t.rp({
          url: 'http://www.github.com/accept',
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toBe('<html>accept</html>')
        })
      })
    })

    describe('304 Not Modified', () => {
      beforeEach(function () {
        return t.setup('http://localhost:8080')
      })

      it('sends back a 304', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/assets/app.js')
        .reply(304)

        return t.rp({
          url: 'http://localhost:8080/assets/app.js',
          headers: {
            'Cookie': '__cypress.initial=false',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(304)
        })
      })
    })

    describe('redirects', () => {
      beforeEach(function () {
        return t.setup('http://getbootstrap.com')
      })

      it('passes the location header through', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/foo')
        .reply(302, undefined, {
          'Location': '/',
        })
        .get('/')
        .reply(200, '<html></html', {
          'Content-Type': 'text/html',
        })

        return t.rp({
          url: 'http://getbootstrap.com/foo',
          headers: {
            'Cookie': '__cypress.initial=true',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(302)
          expect(res.headers['set-cookie']).toContain('__cypress.initial=true; Domain=getbootstrap.com; Path=/')

          expect(res.headers['location']).toBe('/')
        })
      })

      // this fixes improper url merge where we took query params
      // and added them needlessly
      it('doesnt redirect with query params or hashes which werent in location header', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/foo?bar=baz')
        .reply(302, undefined, {
          'Location': '/css',
        })

        return t.rp({
          url: 'http://getbootstrap.com/foo?bar=baz',
          headers: {
            'Cookie': '__cypress.initial=true',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(302)
          expect(res.headers['set-cookie']).toContain('__cypress.initial=true; Domain=getbootstrap.com; Path=/')

          expect(res.headers['location']).toBe('/css')
        })
      })

      it('does redirect with query params if location header includes them', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/foo?bar=baz')
        .reply(302, undefined, {
          'Location': '/css?q=search',
        })
        .get('/')
        .reply(200, '<html></html', {
          'Content-Type': 'text/html',
        })

        return t.rp({
          url: 'http://getbootstrap.com/foo?bar=baz',
          headers: {
            'Cookie': '__cypress.initial=true',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(302)
          expect(res.headers['set-cookie']).toContain('__cypress.initial=true; Domain=getbootstrap.com; Path=/')

          expect(res.headers['location']).toBe('/css?q=search')
        })
      })

      it('does redirect with query params to external domain if location header includes them', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/foo?bar=baz')
        .reply(302, undefined, {
          'Location': 'https://www.google.com/search?q=cypress',
        })
        .get('/')
        .reply(200, '<html></html', {
          'Content-Type': 'text/html',
        })

        return t.rp({
          url: 'http://getbootstrap.com/foo?bar=baz',
          headers: {
            'Cookie': '__cypress.initial=true',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(302)
          expect(res.headers['set-cookie']).toContain('__cypress.initial=true; Domain=getbootstrap.com; Path=/')

          expect(res.headers['location']).toBe('https://www.google.com/search?q=cypress')
        })
      })

      it('sets cookies and removes __cypress.initial when initial is originally false', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/css')
        .reply(302, undefined, {
          'Set-Cookie': 'foo=bar; Path=/',
          'Location': '/css/',
        })

        return t.rp({
          url: 'http://getbootstrap.com/css',
          headers: {
            'Cookie': '__cypress.initial=false',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(302)
          // since this is not a cypress cookie we do not set the domain
          expect(res.headers['set-cookie']).toStrictEqual(['foo=bar; Path=/'])

          expect(res.headers['location']).toBe('/css/')
        })
      })

      for (const code of [301, 302, 303, 307, 308]) {
        it(`handles direct for status code: ${code}`, function () {
          return t.setup('http://auth.example.com')
          .then(() => {
            nock(t.server.remoteStates.current().origin)
            .get('/login')
            .reply(code, undefined, {
              Location: 'http://app.example.com/users/1',
            })

            return t.rp({
              url: 'http://auth.example.com/login',
              headers: {
                'Cookie': '__cypress.initial=true',
              },
            })
            .then((res) => {
              expect(res.statusCode).toBe(code)

              expect(res.headers['set-cookie']).toContain('__cypress.initial=true; Domain=example.com; Path=/')
            })
          })
        })
      }
    })

    describe('error handling', () => {
      beforeEach(function () {
        return t.setup('http://www.github.com')
      })

      it('passes through status code + content', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/index.html')
        .reply(500, 'server error', {
          'Content-Type': 'text/html',
        })

        return t.rp({
          url: 'http://www.github.com/index.html',
          headers: {
            'Cookie': '__cypress.initial=true',
            'Accept-Encoding': 'identity',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(500)
          expect(res.body).toContain('server error')

          expect(String(res.headers['set-cookie'])).toMatch(/__cypress.initial=;/)
        })
      })

      it('sends back socket hang up on request errors which match origin', function () {
        nock('http://app.github.com')
        .get('/')
        .replyWithError('ECONNREFUSED')

        return t.rp({
          url: 'http://app.github.com/',
          headers: {
            'Accept': 'text/html, application/xhtml+xml, */*',
          },
        })
        .then(() => {
          throw new Error('should not reach')
        }).catch((err) => {
          expect(err.message).toBe('Error: socket hang up')
        })
      })

      it('sends back socket hang up on actual request errors', function () {
        return t.setup('http://localhost:64644')
        .then(() => {
          return t.rp({
            url: 'http://localhost:64644',
            headers: {
              'Accept': 'text/html, application/xhtml+xml, */*',
            },
          })
        }).then(() => {
          throw new Error('should not reach')
        }).catch((err) => {
          expect(err.message).toBe('Error: socket hang up')
        })
      })

      it('sends back socket hang up on http errors when no matching origin', function () {
        return t.rp({
          url: 'http://localhost:64644',
          headers: {
            'Accept': 'text/html, application/xhtml+xml, */*',
          },
        })
        .then(() => {
          throw new Error('should not reach')
        }).catch((err) => {
          expect(err.message).toBe('Error: socket hang up')
        })
      })

      it('sends back 401 when file server does not receive correct auth', function () {
        return t.setup('<root>', {
          config: {
            fileServerFolder: '/Users/bmann/Dev/projects',
          },
        })
        .then(() => {
          return rp(`http://localhost:${t.server._fileServer.port()}/foo/views/test/index.html`, {
            resolveWithFullResponse: true,
            simple: false,
          })
        }).then((res) => {
          expect(res.statusCode).toBe(401)
        })
      })

      it('sends back 404 when file does not exist locally', function () {
        return t.setup('<root>', {
          config: {
            fileServerFolder: '/Users/bmann/Dev/projects',
          },
        })
        .then(() => {
          return t.rp({
            url: `${t.proxy}/foo/views/test/index.html`,
            headers: {
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(404)
            expect(res.body).toContain('Cypress errored trying to serve this file from your system:')
            expect(res.body).toContain('/Users/bmann/Dev/projects/foo/views/test/index.html')
            expect(res.body).toContain('The file was not found.')
            expect(res.body).toContain('<html>\n<head> <script')
            expect(res.body).toContain('</script> </head> <body>')
          })
        })
      }) // should continue to inject

      it('does not inject on file server errors when origin does not match', function () {
        return t.setup('<root>', {
          config: {
            fileServerFolder: '/Users/bmann/Dev/projects',
          },
        })
        .then(() => {
          nock('http://www.github.com')
          .get('/index.html')
          .reply(500, 'server error', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.github.com/index.html',
            headers: {
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(500)

            expect(res.body).toBe('server error')
          })
        })
      })

      it('transparently proxies decoding gzip failures', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/index.html')
        .replyWithFile(200, Fixtures.path('server/gzip-bad.html.gz'), {
          'Content-Type': 'text/html',
          'Content-Encoding': 'gzip',
        })

        return t.rp({
          url: 'http://www.github.com/index.html',
          headers: {
            'Accept': 'text/html, application/xhtml+xml, */*',
          },
          gzip: true,
        })
        .then(() => {
          throw new Error('should not reach')
        }).catch((err) => {
          expect(err.error.code).toBe('ECONNRESET')
        })
      })
    })

    describe('headers', () => {
      beforeEach(function () {
        return t.setup('http://localhost:8080')
      })

      describe('when unload is true', () => {
        it('automatically redirects back to clientRoute', function () {
          return t.rp({
            url: 'http://localhost:8080/_',
            headers: {
              'Cookie': '__cypress.unload=true; __cypress.initial=true',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(302)

            expect(res.headers['location']).toBe('/__/')
          })
        })
      })

      describe('when initial is true', () => {
        it('sets back to false', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/app.html')
          .reply(200, 'OK', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://localhost:8080/app.html',
            headers: {
              'Cookie': '__cypress.initial=true',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(String(res.headers['set-cookie'])).toMatch(/initial=;/)
          })
        })
      })

      describe('when initial is false', () => {
        it('does not reset initial or remoteHost', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/app.html')
          .reply(200, 'OK', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://localhost:8080/app.html',
            headers: {
              'Cookie': '__cypress.initial=false',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            // there shouldnt be any cookies set here by us
            expect(res.headers['set-cookie']).toBeOneOf([null, undefined])
          })
        })
      })

      it('sends with Transfer-Encoding: chunked without Content-Length', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/login')
        .reply(200, Buffer.from('foo'), {
          'Content-Type': 'text/html',
        })

        return t.rp({
          url: 'http://localhost:8080/login',
          headers: {
            'Cookie': '__cypress.initial=true',
            'Accept-Encoding': 'identity',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)
          expect(res.body).toContain('foo')
          expect(res.headers['transfer-encoding']).toBe('chunked')

          expect(res.headers).not.toHaveProperty(['content-length'])
        })
      })

      it('does not have Content-Length', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/login')
        .reply(200, 'foo', {
          'Content-Type': 'text/html',
          'Content-Length': '123',
        })

        return t.rp({
          url: 'http://localhost:8080/login',
          headers: {
            'Cookie': '__cypress.initial=true',
            'Accept-Encoding': 'identity',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)
          expect(res.body).toContain('foo')
          expect(res.headers['transfer-encoding']).toBe('chunked')

          expect(res.headers).not.toHaveProperty(['content-length'])
        })
      })

      it('forwards cookies from incoming responses', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/login')
        .reply(200, 'OK', {
          'set-cookie': 'userId=123',
        })

        return t.rp({
          url: 'http://localhost:8080/login',
          headers: {
            'Cookie': '__cypress.initial=false',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(String(res.headers['set-cookie'])).toMatch(/userId=123/)
        })
      })

      it('appends to previous cookies from incoming responses', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/login')
        .reply(200, '<html></html>', {
          'set-cookie': 'userId=123; Path=/',
          'content-type': 'text/html',
        })

        return t.rp({
          url: 'http://localhost:8080/login',
          headers: {
            'Cookie': '__cypress.initial=true',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          const setCookie = res.headers['set-cookie']

          expect(setCookie[0]).toBe('userId=123; Path=/')

          expect(setCookie[1]).toBe('__cypress.initial=; Domain=localhost; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT')
        })
      })

      it('appends cookies on redirects', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/login')
        .reply(302, undefined, {
          'location': '/dashboard',
          'set-cookie': 'userId=123; Path=/',
        })

        return t.rp({
          url: 'http://localhost:8080/login',
          headers: {
            'Cookie': '__cypress.initial=true',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(302)

          expect(res.headers['location']).toBe('/dashboard')

          expect(res.headers['set-cookie']).toStrictEqual([
            'userId=123; Path=/',
            '__cypress.initial=true; Domain=localhost; Path=/',
          ])
        })
      })

      it('passes invalid cookies', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/invalid')
        .reply(200, 'OK', {
          'set-cookie': [
            'foo=bar; Path=/',
            '___utmvmXluIZsM=fidJKOsDSdm; path=/; Max-Age=900',
            '___utmvbXluIZsM=bZM\n    XtQOGalF: VtR; path=/; Max-Age=900',
          ],
        })

        return new Promise<void>((resolve, reject) => {
          http.get('http://localhost:8080/invalid', (res) => {
            try {
              expect(res.statusCode).toBe(200)

              expect(res.headers['set-cookie']).toStrictEqual([
                'foo=bar; Path=/',
                '___utmvmXluIZsM=fidJKOsDSdm; path=/; Max-Age=900',
                '___utmvbXluIZsM=bZM\n    XtQOGalF: VtR; path=/; Max-Age=900',
              ])

              resolve()
            } catch (err) {
              reject(err)
            }
          })
        })
      })

      it('forwards other headers from incoming responses', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/auth')
        .reply(200, 'OK', {
          'x-token': 'abc-123',
        })

        return t.rp({
          url: 'http://localhost:8080/auth',
          headers: {
            'Cookie': '__cypress.initial=true',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.headers['x-token']).toBe('abc-123')
        })
      })

      it('forwards headers to outgoing requests', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/bar')
        .matchHeader('x-custom', 'value')
        .reply(200, 'hello from bar!', {
          'Content-Type': 'text/html',
        })

        return t.rp({
          url: 'http://localhost:8080/bar',
          headers: {
            'Cookie': '__cypress.initial=true',
            'x-custom': 'value',
            'Accept-Encoding': 'identity',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toContain('hello from bar!')
        })
      })

      it('omits x-frame-options', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/bar')
        .reply(200, 'OK', {
          'Content-Type': 'text/html',
          'x-frame-options': 'SAMEORIGIN',
        })

        return t.rp('http://localhost:8080/bar')
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.headers).not.toHaveProperty(['x-frame-options'])
        })
      })

      it('omits content-security-policy by default', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/bar')
        .reply(200, 'OK', {
          'Content-Type': 'text/html',
          'content-security-policy': 'foobar;',
        })

        return t.rp({
          url: 'http://localhost:8080/bar',
          headers: {
            'Cookie': '__cypress.initial=false',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.headers).not.toHaveProperty(['content-security-policy'])
        })
      })

      it('omits content-security-policy-report-only by default', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/bar')
        .reply(200, 'OK', {
          'Content-Type': 'text/html',
          'content-security-policy-report-only': 'foobar;',
        })

        return t.rp({
          url: 'http://localhost:8080/bar',
          headers: {
            'Cookie': '__cypress.initial=false',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.headers).not.toHaveProperty(['content-security-policy-report-only'])
        })
      })

      it('omits document-domain from Feature-Policy header', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/bar')
        .reply(200, 'OK', {
          'Content-Type': 'text/html',
          'Feature-Policy': 'camera *; document-domain \'none\'; autoplay \'self\'',
        })

        return t.rp({
          url: 'http://localhost:8080/bar',
          headers: {
            'Cookie': '__cypress.initial=false',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)
          expect(res.headers['feature-policy']).toContain('camera *')
          expect(res.headers['feature-policy']).toContain('autoplay \'self\'')

          expect(res.headers['feature-policy']).not.toContain('document-domain \'none\'')
        })
      })

      it('does not modify host origin header', function () {
        return t.setup('http://foobar.com')
        .then(() => {
          nock(t.server.remoteStates.current().origin)
          .get('/css')
          .matchHeader('host', 'foobar.com')
          .reply(200)

          return t.rp({
            url: 'http://foobar.com/css',
            headers: {
              'Cookie': '__cypress.initial=false',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)
          })
        })
      })

      it('does not cache when initial response', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/')
        .reply(200, 'hello from bar!', {
          'Content-Type': 'text/html',
        })

        return t.rp({
          url: 'http://localhost:8080/',
          headers: {
            'Cookie': '__cypress.initial=true',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.headers['cache-control']).toBe('no-cache, no-store, must-revalidate')
        })
      })

      it('does cache requesting resource without injection', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/')
        .reply(200, 'hello from bar!', {
          'Content-Type': 'text/plain',
          'Cache-Control': 'max-age=86400',
        })

        return t.rp('http://localhost:8080/')
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.headers['cache-control']).toBe('max-age=86400')
        })
      })

      it('forwards origin header', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/foo')
        .matchHeader('host', 'localhost:8080')
        .matchHeader('origin', 'http://localhost:8080')
        .reply(200, '<html>origin</html>', {
          'Content-Type': 'text/html',
        })

        return t.rp({
          url: 'http://localhost:8080/foo',
          headers: {
            'Cookie': '__cypress.initial=false',
            'Origin': 'http://localhost:8080',
            'Accept': 'text/html, application/xhtml+xml, */*',
            'Accept-Encoding': 'identity',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)
          expect(res.body).toContain('origin')

          expect(res.body).not.toContain('Cypress')
        })
      })

      it('issue #222 - correctly sets http host headers', function () {
        const matches = (url, fn) => {
          return t.setup(url)
          .then(() => {
            t.server.onRequest(fn)

            return t.rp({
              url,
              headers: {
                'Accept-Encoding': 'identity',
              },
            })
          }).then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toBe('{}')
          })
        }

        return matches('http://localhost:8080/app.css', () => {
          return nock('http://localhost:8080')
          .matchHeader('host', 'localhost:8080')
          .get('/app.css')
          .reply(200, '{}', {
            'Content-Type': 'text/css',
          })
        }).then(() => {
          return matches('http://127.0.0.1/app.css', () => {
            return nock('http://127.0.0.1')
            .matchHeader('host', '127.0.0.1')
            .get('/app.css')
            .reply(200, '{}', {
              'Content-Type': 'text/css',
            })
          })
        }).then(() => {
          return matches('http://127.0.0.1:80/app2.css', () => {
            return nock('http://127.0.0.1:80')
            .matchHeader('host', '127.0.0.1')
            .get('/app2.css')
            .reply(200, '{}', {
              'Content-Type': 'text/css',
            })
          })
        }).then(() => {
          return matches('https://www.google.com:443/app.css', () => {
            return nock('https://www.google.com')
            .matchHeader('host', 'www.google.com')
            .get('/app.css')
            .reply(200, '{}', {
              'Content-Type': 'text/css',
            })
          })
        }).then(() => {
          return matches('https://www.apple.com/app.css', () => {
            return nock('https://www.apple.com')
            .matchHeader('host', 'www.apple.com')
            .get('/app.css')
            .reply(200, '{}', {
              'Content-Type': 'text/css',
            })
          })
        })
      })

      describe('CSP Header', () => {
        // With experimentalCspAllowList enabled, the proxy rewrites CSP headers on every response,
        // so `object-src 'none';script-src 'self';` comes back as `object-src 'none'; script-src 'self'`.
        // Fixtures use that form so tests can compare the whole header exactly.
        //
        // With `__cypress.initial=false`, Cypress injects only when both the response
        // Content-Type and the request's Accept header say HTML. Non-HTML tests send the HTML
        // Accept header too, so Content-Type alone decides whether a nonce is added.

        const expectCspWithNonce = (header, buildExpected) => {
          const match = /'nonce-([A-Za-z0-9+/]+={0,2})'/.exec(header)

          expect(match, `expected a nonce in CSP header "${header}"`).toEqual(expect.anything())
          expect(header).toBe(buildExpected(match?.[1]))
        }

        const cspHeaderWithNonceDirectives = `object-src 'none'; script-src-elem 'self'; script-src 'self' https://cdn.example.com; default-src 'self'`

        describe('provided', () => {
          describe('experimentalCspAllowList: false', () => {
            beforeEach(function () {
              return t.setup('http://localhost:8080', {
                config: {
                  experimentalCspAllowList: false,
                },
              })
            })

            it('strips all CSP headers for text/html content-type when "experimentalCspAllowList" is false', function () {
              nock(t.server.remoteStates.current().origin)
              .get('/bar')
              .reply(200, 'OK', {
                'Content-Type': 'text/html',
                'content-security-policy': cspHeaderWithNonceDirectives,
              })

              return t.rp({
                url: 'http://localhost:8080/bar',
                headers: {
                  'Cookie': '__cypress.initial=false',
                  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                },
              })
              .then((res) => {
                expect(res.statusCode).toBe(200)
                expect(res.headers).not.toHaveProperty(['content-security-policy'])
              })
            })
          })

          describe('experimentalCspAllowList: true', () => {
            beforeEach(function () {
              return t.setup('http://localhost:8080', {
                config: {
                  experimentalCspAllowList: true,
                },
              })
            })

            it('strips nonce directives and does not append a nonce to CSP header for text/html content-type', function () {
              nock(t.server.remoteStates.current().origin)
              .get('/bar')
              .reply(200, 'OK', {
                'Content-Type': 'text/html',
                'content-security-policy': cspHeaderWithNonceDirectives,
              })

              return t.rp({
                url: 'http://localhost:8080/bar',
                headers: {
                  'Cookie': '__cypress.initial=false',
                  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                },
              })
              .then((res) => {
                expect(res.statusCode).toBe(200)
                expect(res.headers['content-security-policy']).toBe(`object-src 'none'`)
              })
            })
          })

          describe('experimentalCspAllowList: ["script-src-elem", "script-src", "default-src"]', () => {
            beforeEach(function () {
              return t.setup('http://localhost:8080', {
                config: {
                  experimentalCspAllowList: ['script-src-elem', 'script-src', 'default-src'],
                },
              })
            })

            it('appends a nonce to existing CSP header directive "script-src-elem" for text/html content-type when in CSP header', function () {
              nock(t.server.remoteStates.current().origin)
              .get('/bar')
              .reply(200, 'OK', {
                'Content-Type': 'text/html',
                'content-security-policy': `object-src 'none'; script-src-elem 'self' https://cdn.example.com`,
              })

              return t.rp({
                url: 'http://localhost:8080/bar',
                headers: {
                  'Cookie': '__cypress.initial=false',
                  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                },
              })
              .then((res) => {
                expect(res.statusCode).toBe(200)
                expectCspWithNonce(res.headers['content-security-policy'], (nonce) => `object-src 'none'; script-src-elem 'self' https://cdn.example.com 'nonce-${nonce}'`)
              })
            })

            it('appends a nonce to existing CSP header directive "script-src" for text/html content-type when in CSP header', function () {
              nock(t.server.remoteStates.current().origin)
              .get('/bar')
              .reply(200, 'OK', {
                'Content-Type': 'text/html',
                'content-security-policy': `object-src 'none'; script-src 'self' https://cdn.example.com`,
              })

              return t.rp({
                url: 'http://localhost:8080/bar',
                headers: {
                  'Cookie': '__cypress.initial=false',
                  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                },
              })
              .then((res) => {
                expect(res.statusCode).toBe(200)
                expectCspWithNonce(res.headers['content-security-policy'], (nonce) => `object-src 'none'; script-src 'self' https://cdn.example.com 'nonce-${nonce}'`)
              })
            })

            it('appends a nonce to existing CSP header directive "default-src" for text/html content-type when in CSP header', function () {
              nock(t.server.remoteStates.current().origin)
              .get('/bar')
              .reply(200, 'OK', {
                'Content-Type': 'text/html',
                'content-security-policy': `object-src 'none'; default-src 'self'`,
              })

              return t.rp({
                url: 'http://localhost:8080/bar',
                headers: {
                  'Cookie': '__cypress.initial=false',
                  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                },
              })
              .then((res) => {
                expect(res.statusCode).toBe(200)
                expectCspWithNonce(res.headers['content-security-policy'], (nonce) => `object-src 'none'; default-src 'self' 'nonce-${nonce}'`)
              })
            })

            it('appends a nonce to both CSP header directive "script-src" and "default-src" for text/html content-type when in CSP header when both exist', function () {
              nock(t.server.remoteStates.current().origin)
              .get('/bar')
              .reply(200, 'OK', {
                'Content-Type': 'text/html',
                'content-security-policy': `object-src 'none'; script-src 'self' https://cdn.example.com; default-src 'self'`,
              })

              return t.rp({
                url: 'http://localhost:8080/bar',
                headers: {
                  'Cookie': '__cypress.initial=false',
                  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                },
              })
              .then((res) => {
                expect(res.statusCode).toBe(200)
                expectCspWithNonce(res.headers['content-security-policy'], (nonce) => `object-src 'none'; script-src 'self' https://cdn.example.com 'nonce-${nonce}'; default-src 'self' 'nonce-${nonce}'`)
              })
            })

            it('appends a nonce to all valid CSP header directives for text/html content-type when in CSP header', function () {
              nock(t.server.remoteStates.current().origin)
              .get('/bar')
              .reply(200, 'OK', {
                'Content-Type': 'text/html',
                'content-security-policy': cspHeaderWithNonceDirectives,
              })

              return t.rp({
                url: 'http://localhost:8080/bar',
                headers: {
                  'Cookie': '__cypress.initial=false',
                  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                },
              })
              .then((res) => {
                expect(res.statusCode).toBe(200)
                expectCspWithNonce(res.headers['content-security-policy'], (nonce) => `object-src 'none'; script-src-elem 'self' 'nonce-${nonce}'; script-src 'self' https://cdn.example.com 'nonce-${nonce}'; default-src 'self' 'nonce-${nonce}'`)
              })
            })

            it('does not modify original CSP header for text/html content-type when no nonce directive exists', function () {
              nock(t.server.remoteStates.current().origin)
              .get('/bar')
              .reply(200, 'OK', {
                'Content-Type': 'text/html',
                'content-security-policy': `object-src 'none'; base-uri 'self'`,
              })

              return t.rp({
                url: 'http://localhost:8080/bar',
                headers: {
                  'Cookie': '__cypress.initial=false',
                  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                },
              })
              .then((res) => {
                expect(res.statusCode).toBe(200)
                expect(res.headers['content-security-policy']).toBe(`object-src 'none'; base-uri 'self'`)
              })
            })

            it('appends a nonce to a CSP header that ends in ";" for text/html content-type', function () {
              nock(t.server.remoteStates.current().origin)
              .get('/bar')
              .reply(200, 'OK', {
                'Content-Type': 'text/html',
                'content-security-policy': `object-src 'none'; script-src 'self' https://cdn.example.com;`,
              })

              return t.rp({
                url: 'http://localhost:8080/bar',
                headers: {
                  'Cookie': '__cypress.initial=false',
                  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                },
              })
              .then((res) => {
                expect(res.statusCode).toBe(200)
                expectCspWithNonce(res.headers['content-security-policy'], (nonce) => `object-src 'none'; script-src 'self' https://cdn.example.com 'nonce-${nonce}'`)
              })
            })

            it('does not remove or append a nonce to original CSP header if request is not for html', function () {
              nock(t.server.remoteStates.current().origin)
              .get('/bar')
              .reply(200, 'OK', {
                'Content-Type': 'application/json',
                'content-security-policy': cspHeaderWithNonceDirectives,
              })

              return t.rp({
                url: 'http://localhost:8080/bar',
                headers: {
                  'Cookie': '__cypress.initial=false',
                  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                },
              })
              .then((res) => {
                expect(res.statusCode).toBe(200)
                expect(res.headers['content-security-policy']).toBe(cspHeaderWithNonceDirectives)
              })
            })

            // The following directives are not supported by Cypress and should be stripped
            unsupportedCSPDirectives.forEach((directive) => {
              const headerValue = `${directive} 'none'`

              it(`removes the "${directive}" CSP directive for text/html content-type`, function () {
                nock(t.server.remoteStates.current().origin)
                .get('/bar')
                .reply(200, 'OK', {
                  'Content-Type': 'text/html',
                  'content-security-policy': `object-src 'none'; ${headerValue}; base-uri 'self'`,
                })

                return t.rp({
                  url: 'http://localhost:8080/bar',
                  headers: {
                    'Cookie': '__cypress.initial=false',
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                  },
                })
                .then((res) => {
                  expect(res.statusCode).toBe(200)
                  expect(res.headers['content-security-policy']).toBe(`object-src 'none'; base-uri 'self'`)
                })
              })
            })
          })

          nonceDirectives.forEach((directive) => {
            describe(`experimentalCspAllowList: ["${directive}"]`, () => {
              const allowedPolicy = cspHeaderWithNonceDirectives.split('; ').find((policy) => policy.startsWith(`${directive} `))

              beforeEach(function () {
                return t.setup('http://localhost:8080', {
                  config: {
                    experimentalCspAllowList: [directive],
                  },
                })
              })

              it(`appends a nonce to "${directive}" and strips the other nonce directives for text/html content-type`, function () {
                nock(t.server.remoteStates.current().origin)
                .get('/bar')
                .reply(200, 'OK', {
                  'Content-Type': 'text/html',
                  'content-security-policy': cspHeaderWithNonceDirectives,
                })

                return t.rp({
                  url: 'http://localhost:8080/bar',
                  headers: {
                    'Cookie': '__cypress.initial=false',
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                  },
                })
                .then((res) => {
                  expect(res.statusCode).toBe(200)
                  expectCspWithNonce(res.headers['content-security-policy'], (nonce) => `object-src 'none'; ${allowedPolicy} 'nonce-${nonce}'`)
                })
              })
            })
          })
        })

        describe('not provided', () => {
          it('does not append a nonce to CSP header for text/html content-type', function () {
            nock(t.server.remoteStates.current().origin)
            .get('/bar')
            .reply(200, 'OK', {
              'Content-Type': 'text/html',
            })

            return t.rp({
              url: 'http://localhost:8080/bar',
              headers: {
                'Cookie': '__cypress.initial=false',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              },
            })
            .then((res) => {
              expect(res.statusCode).toBe(200)
              expect(res.headers).not.toHaveProperty(['content-security-policy'])
            })
          })

          it('does not add a CSP header if request is not for html', function () {
            nock(t.server.remoteStates.current().origin)
            .get('/bar')
            .reply(200, 'OK', {
              'Content-Type': 'application/json',
            })

            return t.rp({
              url: 'http://localhost:8080/bar',
              headers: {
                'Cookie': '__cypress.initial=false',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              },
            })
            .then((res) => {
              expect(res.statusCode).toBe(200)
              expect(res.headers).not.toHaveProperty(['content-security-policy'])
            })
          })
        })
      })

      describe('authorization', () => {
        it('attaches auth headers when matches origin', function () {
          const username = 'u'
          const password = 'p'

          const base64 = Buffer.from(`${username}:${password}`).toString('base64')

          t.server.remoteStates.set('http://localhost:8080', {
            auth: {
              username,
              password,
            },
          })

          nock('http://localhost:8080')
          .get('/index')
          .matchHeader('authorization', `Basic ${base64}`)
          .reply(200, '')

          return t.rp('http://localhost:8080/index')
          .then((res) => {
            expect(res.statusCode).toBe(200)
          })
        })

        it('does not attach auth headers when not matching origin', function () {
          nock('http://localhost:8080', {
            badheaders: ['authorization'],
          })
          .get('/index')
          .reply(200, '')

          return t.rp('http://localhost:8080/index')
          .then((res) => {
            expect(res.statusCode).toBe(200)
          })
        })

        it('does not modify existing auth headers when matching origin', function () {
          const existing = 'Basic asdf'

          t.server.remoteStates.set('http://localhost:8080', {
            auth: {
              username: 'u',
              password: 'p',
            },
          })

          nock('http://localhost:8080')
          .get('/index')
          .matchHeader('authorization', existing)
          .reply(200, '')

          return t.rp({
            url: 'http://localhost:8080/index',
            headers: {
              'Authorization': existing,
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)
          })
        })

        // https://github.com/cypress-io/cypress/issues/4267
        it(`doesn't attach auth headers to a diff protection space on the same origin`, function () {
          return t.setup('http://beta.something.com')
          .then(() => {
            const username = 'u'
            const password = 'p'

            const base64 = Buffer.from(`${username}:${password}`).toString('base64')

            t.server.remoteStates.set('http://beta.something.com', {
              auth: {
                username,
                password,
              },
            })

            nock(/.*\.something.com/)
            .get('/index')
            .matchHeader('authorization', `Basic ${base64}`)
            .reply(200, '')
            .get('/index')
            .matchHeader('authorization', _.isUndefined)
            .reply(200, '')

            return t.rp('http://beta.something.com/index')
            .then((res) => {
              expect(res.statusCode).toBe(200)

              return t.rp('http://cdn.something.com/index')
            }).then((res) => {
              expect(res.statusCode).toBe(200)
            })
          })
        })
      })
    })

    describe('images', () => {
      beforeEach(() => {
        return Fixtures.scaffold()
      })

      it('passes the bytes through without injection on http servers', function () {
        const image = Fixtures.projectPath('e2e/static/javascript-logo.png')

        return Promise.all([
          fs.statAsync(image).then((stats) => stats?.size),
          fs.readFileAsync(image, 'utf8'),
          t.setup('http://localhost:8881'),
        ])
        .spread((size, bytes, setup) => {
          nock(t.server.remoteStates.current().origin)
          .get('/javascript-logo.png')
          .replyWithFile(200, image, {
            'Content-Type': 'image/png',
          })

          return t.rp({
            url: 'http://localhost:8881/javascript-logo.png',
            headers: {
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).not.toContain('<script')

            expect(res.body).toBe(bytes)
          })
        })
      })

      it('passes the bytes through without injection on http servers with gzip', function () {
        const image = Fixtures.projectPath('e2e/static/javascript-logo.png')
        const zipped = Fixtures.projectPath('e2e/static/javascript-logo.png.gz')

        return Promise.all([
          fs.statAsync(image).then((stats) => stats?.size),
          fs.readFileAsync(image, 'utf8'),
          t.setup('http://localhost:8881'),
        ])
        .spread((size, bytes, setup) => {
          nock(t.server.remoteStates.current().origin)
          .get('/javascript-logo.png')
          .replyWithFile(200, zipped, {
            'Content-Type': 'image/png',
            'Content-Encoding': 'gzip',
          })

          return t.rp({
            url: 'http://localhost:8881/javascript-logo.png',
            gzip: true,
            headers: {
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).not.toContain('<script')

            expect(res.body).toBe(bytes)
          })
        })
      })
    })

    describe('woff', () => {
      beforeEach(() => {
        return Fixtures.scaffold()
      })

      it('passes the bytes through without injection', function () {
        const font = Fixtures.projectPath('e2e/static/FiraSans-Regular.woff')

        return Promise.all([
          fs.statAsync(font).then((stats) => stats?.size),
          fs.readFileAsync(font, 'utf8'),
          t.setup('http://localhost:8881'),
        ])
        .spread((size, bytes, setup) => {
          nock(t.server.remoteStates.current().origin)
          .get('/font.woff')
          .replyWithFile(200, font, {
            'Content-Type': 'application/font-woff; charset=utf-8',
          })

          return t.rp({
            url: 'http://localhost:8881/font.woff',
            headers: {
              'Accept': '*/*',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).not.toContain('<script')

            expect(res.body).toBe(bytes)
          })
        })
      })
    })

    describe('svg', () => {
      beforeEach(function () {
        return t.setup('http://www.google.com')
      })

      it('rewrites <svg> without hanging', function () {
        // if this test finishes without timing out we know its all good
        const contents = removeWhitespace(Fixtures.get('server/err_response.html'))

        nock(t.server.remoteStates.current().origin)
        .get('/bar')
        .reply(200, contents, {
          'Content-Type': 'text/html; charset=utf-8',
        })

        return t.rp({
          url: 'http://www.google.com/bar',
          headers: {
            'Cookie': '__cypress.initial=true',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)
        })
      })
    })

    describe('content injection', () => {
      describe('without config.injectDocumentDomain enabled', function () {
        beforeEach(function () {
          return t.setup('http://www.cypress.io')
        })

        it('injects when head has attributes', async function () {
          nock(t.server.remoteStates.current().origin)
          .get('/bar')
          .reply(200, '<html> <head prefix="og: foo"> <meta name="foo" content="bar"> </head> <body>hello from bar!</body> </html>', {
            'Content-Type': 'text/html',
          })

          const injection = await getRunnerInjectionContents()
          const contents = removeWhitespace(Fixtures.get('server/expected_head_inject.html').replace('{{injection}}', injection))
          const res = await t.rp({
            url: 'http://www.cypress.io/bar',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })
          const body = cleanResponseBody(res.body)

          expect(res.statusCode).toBe(200)
          expect(body).toBe(contents)
        })

        it('injects even when head tag is missing', async function () {
          nock(t.server.remoteStates.current().origin)
          .get('/bar')
          .reply(200, '<html> <body>hello from bar!</body> </html>', {
            'Content-Type': 'text/html',
          })

          const injection = await getRunnerInjectionContents()
          const contents = removeWhitespace(Fixtures.get('server/expected_no_head_tag_inject.html').replace('{{injection}}', injection))

          const res = await t.rp({
            url: 'http://www.cypress.io/bar',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })
          const body = cleanResponseBody(res.body)

          expect(res.statusCode).toBe(200)
          expect(body).toBe(contents)
        })

        it('injects when head is capitalized', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/bar')
          .reply(200, '<HTML> <HEAD>hello from bar!</HEAD> </HTML>', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.cypress.io/bar',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toContain('<HTML> <HEAD>')
            expect(res.body).toContain('Cypress=parent.Cypress')
          })
        })

        it('injects when head missing but has <header>', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/bar')
          .reply(200, '<html> <body><nav>some nav</nav><header>header</header></body> </html>', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.cypress.io/bar',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toContain('<html> <head>')
            expect(res.body).toContain('Cypress=parent.Cypress')
            expect(res.body).toContain('</head> <body><nav>some nav</nav><header>header</header></body> </html>')
          })
        })

        it('injects when body is capitalized', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/bar')
          .reply(200, '<HTML> <BODY>hello from bar!</BODY> </HTML>', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.cypress.io/bar',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toContain('Cypress=parent.Cypress')
            expect(res.body).toContain('</script> </head> <BODY>hello from bar!</BODY> </HTML>')
          })
        })

        it('injects when both head + body are missing', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/bar')
          .reply(200, '<HTML>hello from bar!</HTML>', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.cypress.io/bar',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toContain('Cypress=parent.Cypress')
            expect(res.body).toContain('<HTML> <head> <script')

            expect(res.body).toContain('</head>hello from bar!</HTML>')
          })
        })

        it('injects even when html + head + body are missing', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/bar')
          .reply(200, '<div>hello from bar!</div>', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.cypress.io/bar',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toContain('<head>')
            expect(res.body).toContain('Cypress=parent.Cypress')

            expect(res.body).toContain('</head><div>hello from bar!</div>')
          })
        })

        it('injects after DOCTYPE declaration when no other content', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/bar')
          .reply(200, '<!DOCTYPE>', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.cypress.io/bar',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toContain('<!DOCTYPE><head> <script')
            expect(res.body).toContain('Cypress=parent.Cypress')
          })
        })

        it('injects content after following redirect', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/bar')
          .reply(302, undefined, {
            // redirect us to google.com!
            'Location': 'http://www.cypress.io/foo',
          })

          nock(t.server.remoteStates.current().origin)
          .get('/foo')
          .reply(200, '<html> <head prefix="og: foo"> <title>foo</title> </head> <body>hello from bar!</body> </html>', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.cypress.io/bar',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(302)
            expect(res.headers['location']).toBe('http://www.cypress.io/foo')
            expect(String(res.headers['set-cookie'])).toMatch(/initial=true/)

            return t.rp({
              url: res.headers['location'],
              headers: {
                'Accept-Encoding': 'identity',
              },
            })
            .then((res) => {
              expect(res.statusCode).toBe(200)
              expect(String(res.headers['set-cookie'])).toMatch(/initial=;/)

              expect(res.body).toContain('parent.Cypress')
            })
          })
        })

        it('injects performantly on a huge amount of elements over http', function () {
          Fixtures.scaffold()

          nock(t.server.remoteStates.current().origin)
          .get('/elements.html')
          .replyWithFile(200, Fixtures.projectPath('e2e/elements.html'), {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.cypress.io/elements.html',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toContain('Cypress=parent.Cypress')
          })
        })

        it('injects performantly on a huge amount of elements over file', function () {
          Fixtures.scaffold()

          return t.setup('/index.html', {
            projectRoot: Fixtures.projectPath('e2e'),
          })
          .then(() => {
            return t.rp({
              url: `${t.proxy}/elements.html`,
              headers: {
                'Cookie': '__cypress.initial=true',
                'Accept-Encoding': 'identity',
              },
            })
            .then((res) => {
              expect(res.statusCode).toBe(200)

              expect(res.body).toContain('Cypress=parent.Cypress')
            })
          })
        })

        it('does not inject when not initial and not html', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/bar')
          .reply(200, '<html><head></head></html>', {
            'Content-Type': 'text/plain',
          })

          return t.rp({
            url: 'http://www.cypress.io/bar',
            headers: {
              'Cookie': '__cypress.initial=false',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).not.toContain('Cypress=parent.Cypress')
          })
        })

        it('injects into https server', async function () {
          await t.setup('https://localhost:8443')

          const injection = await getRunnerInjectionContents()
          const contents = removeWhitespace(Fixtures.get('server/expected_https_inject.html').replace('{{injection}}', injection))
          const res = await t.rp({
            url: 'https://localhost:8443/',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })
          const body = cleanResponseBody(res.body)

          expect(res.statusCode).toBe(200)
          expect(body).toBe(contents)
        })

        it('injects into https://www.google.com', function () {
          return t.setup('https://www.google.com')
          .then(() => {
            t.server.onRequest((req, res) => {
              return nock('https://www.google.com')
              .get('/')
              .reply(200, '<html><head></head><body>google</body></html>', {
                'Content-Type': 'text/html',
              })
            })

            return t.rp({
              url: 'https://www.google.com/',
              headers: {
                'Cookie': '__cypress.initial=true',
                'Accept-Encoding': 'identity',
              },
            })
            .then((res) => {
              expect(res.statusCode).toBe(200)

              expect(res.body).toContain('parent.Cypress')
            })
          })
        })

        it('injects even on 5xx responses', function () {
          return t.setup('https://www.cypress.io')
          .then(() => {
            t.server.onRequest((req, res) => {
              return nock('https://www.cypress.io')
              .get('/')
              .reply(500, '<html><head></head><body>google</body></html>', {
                'Content-Type': 'text/html',
              })
            })

            return t.rp({
              url: 'https://www.cypress.io/',
              headers: {
                'Accept': 'text/html, application/xhtml+xml, */*',
                'Accept-Encoding': 'identity',
              },
            })
            .then((res) => {
              expect(res.statusCode).toBe(500)

              expect(res.body).toContain('<html><head> <script type=\'text/javascript\'>')
            })
          })
        })

        it('works with host swapping', async function () {
          await t.setup('https://www.foobar.com:8443')
          evilDns.add('*.foobar.com', '127.0.0.1')

          const injection = await getRunnerInjectionContents()
          const contents = removeWhitespace(Fixtures.get('server/expected_https_inject.html').replace('{{injection}}', injection))
          const res = await t.rp({
            url: 'https://www.foobar.com:8443/index.html',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })
          const body = cleanResponseBody(res.body)

          expect(res.statusCode).toBe(200)
          expect(body).toBe(contents.replace('localhost', 'foobar.com'))
        })
      })

      describe('with config.injectDocumentDomain enabled', function () {
        const config = {
          injectDocumentDomain: true,
          testingType: 'e2e',
        }
        const superdomain = 'cypress.io'
        const origin = 'http://www.cypress.io'

        beforeEach(function () {
          return t.setup(origin, {
            config,
          })
        })

        it('injects superdomain even when head tag is missing', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/bar')
          .reply(200, '<html> <body>hello from bar!</body> </html>', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: `${origin}/bar`,
            headers: {
              'Cookie': '__cypress.initial=false',
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toContain(`document.domain = "${superdomain}"`)
          })
        })

        it('continues to inject on the same https superdomain but different subdomain', async function () {
          await t.setup('https://www.foobar.com:8443', { config })
          evilDns.add('*.foobar.com', '127.0.0.1')

          const injection = await getRunnerInjectionContents()
          const contents = removeWhitespace(Fixtures.get('server/expected_https_inject_document_domain.html').replace('{{injection}}', injection))
          const res = await t.rp({
            url: 'https://docs.foobar.com:8443/index.html',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })
          const body = cleanResponseBody(res.body)

          expect(res.statusCode).toBe(200)
          expect(body).toBe(contents.replace('localhost', 'foobar.com'))
        })

        it('injects document.domain on https requests to same superdomain but different subdomain', function () {
          return t.setup('https://www.foobar.com:8443', { config })
          .then(() => {
            evilDns.add('*.foobar.com', '127.0.0.1')

            return t.rp({
              url: 'https://docs.foobar.com:8443/index.html',
              headers: {
                'Cookie': '__cypress.initial=false',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Encoding': 'identity',
              },
            })
            .then((res) => {
              expect(res.statusCode).toBe(200)

              const body = cleanResponseBody(res.body)

              expect(body).toBe('<html><head> <script type=\'text/javascript\'> document.domain = "foobar.com"; </script></head><body>https server</body></html>')
            })
          })
        })

        it('injects document.domain on other http requests', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/iframe')
          .reply(200, '<html><head></head></html>', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.cypress.io/iframe',
            headers: {
              'Cookie': '__cypress.initial=false',
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            const body = cleanResponseBody(res.body)

            expect(body).toBe('<html><head> <script type=\'text/javascript\'> document.domain = "cypress.io"; </script></head></html>')
          })
        })

        it('does not inject document.domain on matching super domains but different subdomain - when the domain is set to strict same origin (google)', function () {
          nock('http://www.google.com')
          .get('/iframe')
          .reply(200, '<html><head></head></html>', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.google.com/iframe',
            headers: {
              'Cookie': '__cypress.initial=false',
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            const body = cleanResponseBody(res.body)

            expect(body).toBe('<html><head></head></html>')
          })
        })

        it('injects document.domain on AUT iframe requests that do not match current superDomain', function () {
          nock('http://www.foobar.com')
          .get('/')
          .reply(200, '<html><head></head><body>hi</body></html>', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.foobar.com',
            headers: {
              'Cookie': '__cypress.initial=false',
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'X-Cypress-Is-AUT-Frame': getMetadataHeaderValue(),
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            const body = cleanResponseBody(res.body)

            expect(body).toContain(`<html><head> <script type='text/javascript'> document.domain = "foobar.com";`)
          })
        })

        it('does not inject document.domain on non http requests', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/json')
          .reply(200, {
            foo: '<html><head></head></html>',
          })

          return t.rp({
            url: 'http://www.cypress.io/json',
            json: true,
            headers: {
              'Cookie': '__cypress.initial=false',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toStrictEqual({ foo: '<html><head></head></html>' })
          })
        })

        it('does not inject document.domain on http requests which do not match current superDomain and are not the AUT iframe', function () {
          nock('http://www.foobar.com')
          .get('/')
          .reply(200, '<html><head></head><body>hi</body></html>', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.foobar.com',
            headers: {
              'Cookie': '__cypress.initial=false',
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toBe('<html><head></head><body>hi</body></html>')
          })
        })

        it('does not inject anything when not text/html response content-type even when __cypress.initial=true', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/json')
          .reply(200, { foo: 'bar' })

          return t.rp({
            url: 'http://www.cypress.io/json',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept': 'application/json',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)
            expect(res.body).toBe(JSON.stringify({ foo: 'bar' }))

            // it should not be telling us to turn this off either
            expect(String(res.headers['set-cookie'])).not.toMatch(/initial/)
          })
        })

        it('does not inject into x-requested-with request headers', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/iframe')
          .reply(200, '<html><head></head></html>', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.cypress.io/iframe',
            headers: {
              'Cookie': '__cypress.initial=false',
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'Accept-Encoding': 'identity',
              'X-Requested-With': 'XMLHttpRequest',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            const body = cleanResponseBody(res.body)

            expect(body).toBe('<html><head></head></html>')
          })
        })

        describe('content injection', () => {
          beforeEach(function () {
            return t.setup('http://www.foo.com', { config })
          })

          it('injects document.domain on matching super domains but different subdomain - non google domain', function () {
            nock('http://mail.foo.com')
            .get('/iframe')
            .reply(200, '<html><head></head></html>', {
              'Content-Type': 'text/html',
            })

            return t.rp({
              url: 'http://mail.foo.com/iframe',
              headers: {
                'Cookie': '__cypress.initial=false',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Encoding': 'identity',
              },
            })
            .then((res) => {
              expect(res.statusCode).toBe(200)

              const body = cleanResponseBody(res.body)

              expect(body).toBe('<html><head> <script type=\'text/javascript\'> document.domain = "foo.com"; </script></head></html>')
            })
          })
        })

        ;['text/html', 'application/xhtml+xml', 'text/plain, application/xhtml+xml', '', null].forEach((type) => {
          it(`does not inject unless both text/html and application/xhtml+xml is requested: tried to accept: ${type}`, function () {
            nock(t.server.remoteStates.current().origin)
            .get('/iframe')
            .reply(200, '<html><head></head></html>', {
              'Content-Type': 'text/html',
            })

            const headers = {
              'Cookie': '__cypress.initial=false',
              'Accept-Encoding': 'identity',
            }

            headers['Accept'] = type

            return t.rp({
              url: 'http://www.cypress.io/iframe',
              headers,
            })
            .then((res) => {
              expect(res.statusCode).toBe(200)

              const body = cleanResponseBody(res.body)

              expect(body).toBe('<html><head></head></html>')
            })
          })
        })
      })
    })

    describe('security rewriting', () => {
      describe('on by default', () => {
        beforeEach(function () {
          return t.setup('http://www.google.com')
        })

        it('replaces obstructive code in HTML files', function () {
          const html = '<html><body><script>if (top !== self) { }</script></body></html>'

          nock(t.server.remoteStates.current().origin)
          .get('/index.html')
          .reply(200, html, {
            'Content-Type': 'text/html',
            'Accept-Encoding': 'identity',
          })

          return t.rp({
            url: 'http://www.google.com/index.html',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toContain(
              '<script>if (self !== self) { }</script>',
            )
          })
        })

        it('replaces obstructive code in JS files', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/app.js')
          .reply(200, 'if (top !== self) { }', {
            'Content-Type': 'text/javascript',
          })

          return t.rp({
            url: 'http://www.google.com/app.js',
            headers: {
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toBe(
              'if (self !== self) { }',
            )
          })
        })

        it('handles multi-byte characters correctly when injecting', function () {
          const bytes = `0${Array(16 * 1024 * 10).fill('λφ').join('')}`

          const response = `<html>${bytes}</html>`

          return gzipAsync(response)
          .then((resp) => {
            nock(t.server.remoteStates.current().origin)
            .get('/index.html')
            .reply(200, resp, {
              'Content-Type': 'text/html',
              'Content-Encoding': 'gzip',
            })

            return t.rp({
              url: 'http://www.google.com/index.html',
              gzip: true,
              headers: {
                'Cookie': '__cypress.initial=true',
              },
            })
            .then((res) => {
              expect(res.statusCode).toBe(200)

              expect(res.body).toContain(`${bytes}</html>`)
            })
          })
        })

        // https://github.com/cypress-io/cypress/issues/1396
        it('handles multi-byte characters correctly on JS files', function () {
          const response = `0${Array(16 * 1024 * 2).fill('λφ').join('')}`

          return gzipAsync(response)
          .then((resp) => {
            nock(t.server.remoteStates.current().origin)
            .get('/index.js')
            .reply(200, resp, {
              'Content-Type': 'text/javascript',
              'Content-Encoding': 'gzip',
            })

            return t.rp({
              url: 'http://www.google.com/index.js',
              gzip: true,
            })
            .then((res) => {
              expect(res.statusCode).toBe(200)

              expect(res.body).toBe(response)
            })
          })
        })

        // https://github.com/cypress-io/cypress/issues/1756
        // https://github.com/nodejs/node/issues/5761
        it('handles gzip responses that are slightly truncated', function () {
          const response = 'I am a gzipped response'

          return gzipAsync(response)
          .then((resp) => {
            nock(t.server.remoteStates.current().origin)
            .get('/app.js')
            // remove the last 8 characters which
            // truncates the CRC checksum and size check
            // at the end of the stream
            .reply(200, resp.slice(0, -8), {
              'Content-Type': 'text/javascript',
              'Content-Encoding': 'gzip',
            })

            return t.rp({
              url: 'http://www.google.com/app.js',
              gzip: true,
            })
            .then((res) => {
              expect(res.statusCode).toBe(200)

              expect(res.body).toBe(response)
            })
          })
        })

        it('handles gzip responses that are slightly truncated when injecting', function () {
          const response = '<html>I am a gzipped response</html>'

          return gzipAsync(response)
          .then((resp) => {
            nock(t.server.remoteStates.current().origin)
            .get('/index.html')
            // remove the last 8 characters which
            // truncates the CRC checksum and size check
            // at the end of the stream
            .reply(200, resp.slice(0, -8), {
              'Content-Type': 'text/html',
              'Content-Encoding': 'gzip',
            })

            return t.rp({
              url: 'http://www.google.com/index.html',
              gzip: true,
              headers: {
                'Cookie': '__cypress.initial=true',
              },
            })
            .then((res) => {
              expect(res.statusCode).toBe(200)

              expect(res.body).toContain('I am a gzipped response</html>')
            })
          })
        })

        it('ECONNRESETs bad gzip responses when not injecting', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/app.js')
          .delayBody(100)
          .replyWithFile(200, Fixtures.path('server/gzip-bad.html.gz'), {
            'Content-Type': 'text/javascript',
            'Content-Encoding': 'gzip',
          })

          return new Promise<void>((resolve, reject) => {
            t.r({
              url: 'http://www.google.com/app.js',
              gzip: true,
            })
            .on('error', (err) => {
              try {
                expect(err.code).toBe('ECONNRESET')
                resolve()
              } catch (e) {
                reject(e)
              }
            })
          })
        })

        it('ECONNRESETs bad gzip responses when injecting', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/index.html')
          .replyWithFile(200, Fixtures.path('server/gzip-bad.html.gz'), {
            'Content-Type': 'text/html',
            'Content-Encoding': 'gzip',
          })

          return t.rp({
            url: 'http://www.google.com/index.html',
            gzip: true,
            headers: {
              'Cookie': '__cypress.initial=true',
            },
          })
          .then(() => {
            throw new Error('should not reach')
          }).catch((err) => {
            expect(err.error.code).toBe('ECONNRESET')
          })
        })

        it('does not die rewriting a huge JS file', function () {
          return getHugeJsFile()
          .then((hugeJsFile) => {
            nock(t.server.remoteStates.current().origin)
            .get('/app.js')
            .reply(200, hugeJsFile, {
              'Content-Type': 'text/javascript',
            })

            let reqTime = Date.now()

            return t.rp('http://www.google.com/app.js')
            .then((res) => {
              expect(res.statusCode).toBe(200)

              reqTime = Date.now() - reqTime

              // shouldn't be more than 750ms
              expect(reqTime).toBeLessThan(750)
            })
          })
        })
      })

      describe('off with config', () => {
        beforeEach(function () {
          return t.setup('http://www.google.com', {
            config: {
              modifyObstructiveCode: false,
            },
          })
        })

        it('can turn off security rewriting for HTML', function () {
          const html = '<html><body><script>if (top !== self) { }</script></body></html>'

          nock(t.server.remoteStates.current().origin)
          .get('/index.html')
          .reply(200, html, {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://www.google.com/index.html',
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toContain(
              '<script>if (top !== self) { }</script>',
            )
          })
        })

        it('does not replaces obstructive code in JS files', function () {
          nock(t.server.remoteStates.current().origin)
          .get('/app.js')
          .reply(200, 'if (top !== self) { }', {
            'Content-Type': 'text/javascript',
          })

          return t.rp({
            url: 'http://www.google.com/app.js',
            headers: {
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toBe(
              'if (top !== self) { }',
            )
          })
        })
      })
    })

    describe('FQDN rewriting', () => {
      beforeEach(function () {
        return t.setup('http://www.google.com')
      })

      it('does not rewrite html when initial', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/bar')
        .reply(200, '<html><body><a href=\'http://www.google.com\'>google</a></body></html>', {
          'Content-Type': 'text/html',
        })

        return t.rp({
          url: 'http://www.google.com/bar',
          headers: {
            'Cookie': '__cypress.initial=true',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Encoding': 'identity',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          const {
            body,
          } = res

          expect(body).toContain('<a href=\'http://www.google.com\'>google</a>')
        })
      })

      it('does not rewrite html when not initial', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/bar')
        .reply(200, '<html><body><a href=\'http://www.google.com\'>google</a></body></html>', {
          'Content-Type': 'text/html',
        })

        return t.rp({
          url: 'http://www.google.com/bar',
          headers: {
            'Cookie': '__cypress.initial=false',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Encoding': 'identity',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          const {
            body,
          } = res

          expect(body).toContain('<a href=\'http://www.google.com\'>google</a>')
        })
      })
    })

    describe('file requests', () => {
      let injectDocumentDomain = false

      function setupProject ({ fileServerFolder }) {
        Fixtures.scaffold()

        return t.setup('/index.html', {
          projectRoot: Fixtures.projectPath('no-server'),
          config: {
            fileServerFolder,
            specPattern: 'my-tests/**/*',
            supportFile: false,
            injectDocumentDomain,
          },
        })
        .then(() => {
          return t.rp({
            url: `${t.proxy}/index.html`,
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)
            expect(res.body).toContain('index.html content')
            expect(res.body).toContain('parent.Cypress')

            expect(String(res.headers['set-cookie'])).toMatch(/initial=;/)
            expect(res.headers['cache-control']).toBe('no-cache, no-store, must-revalidate')
            expect(res.headers['etag']).toEqual(expect.anything())

            expect(res.headers['last-modified']).toEqual(expect.anything())
          })
        })
      }

      describe('without injectDocumentDomain enabled', () => {
        beforeEach(function (this: unknown) {
          t.setupProject = setupProject.bind(this)

          return t.setupProject({ fileServerFolder: 'dev' })
        })

        it('sets etag', function () {
          return t.rp({
            url: `${t.proxy}/assets/app.css`,
            headers: {
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)
            expect(res.body).toBe('html { color: black; }')

            expect(typeof res.headers['etag']).toBe('string')
          })
        })

        it('sets last-modified', function () {
          return t.rp(`${t.proxy}/assets/app.css`)
          .then((res) => {
            expect(typeof res.headers['last-modified']).toBe('string')
          })
        })

        it('streams from file system', function () {
          return t.rp({
            url: `${t.proxy}/assets/app.css`,
            headers: {
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toBe('html { color: black; }')
          })
        })

        it('sets content-type', function () {
          return t.rp(`${t.proxy}/assets/app.css`)
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.headers['content-type']).toMatch(/text\/css/)
          })
        })

        it('disregards anything past the pathname', function () {
          return t.rp({
            url: `${t.proxy}/assets/app.css?foo=bar#hash`,
            headers: {
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toBe('html { color: black; }')
          })
        })

        it('can serve files with spaces in the path', function () {
          return t.rp({
            url: `${t.proxy}/a space/foo.txt`,
            headers: {
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)
            expect(res.headers).toHaveProperty(['x-cypress-file-path'], encodeURI(`${Fixtures.projectPath('no-server')}/dev/a space/foo.txt`))
            expect(res.body).toBe('foo')
          })
        })

        /**
         * NOTE: certain characters cannot be used inside our own monorepo due to our system tests also needing to run
         * inside Windows. The following are reserved characters:
         *
         * < (less than)
         * > (greater than)
         * : (colon)
         * " (double quote)
         * / (forward slash)
         * \ (backslash)
         * | (vertical bar or pipe)
         * ? (question mark)
         * * (asterisk)
         *
         * @see https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file#naming-conventions for more details
         */
        it('can serve files with special characters in the fileServerFolder path', async function () {
          await t.setupProject({ fileServerFolder: `dev/_ ;.,'!(){}[]@=-+$&\`~^ĵ符` })

          return t.rp({
            url: `${t.proxy}/foo.txt`,
            headers: {
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)
            expect(res.headers).toHaveProperty(['x-cypress-file-path'], encodeURI(`${Fixtures.projectPath('no-server')}/dev/_ ;.,'!(){}[]@=-+$&\`~^ĵ符/foo.txt`))
            expect(res.body).toBe('foo')
          })
        })

        it('sets x-cypress-file-path headers', function () {
          return t.rp(`${t.proxy}/assets/app.css`)
          .then((res) => {
            expect(res.headers).toHaveProperty(['x-cypress-file-path'], `${Fixtures.projectPath('no-server')}/dev/assets/app.css`)
          })
        })

        it('sets x-cypress-file-server-error headers on error', function () {
          return t.rp(`${t.proxy}/does-not-exist.html`)
          .then((res) => {
            expect(res.statusCode).toBe(404)

            expect(res.headers).toHaveProperty(['x-cypress-file-server-error'], 'true')
          })
        })
      })

      describe('with config.injectDocumentDomain enabled', function () {
        beforeEach(function (this: unknown) {
          injectDocumentDomain = true
          t.setupProject = setupProject.bind(this)

          return t.setupProject({ fileServerFolder: 'dev' })
        })

        it('injects document.domain on other http requests', function () {
          return t.rp({
            url: `${t.proxy}/index.html`,
            headers: {
              'Cookie': '__cypress.initial=false',
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toContain('document.domain = "localhost";')
          })
        })

        it('injects document.domain on other http requests to root', function () {
          return t.rp({
            url: `${t.proxy}/sub/`,
            headers: {
              'Cookie': '__cypress.initial=false',
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toContain('document.domain = "localhost";')
          })
        })

        it('does not inject injects document.domain on 301 redirects to folders', function () {
          return t.rp({
            url: `${t.proxy}/sub`,
            headers: {
              'Cookie': '__cypress.initial=false',
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(301)

            expect(res.body).not.toContain('document.domain = "localhost";')
          })
        })

        it('does not inject document.domain on non http requests', function () {
          return t.rp({
            url: `${t.proxy}/assets/foo.json`,
            json: true,
            headers: {
              'Cookie': '__cypress.initial=false',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)

            expect(res.body).toStrictEqual({ contents: '<html><head></head></html>' })
          })
        })

        it('does not inject anything when not text/html response content-type even when __cypress.initial=true', function () {
          return t.rp({
            url: `${t.proxy}/assets/foo.json`,
            headers: {
              'Cookie': '__cypress.initial=true',
              'Accept': 'application/json',
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)
            expect(res.body).toStrictEqual(JSON.stringify({ contents: '<html><head></head></html>' }, null, 2))

            // it should not be telling us to turn this off either
            expect(String(res.headers['set-cookie'])).not.toMatch(/initial/)
          })
        })
      })
    })

    describe('http requests', () => {
      beforeEach(function () {
        return t.setup('http://getbootstrap.com')
        .then(() => {
          nock(t.server.remoteStates.current().origin)
          .get('/components')
          .reply(200, 'content page', {
            'Content-Type': 'text/html',
          })

          return t.rp('http://getbootstrap.com/components')
          .then((res) => {
            expect(res.statusCode).toBe(200)
          })
        })
      })

      it('proxies http requests', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/assets/css/application.css')
        .reply(200, 'html { color: #333 }', {
          'Content-Type': 'text/css',
        })

        return t.rp({
          url: 'http://getbootstrap.com/assets/css/application.css',
          headers: {
            'Accept-Encoding': 'identity',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toBe('html { color: #333 }')
        })
      })
    })

    describe('when session is already set', () => {
      beforeEach(function () {
        return t.setup('http://getbootstrap.com')
        .then(() => {
          // make an initial request to set the
          // session proxy!
          nock(t.server.remoteStates.current().origin)
          .get('/css')
          .reply(200, 'css content page', {
            'Content-Type': 'text/html',
          })

          return t.rp({
            url: 'http://getbootstrap.com/css',
            headers: {
              'Accept-Encoding': 'identity',
            },
          })
          .then((res) => {
            expect(res.statusCode).toBe(200)
          })
        })
      })

      it('proxies to the remote session', function () {
        nock(t.server.remoteStates.current().origin)
        .get('/assets/css/application.css')
        .reply(200, 'html { color: #333 }', {
          'Content-Type': 'text/css',
        })

        return t.rp({
          url: 'http://getbootstrap.com/assets/css/application.css',
          headers: {
            'Accept-Encoding': 'identity',
          },
        })
        .then((res) => {
          expect(res.statusCode).toBe(200)

          expect(res.body).toBe('html { color: #333 }')
        })
      })
    })

    describe('localhost', () => {
      beforeEach(function () {
        return t.setup('http://localhost:6565')
      })

      // make sure that this test times out relatively fast
      // to ensure that requests are fast, the retrying functionality
      // does not extend them, and that the server closes quickly
      // due to the reduced keep alive timeout
      it('makes requests to ipv6 when ipv4 fails', () => {
        return new Promise<void>((done, reject) => {
          dns.lookup('localhost', { all: true }, (err, addresses) => {
            if (err) {
              return reject(err)
            }

            // if we dont have multiple addresses aka ipv6 then
            // just skip this test
            if (!_.find(addresses, { family: 6 })) {
              return done()
            }

            // create a server that is only bound to ipv6
            // and ensure that it is found by localhost dns lookup
            const server = http.createServer((req, res) => {
              res.writeHead(200)

              return res.end()
            })

            // reduce this down from 5000ms to 100ms
            // so that our server closes much faster
            server.keepAliveTimeout = 100

            // start the server listening on ipv6 only
            // for demo how to bind to localhost via ipv6 see project
            // https://github.com/bahmutov/docker-ip6
            return server.listen(6565, '::', () => {
              return t.rp('http://localhost:6565/#/foo')
              .then((res) => {
                expect(res.statusCode).toBe(200)

                return server.close(() => {
                  return done()
                })
              })
              .catch(reject)
            })
          })
        })
      }, 1500)

      it('handles 204 no content status codes', function () {
        nock('http://localhost:6565')
        .get('/user/rooms')
        .reply(204, '')

        return t.rp('http://localhost:6565/user/rooms')
        .then((res) => {
          expect(res.statusCode).toBe(204)

          expect(res.body).toBe('')
        })
      })
    })

    describe('blocked hosts', () => {
      beforeEach(function () {
        return t.setup({
          config: {
            blockHosts: [
              '*.google.com',
              'shop.apple.com',
              'cypress.io',
              'localhost:6666',
              '*adwords.com',
            ],
          },
        })
      })

      it('returns 503 and custom headers for all hosts', function () {
        const expectedHeader = (res, val) => {
          expect(res.headers['x-cypress-matched-blocked-host']).toBe(val)
        }

        return Promise.all([
          t.rp('https://mail.google.com/f'),
          t.rp('http://shop.apple.com/o'),
          t.rp('https://cypress.io'),
          t.rp('https://localhost:6666/o'),
          t.rp('https://some.adwords.com'),
        ])
        .spread((...responses) => {
          _.every(responses, (res) => {
            expect(res.statusCode).toBe(503)

            expect(res.body).toHaveLength(0)
          })

          expectedHeader(responses[0], '*.google.com')
          expectedHeader(responses[1], 'shop.apple.com')
          expectedHeader(responses[2], 'cypress.io')
          expectedHeader(responses[3], 'localhost:6666')

          return expectedHeader(responses[4], '*adwords.com')
        })
      })
    })

    describe('client aborts', () => {
      beforeEach(function () {
        return t.setup('http://localhost:6565')
      })

      it('aborts the proxied request', () => {
        return new Promise<void>((done, reject) => {
          getHugeJsFile()
          .then((str) => {
            const server = http.createServer((req, res) => {
            // when the incoming message to our
            // 3rd party server is aborted then
            // we know we've juggled up the event
            // properly
              req.on('aborted', () => {
                return server.close(() => {
                  return done()
                })
              })

              res.writeHead(200, {
                'Content-Type': 'text/javascript',
              })

              // write some bytes, causing
              // the response event to fire
              // on our request
              return res.write(str.slice(0, 10000))
            })

            return server.listen(6565, () => {
              let req

              const abort = () => {
                return req.abort()
              }

              req = t.r({
                url: 'http://localhost:6565/app.js',
              })
              // abort when we get the
              // response headers
              .on('response', abort)
            })
          })
          .catch(reject)
        })
      })
    })

    describe('event source / server sent events / SSE', () => {
      let onRequest: (req: http.IncomingMessage, res: http.ServerResponse) => void

      beforeEach(function () {
        onRequest = function () {}

        return t.setup('http://localhost:5959', {
          config: {
            responseTimeout: 50,
          },
        })
        .then(() => {
          t.srv = http.createServer((req, res) => {
            onRequest(req, res)

            t.sseStream = new SseStream(req)

            return t.sseStream.pipe(res)
          })

          Promise.promisifyAll(t.srv)

          return t.srv.listenAsync()
          .then(() => {
            t.port = t.srv.address().port
          })
        })
      })

      afterEach(function () {
        return t.srv.closeAsync()
      })

      it('receives event source messages through the proxy', () => {
        return new Promise<void>((done, reject) => {
          onRequest = function (req, res) {
          // when the request is finally
          // aborted then we know we've closed
          // the connection correctly
            const closed = new Promise((resolve) => {
              return res.on('close', () => {
                return resolve()
              })
            })

            const aborted = new Promise((resolve) => {
              return req.on('aborted', () => {
                return resolve()
              })
            })

            return Promise.join(aborted, closed)
            .then(() => {
              return done()
            })
          }

          const es = new EventSource(`http://localhost:${t.port}/sse`, {
            proxy: t.proxy,
          })

          es.onopen = () => {
            return Promise
            .delay(100)
            .then(() => {
              return t.sseStream.write({
                data: 'hey',
              })
            })
          }

          es.onmessage = (m) => {
            try {
              expect(m.data).toBe('hey')
            } catch (err) {
              reject(err)
            }

            return es.close()
          }
        })
      })
    })

    // TODO(tim): figure out why this is flaky now?
    describe('when body should be empty', { timeout: 10000 }, function () {
      beforeEach(() => {
        return new Promise<void>((done, reject) => {
          Fixtures.scaffoldProject('e2e')
          .then(() => {
            t.httpSrv = http.createServer((req, res) => {
              const { query } = url.parse(req.url ?? '', true)

              if (_.has(query, 'chunked')) {
                res.setHeader('tranfer-encoding', 'chunked')
              } else {
                res.setHeader('content-length', '0')
              }

              res.writeHead(Number(query.status), {
                'x-foo': 'bar',
              })

              return res.end()
            })

            return t.httpSrv.listen(() => {
              t.port = t.httpSrv.address().port

              return t.setup(`http://localhost:${t.port}`)
              .then(_.ary(done, 0))
              .catch(reject)
            })
          })
          .catch(reject)
        })
      })

      afterEach(function () {
        return t.httpSrv.close()
      })

      for (const status of [204, 304]) {
        it(`passes through a ${status} response immediately`, function () {
          return t.rp({
            url: `http://localhost:${t.port}/?status=${status}`,
            timeout: 1000,
          })
          .then((res) => {
            expect(res.headers['x-foo']).toBe('bar')

            expect(res.statusCode).toBe(status)
          })
        })

        it(`passes through a ${status} response with chunked encoding immediately`, function () {
          return t.rp({
            url: `http://localhost:${t.port}/?status=${status}&chunked`,
            timeout: 1000,
          })
          .then((res) => {
            expect(res.headers['x-foo']).toBe('bar')

            expect(res.statusCode).toBe(status)
          })
        })
      }
    })
  })

  describe('POST *', () => {
    beforeEach(function () {
      return t.setup('http://localhost:8000')
    })

    it('processes POST + redirect on remote proxy', function () {
      nock(t.server.remoteStates.current().origin)
      .post('/login', {
        username: 'brian@cypress.io',
        password: 'foobar',
      })
      .reply(302, undefined, {
        'Location': '/dashboard',
      })

      return t.rp({
        method: 'POST',
        url: 'http://localhost:8000/login',
        form: {
          username: 'brian@cypress.io',
          password: 'foobar',
        },
        headers: {
          'Cookie': '__cypress.initial=false',
        },
      })
      .then((res) => {
        expect(res.statusCode).toBe(302)

        expect(res.headers['location']).toMatch(/dashboard/)
      })
    })

    // this happens on a real form submit because beforeunload fires
    // and initial=true gets set
    it('processes POST + redirect on remote initial', function () {
      nock(t.server.remoteStates.current().origin)
      .post('/login', {
        username: 'brian@cypress.io',
        password: 'foobar',
      })
      .reply(302, undefined, {
        'Location': '/dashboard',
      })

      return t.rp({
        method: 'POST',
        url: 'http://localhost:8000/login',
        form: {
          username: 'brian@cypress.io',
          password: 'foobar',
        },
        headers: {
          'Cookie': '__cypress.initial=true',
        },
      })
      .then((res) => {
        expect(res.statusCode).toBe(302)
        expect(res.headers['location']).toMatch(/dashboard/)

        expect(String(res.headers['set-cookie'])).toMatch(/initial=true/)
      })
    })

    it('does not alter request headers', function () {
      nock(t.server.remoteStates.current().origin)
      .matchHeader('x-csrf-token', 'abc-123')
      .post('/login', {
        username: 'brian@cypress.io',
        password: 'foobar',
      })
      .reply(200, 'OK')

      return t.rp({
        method: 'POST',
        url: 'http://localhost:8000/login',
        form: {
          username: 'brian@cypress.io',
          password: 'foobar',
        },
        headers: {
          'X-CSRF-Token': 'abc-123',
        },
      })
      .then((res) => {
        expect(res.statusCode).toBe(200)

        expect(res.body).toBe('OK')
      })
    })

    it('does not fail on a big cookie', function () {
      nock(t.server.remoteStates.current().origin)
      .post('/login')
      .reply(200)

      return t.rp({
        method: 'POST',
        url: 'http://localhost:8000/login',
        json: true,
        body: {
          'query': { 'bool': { 'must': [{ 'filtered': { 'filter': { 'term': { 'brand_id': 3 } } } }, { 'filtered': { 'filter': { 'term': { 'is_live': true } } } }, { 'filtered': { 'filter': { 'bool': { 'should': [{ 'term': { 'subcategory_id': 25 } }, { 'term': { 'subcategory_id': 21 } }] } } } }] } }, 'aggs': { 'colors.raw3': { 'filter': {}, 'aggs': { 'colors.raw': { 'terms': { 'field': 'colors.raw', 'size': 50 } }, 'colors.raw_count': { 'cardinality': { 'field': 'colors.raw' } } } }, 'patterns.raw4': { 'filter': {}, 'aggs': { 'patterns.raw': { 'terms': { 'field': 'patterns.raw', 'size': 50 } }, 'patterns.raw_count': { 'cardinality': { 'field': 'patterns.raw' } } } }, 'custom_filters_a.raw5': { 'filter': {}, 'aggs': { 'custom_filters_a.raw': { 'terms': { 'field': 'custom_filters_a.raw', 'size': 50 } }, 'custom_filters_a.raw_count': { 'cardinality': { 'field': 'custom_filters_a.raw' } } } }, 'custom_filters_b.raw6': { 'filter': {}, 'aggs': { 'custom_filters_b.raw': { 'terms': { 'field': 'custom_filters_b.raw', 'size': 50 } }, 'custom_filters_b.raw_count': { 'cardinality': { 'field': 'custom_filters_b.raw' } } } } }, 'size': 100,
        },
        headers: {
          'Cookie': '_treebook_session=MmxpQUFjak1mZXN1L21FSnY2dzhJaWFPa0kxaXR2MFVMMTFKQnhFMTY0ZGhVZDJLV3BPUm9xT3BWREVDOFExTFBSaDEzY2htQTVVZ0dpZjg0VmF1SmRINlVSZ2ZFeFpzd0s3Yk4wakRxQS9TdW11N3ZURnIvbHAvQ2NTVjZWY0VqdFNQZTFHV09xclZnM0lDNE1JUzZzN3BWamF0dXRSM09uRFZZeWMwd01ESkdWUzY2MFE2QkY0cStIQnBwNGk0V3hhWkNVd0QwamtMeDJheWxxb04wZVkwRzJmdmVLZXJsR3M5UFAyK0Y3ST0tLTBFWmJwWktQaThrWnN6dUZVaVBGckE9PQ%3D%3D--a07f8cd3fc4db9a0c52676e274e71546a9f047fb; _my-site_session=NVp4akFGelljaFZJR3A4US9ES1ZBcTZ4K2ZqNklkUzNKZUVGU3RuQk1HSGZxenU1Z2VDOHBvTmdwL0x3c0E0TGEvTmZDWVR5Y205ZkVOZWwrYkdaWEV2V3k0T1h0elN1NjlsSWo1dFZqVG9nNy9MNWp6enoyZmdYSzYwb3d4WVlvMG9qVXlOTnNNSm1VYlpSSWc3bkFnPT0tLWhQcnVqQ0NQMGF6dVE0SCtRQk1sdmc9PQ%3D%3D--2d25be12c8415195314fe3990cad281c14022d9d; _first_app_session=ajBJcFpRa2dSR29MaTd5UUFnTU45dVZzd2tKeUY2enpuR1cyNFB2bVRCQ201RTh5bXAvaTdlN2NuRm1WeEJOZlkyTWtIRXhpZm1HTlZMM0hPeHVzWUkvQWNhUmNUcUNRRzlDbW8yMlA4SjFZSjhYQ1I4V0FNU3k2Um1mOHlQNU94SkdrT1ZmZS9PZHB6WDVGN0s4cGNnPT0tLTA0aE5hQStvbXQ5T1VXN0UrT3MxN0E9PQ%3D%3D--1daec80639465389f0e5437193e633eeb7bbfca9; _pet_store_session=N055S0M0azJlUlFJWGdDN01MQ3Z4aXFCWHNFU2ttZUp0SDJyL3BPeTVOdzBYWGROb1F1UWx2eG80ZjlobDF2QWJ4Rk5uVFliSWtMSEltZ2RUVDNZUVFLd2VYS3JTQldRbkNnMVdReVY0V1FyWjBNdTVjSk9SQUJNZ0JmMitEcG9JQnh0WVErY2lZaWo4WGJFeXpKUElBPT0tLUZDL2k3bUlKQUl4aGV3ZGEvQXRCaUE9PQ%3D%3D--a658fa7995dec5c7ec3e041d5dc5f52e4f7be0ee; _adventures_session=MDZDeDBDQmRJRFdpYzk5SWFEa0txd0xBVmQyei9xTUhQZ3VlZjNRcUY2c0VsWkZaNUo2SktlNGRvcFNrdDlqL0wzRnA4eVdpMTdMUjJlcHJuMkVWU05SdmNRa29QQU5HWlhxajRZcWNSY1lqR1RDZjhsQ3loUzMvd1M5V3ZCck5iMHRkQXgzcFAwRlBOMFFja2dURDFBPT0tLWMyMHZvcnV6OUIvS0tkeFFpTVA5Qnc9PQ%3D%3D--04a940aa32a208e9bfb6b422481e658f57411132; _classroom_session=NFRSY05TaHZZdkVMYkRZdXh5djQxSmxYY2xIaHJDamI3bGJuRjRxbDZCcWxCMVRxOVpkdWV2MnQ0ajBBNDdOb0ZtTUZPUkFLNmJ0SHFVUlJCZ3FUSjBvSUkxTzZpL1h6ZWhsVlJ6Z2xGRjhWamlVSHJ3NG1vZ3IxSC9PaUxkNVA0Q2x6ZDRTaXJxcGlvc0tsazdkRHFBPT0tLTZ1Z0hxcU16cmZoRTR1VHBqN3RkbXc9PQ%3D%3D--cea92642cc4ec52a81ad6892db90e0e8b8236069; _boo_scaffold_session=am5oQVhMN2ZQQlJBb2VUdDNtdUVic0NMeFlhWVJOa0Y5SEhERjdpUmd2aVZicnY0Z1VsL0hTWVNudTF0dm1SQWNKZHhzZmpJQi9FK1JZVXZwU3Q2RHNObmFWcVg5T0thYmUrY0k2YTJaQjMzUVp3MlRNenk3a2JxczdWZmF6MUxEaW1EejlxeWpUNjFack4rM3N1bm5yZlFKT3BTYnIvTTNNaG5haXZrMEFZWUp2cHBRQnNXbldLUkRZZlBuRDlWdWRldTJqYmh6K0lWWGRyVGpOUERtbFBQUFVHS1pOR3RtMmRuYUxLbjUvYXQra3UwcUxkK3BHRzFRR2RqMWVGay0tQU9DdlFMNEluVVJPTUNlbDh3L1Y0Zz09--c3e2745720ea2080dadaac45223d36ed15fd7fb4; _db_explore_session=RW5NUDlSaG5SVFF4Zms4YmRwQmhZaitrckhRVXN0VzlKS3E3M3Fxa0xwQmZGcDY1amlVOG5DRnpPQ3hLSVBoUFZ5b3lKWGd2Z0JZWnptMEREcU1DUE04SkRMN1RUbVUvUDFaTkNFcUpqQkZ0NmxjTkhrZHZlM1pibmIyTGQxZ3UzNVpvTUlDSnNhcUxBcHRJaVJqdENRPT0tLTBXWVhqK3lwcTVONzVLRVhnZldmQkE9PQ%3D%3D--10c607bc41831a8b4e80689d051a5cfc19872cc1; _furniture_store_session=cm5lTW9XR0ptc2lCSVJNY0c3dW1oVFlJdG9OaGh1OENhdjgyMW5Heis0RlB3ZkNPR2ZZUmdiV1VlbGY3NmdmdHU0cERBZGtpWGFUeHo5cHM4K1lKa053cEhrV2VaR3Q5RVYzZms0VVh2aFBrd2N6U3hzeWhZTEhnVG1qYldxNFZOemVTMGRkQmZQSEFHWEJZZWNQWS9BPT0tLWk1R0d0SW1pZVEyckRGK2R1Vzh4M0E9PQ%3D%3D--99c9ed2f5a43af5bc018d930b6210b50bf973a79; _travel_session=VEcxVlB4NTg0SGNHdjdOekZndW5Jc1FJY2VJd3NTaDhVVk4vNnVuekpWUVE2ekVhK25YVWVUemhOUnl2S3pVWTc3U0trTTI2cUVNakwyd254M3RMT0J2L0dheTdRUVpGY1FRd0FTT3pSaGpsK3kreVJxNVdMbWFsY3pWSVdMUU5mRzRzQnIzRzFNMS8zQThZQStLTE9nPT0tLVNMK2hsYjVpRmZNMngwUFI1QU0zemc9PQ%3D%3D--19113054b718f1b9c733427c9a3e110b60187f4f; _doctors_office_session=RGxTSWhxVm45am0rSGZVb25jRnBVdVRvcHIxbTR3dVZWdjYvYklGY3BVa2FnYm5sRXlNUlp2TmN2Q3R3NndxWnFFdStPT2ZieTVKaE1SMUpFM0ZUaFhUb3ZhbkxDbDlrZk9lUVh5dlRCY0hhQ1NVNUVKSjhJSnhyTkFkWi9FUm1UZis1VEhVb2tXQW9Qb2MrQU5IMHNRPT0tLUMxdlpYMEVKV081L3QveFBHMS9scWc9PQ%3D%3D--7a4196ea6b5194f412be549a0f30925ec6bd118f; _recipe_app_session=OE1saTRQZ1pRQnNrdHNCNllyNld3cnVTcnhqUjh0Q2NZaSt3eWlLbjljUWxMdk5seW9SVnQwcmZ4VVBhdWRDUE5qM1hWSi9QaW9adnVFalJ6VjJFVFFhWm1LZFB1ZXlzRzR1UFpDSks0V01pdWFuWk04bExMeDdvYWFZRU9OQm5qQ2ZKcXRLYUdiZmwvWTYwUCs4bnJBPT0tLVdtYkh4cmFJeHQrZXdoazFGSUo2aGc9PQ%3D%3D--1649c7bd76e8944a0911d9e6a59d5a82aa1a0559; _ajax-sample_session=ZDM2NU8xZTRocmxFUlR5ZjZhMGxUSkgzdmFOcVVrQ1ZUN1ZNMFliRGNuRFQ2SkNvV1pVdUlLRWVoY2dodWxQRjNiek84Y0dhdk44dkN6Sy9naDRsQjFRY2FVMXYzcXc3TkVzY28wMnp4OFdiWnBFMFEvNUltK1ZYUUd2THRMblpLVmJHOFIvMEVQaWpMV2dqamI1ZFBnPT0tLTJ4RURLbjVEYkZaSGpvdDk1RU9sNEE9PQ%3D%3D--f13942ae013f1252c609762922b21b8a233b36ed; _stripe_test_session=RnRoMngvN0IwVjBENElrY0w1eStwOGYxdDgxKzNBbStYaHErMkxRQk9xUGFMenRqU3h3UFVNSGNoKzNWSXZJMVZHMXYxcUoyeEpBMVRQVk9CQktOampnaFdYdUJzYTFjSTJJYlI5SkpzTVdPSVJTNU5GaGR2UVJqa3NNaW1UM1l2N2YxUWVKeEtzOUtneldlVjdNcm1BPT0tLWEyaVVValdCSlJhcmRJUmNXVGNqR3c9PQ%3D%3D--66f51d7d80652f09a3d2c56f94a8bd6380d4972b; _wunderground_session=SFViSXNZeVFMYkp0MXNOWkZiSW5BMG94QzlqOFBIZnBSOGY2S3B4RkIybzFZdFBQeUlZTlAwMjVNRWJqckRRc2R6V1pweWZhdmpqcTgrNWliM3Izbk4xaWo4d05Tc1YvMyt4L2tuNTlIVjlUZUpTZEwxcE0xUXRTTjAwQjI3eVpSM2c4MlRnY21jUEpIcGo4SjNnY0pRPT0tLTc3TlMrZjFJT1U2S1cySm9DN0RDNGc9PQ%3D%3D--accf1fa6ea2a345286abe82acd0e882d9f4f2c40; _ecommerce_app_session=S1JlZ3BYTDZraDdZU3RZUmpCMHR2aTRGaUpvL1BJN0p6MjRqM0krbXplRFdjemhOMnQ0ckp1ZERzTUp2eWQ5Zit2bEVCOGZLRU9pOHJCRHp1Z0Z1UUZtRlVEVnBhaFBielBjckNMVmlXR0dxS1ZabjNKUFdBcVBUR1JSUlUxYWFSemNNem50TzFxam9aU1BTRXpvQkNrWHpMMVdvUEM2MjdWbHh3NVdYU2QxM1ZwMmFWM3RZdjVlSWFnd1o5OWxtb1lMenJiVStKUnRRcHEzdHlSTGUvdDlCcnFXWDF5TTBmdXFPN0VsUHJxVk50dTREeHkzZG9PdERZV2l6WXJIOEpyVnRjU0FVOW9XeWpldzdZVFBXM0xFTktjQWFMbXpuWHlLay9pK0ZhSVZ6dUVsVXJleDYwR090QjdmaTIyb0E5ODh6cWVHaTE2SHFCZ2JrcWFaMmtWTlM0K0lVejNUZVZkQThGVTN4N3VBPS0ta1E2clFzb1VRQS91WEFOYjl2NGdJUT09--c47816c90bd08c466f3f8f60f4db07eb40807b08; _Top5_session=dndqMXRCdFVxbERXWCs4UStiQ1gwc0daWE9aOW1wRndWTHVjSk1kNXR1T2xoOUNwbk1ndGR0T1lqZXBkSUVuN2VPRU05RnNxcGx1aUg2RjJya1dWaUNTekZ4RzZCb0VvdEFNYmhaUHNjZXhmWDFWM3EzK0lVUm4yazhoaXZLZlpxSldqUC9GN1NMNm54NHpyRUpTK0tBPT0tLW5QQldSb2VVVWJ2V2syRDhXVUs1TlE9PQ%3D%3D--3f5773b8063cfd8dc61e917501485c86e625a4a6; _recruiting_session=cnlTQ2h6YWZKZFVPb1Q1cklSVngvK3hTK0M5ckhJUmhheE83QStTRThCeGg0dGpaNGJCMVRrUGFiQXphQm5Pb2FZbGNkV095bGdNNjlMUmRCTmhSa2duNzRzZEppc2JBT0VoSnZIVWlCMVJtWXZmZktJQWgvM3paM2ZKbmZCdWd4MGw0SHF3OGt6b0xJaXhXTzVGSGxaL2ZBNkNPZ0dGL0ZPMklkNXVKQXRTdFY4Y0J4bGx1eTZYWW9QQlpPZ2JsLS02b3NpWmZibGJGd3JhWEg0TUJzYUpBPT0%3D--722ac1ecda4ef81214e52effeef8fe14317c2bd3; _marta_near_me_session=N2MreUZINElveVZMN2NyNkUrUkduZVZBZHdHMVRCcHE1TE02ZXlKeGdJd21iYUlDeGl4aGkwWUNiODZPRVNPTTlGd1ZlRWlJZjZTUHVzZ25qWHdtaTg1NjBkR3hKQ2hjSWUvTElQY0t1azN3UmpJbXQ2T0xiTlpCOVphTkVxcjlrNVVGNXhNcTZaY3dVY0JEcmtUb0FkeWRVQVdtWm5sU3l4NG1tbWQ0Z2lSYXpNSUsvNGt1V0IwV2NQV1RjVEZ5NWpWUG0rQWR4N1FTSzlxcUFLRW1LOFVEY1VzaXd2K0x4OHJnRVV6OVdlNTI0ZFJGUytqbUNmMmI0SWJsVWpnRWhWTTNWRnUzYksvazNTK01Zd3drTWc9PS0tVWxaSG1FeGl5Z2JrcUxXUUl3aDhJUT09--80376da7d66242e7d73d7e1e598b115d22ec59d6; _sassy_session=MTBuOGpOaVlWbDc3NEl5U0t5U0o3OHk3N0VOc3FNbVdnU2xEajBqTGtaQm5sMStQT3E0bTlLZmpRYy9zY2xKOVgrK1hhcVhSc2UvalVWYm9jS2RlMlhMTCtOK1JETFZQRUtnTUxRSmlrOHFNU0l4SmxmSTRYcUIrSHJ4cEJBbUNZMXBCS3NBL3hoYmhJY2xOZlJyaW13PT0tLW5ZOTBjUS92MjJ3bXlNWlRwb2wvZFE9PQ%3D%3D--62667911aa0f694c2215d10622c4a2e6d4d41007; _gf-hackathon_session=Z0xBUTAreU1EM1h4NFluL3BsMUhicE9wa1BtUHdQRWRic2NpOWh3NjIyNnduamRsZGh4UDhFcW83MDhXenhhQ2ZsNloxKzZsa3RxQXcycVVtcUw4Tnh4UVRwTVVqUWJiOExtSnQwcHJFb1BnM3d4eTVjejgza3pPTFV2OEwwWTZ2UE04cmVwc3IvN21wRks3c0NWK1A1dEpYdmVsK1NlTGt4b2JKRkpSOE1Db2oxajE0aHQ4YS8wYXVLNDM0OTBkcXlQUzJUVFlUeFc5dUxuRzNtaVU4YWZUSVBKQVUwM1dkRmFJcUpiR0JlST0tLVJEMzZNUWpmU0hqcFEzbVAyLzlDVFE9PQ%3D%3D--7bd822b0ba783a644ba067a9bc664450c8d8c7bb; _Library_session=eXhPTWVQLzFWcVlzcCtIMVJReDdaSzBLZXFsa3NJeFpzb21RdUYyb1d1OHJGaWdhMmVxV1l2aDFkUHZ3dUhLalRFenN6QWpPVDFnSTFKQUJpaWE2MHJZOXVtaWVGSU95SnVQeE13ZmdoV0FMYlYvSDR1NVRQMld5NTgxYTRnbS9VekZlT1VuNkl0TVVwSDdWMDNsbFZ3PT0tLVpocjJmTjZBSDRueTEwc3VMWHZ5Rmc9PQ%3D%3D--7470bc2a23b85bab792f4a9d2ef7e75438503948; _fittery-project_session=NVdHZ2Y4c3h0VFJDQkQ1d1lmTFlNVnZyeml1RzVoN1NBMnh4OTFCYmdYQXQyS0oyT1M5R2R2WFRSNStmdEhWMVpmcWJJYTR2a1RwNnJ3b0RnTWpKZTE3amtPQVhYeERUVWdVbC9pbjF0U2g4T1FFQzJDb2pjZGFDZnhFUkJqOUtuN05jSG1WSVRaZm4wQUgxNjZNWllnPT0tLXhONHdmQkp6T2RvbEVyL09POU8xK2c9PQ%3D%3D--559898f1567aac047c39765abe134e9c9b5081c7; _rubix-3_0-rails_session=ckZBdUFhOCsvbjBxWGk4SGZyQkJkZGFvdG9ReG9wRVBkTVBrRzljN1d5WXMxbzBJakNXZ01KamdGZTdpbTNiTUZPNktObGppbzZndEdkaE84S1pRU3RubEpsMm1VTndiNlVmYk9oWmN6dHczc3RWWUMwUmg2a1JWN1gzK2lmR3Y0aHFBUEJjTU9qOFo3MlZmSkh1dkVRPT0tLVZuN3FJQnhuZER6UVlmaXUvWm5yaGc9PQ%3D%3D--beae7a3f4cd8c9179965f81f4da275b27c9fd20c; _mainmarket_session=OGNILytyTzFxR1RRd1I3dnJva2V1UWMrYzBBckRkRC9nWmxxWC9MdXhUcUMzV0QxbVFnUVAzdWpXU2l1VFByODNDdWRpUzYyVHVwVTFlamNIaGFiSk9kTkZWSy9kWHpqa0xneC9FeVNOZjNYbDhMVU1UT0dYOElua0NaMTV3dFRoV1RHaGRIS3dMcElTZ0p6K1QxYnVrWlNTRXJMenlkVUZ5aWtnWkpRSFZndEpFMHVNR3gxcFRGYVhKaGVUT3BvVEdKMGRRUmFERlQxUDYxbHRJc29OamZJWVM5UUJSeXZzMDVzaUxzN3JYcWswYXZHb0YxZTFuNlhxYlBleEs4ZFBvekkrOXFOYU9QeUcrUHowZ3FpUG0zaE5NamwvOUppZSs1VWV3NXczbi85M2pGWG5ENnlvd1lCcGc5bEpUTTZBeUkyM2Vyd09Vb0dqSjd6Q2x5Z1g4MllzZzV3TkU2ejZ4ek5lVmtGaHlIcGU5NWlXMlNLazc2N0JvUHorT2o0MURRQVFUbHZLMFBraHAxTWRYZGZmT2gzMUx0aDdkdDNESFdMV1hLTUJZQS9XS3RsSGc5U3FQSzJaUmRjdDBjMi0tQlgyVzJITjVPbURqN2gxK1d5dmdQZz09--121f584b91d060b407193488b5341fc4919bfa28; _blog_app_session=VU0xeHFmL29hRTdBTWl6WExCZ2JGbHFwL2s1Qnh0QXpBajlsU2ZseHpDdjl3TzhHZzl0NHhVSFVLUktqRTRxejlYTXVFMW9rRllZSTJ3NTlUcHZHYkdhaFFObG43bkN5VkgwbmdzRWY0c21ZT3RJM0lFcXpCMHh1YjRqakpMdFFPZzc4b1dXLzRsQWc5QXJPMTdZNmwzajBOeG5kRHduYzdObFZSUDNMakFHUXNmU3k3MFdCYkRncU94cE0zcEVyOEN6dER2aXYwUGo2Mm44NW1Ub29sSzJ2RUxGVmV4V05oM2JUUHVjV1hhRT0tLUM4YUM3MUpPeWtDSEYxMTU1aStyR3c9PQ%3D%3D--f30b07b16552349bfb6d11fbae3afd1cbac32bcf; _todo_list_session=eER5TjRjMWdEL0p4eVY1SHFlcUdCYzhVNldhRk5qclVEWTJCSVFjdkNZcXFvT053VXRpU1NKdG9qb3dFdGdpMUwwcmxXbmJIMXVrbDBxSFVjZTNXcHBIbDRkTXhGaTRmTm90YXZ4d2plSWtuWWlwZGdMSkVMRkliSS8wajhVejJ1MC83Q0h3d2NuaTdmMC9WT3o4NTVnPT0tLWtmUlh5SzFiQ2llZHk0am15d3dzeVE9PQ%3D%3D--5a16fdce0a2c0afe942f70c3203334df3a64d2e8; _tts-reddit_session=WkxWcERrRUJFNURkTGxvR3h5VHpPa2FhWXJhc0RrUElIOFVuT1ZhQ3FGSXhta0ZnVm1GNlVUdnJmOUxIOE9aTUhUcS9hMGY0bFl2K1dyUEYvTlpaNlNjTjV4OHBvWW1YdzM0SFozUkZKQTd5YktMeHI3dXRDV21hN3piaGhyalh6b1EzSExmb0Vod1FRYkhPeU1meFVGaUhPVVM5cllPV3dRT2dsQlM4Ty9vT3VRSkdmcTBsZlFhNXBrYU1CWWlMUE5FSmZDam5DRjlUOGdOMjlHOW9TdVVSYlR4MVlFdWZ2b0dzYTJFajhsMD0tLWY5a1o3U1krKzRUK3pBNmc0bEsyS2c9PQ%3D%3D--458a23790e533b457ebbb80e9dd5bdf76e0de77a; _tweeter_session=ZFpCZHR2dklyd0ozUzJ4ZDBCWjhGZVJ1bFlvNGo0bmdIdkltalN4aDNmY1RsbmlhczR4cThsa3JJUGlFZ0JxcHFiUSsxOU5LbDhVdmtsb2ttWndpUWVMcXYzNEpEbXRpZ3JyOERrQytxMmoxT0FZd1orNDdQOEFGNFFqWllyWmJIdHE1RFF5aVY5MndoOGVmOUpMZTZFbEdJTjk2QzhUQWZXOEJNOCtXbWphM2QwS2NxRkhOUFl6ZTIrMDd6RHFJd2QyTDJkVEh5SmhqSnZvVjZZUllFbU5vOExXQmFGM2ppV2JXSXBXRUo3ZVY5ZG5ycEo0dnRnb0kxeitUT1JNWmhTZnNIMDVvbjV4emxQUDF5b2x2Njk3djREZmNza0NudDB4ZW0yay8xaytYS2QrU0cySzJ0ZzEvUUdhcEZwanBoN3o0OWpsaHVmYTc0dUY3U0R6VDN3PT0tLUE0Zy9mS0VmcGp2bXNDSVJ4UGQ2ZkE9PQ%3D%3D--e1ca4a8f11b7d639e0235fec0644adf6e4576888; _angular_rails_reddit_session=RVQ2anNFSE1qK3VGYjFyMzdTTnRXc1ZDM25JNkNqT25OT1ZTK3RWUXptUWtwSHZwVE1vOE5tUWJML2NKUDZVemRYcThicUpYYzJxejJab3RPanRNR21BSTZVM2NBVFRZeE94OE9QVzVhUTFFdUJ6WmljbTN4eFVQV1VKMkVyY3RjYlE5dkRyZVArelFNSTV5UWdqVTJBPT0tLTN4dUlHaVZXcW1wZFNER1JyOFBxWlE9PQ%3D%3D--67046be80e6a383c4ecf3d47bfb8b5d58f5ed7d1; _fittery_session=b1FVdGtyVTN5Sy9MOWdHTEJzU0RxYjBEeERteC9tTTd3ekFOZE02eXV3VHNTM29XV0F4dVhUb1ppTzNmdHZKZGRUSWVpU0lYTm1vQ045TFFCWDhKZldQTFJ1cWpvTkFiZlBIQnVuL0I4SGhIODA0bFNwK1diOVJXVnZ0MzNaekovcEN3dDI2cHdjN3lUSnVlVzdoYjY5a04wYXJiQk41aTc5TGVleExwZkZzdExGTDJrejJtTktiL0p4K3FreENBYnlPTW1WWXFSbEZMWWtidFdzMldDSDVyaG1acEM0OVhxREVlMUg0S0xWcGV2Q0dxTzNaODZWWmhvWWFrNW55SEJ3ZmtEMjR1YlpYSk5uV1Flem4wUjV4U0hSSUtyQlF0QUcvQkc5TGtBWUl1UFRNNEhzLzgrVlg0RmxMcGw3QW42UDVmUjVqQ1hPd0V1K1M1aXFFb0NnPT0tLUw1K0dHZXh6b3pPMDBNT1YwZFEyVFE9PQ%3D%3D--527a62a03427f1ed30709c0a8a591cadb7a26cea; _ladies-of-tts_session=OHEwdWNLVFJyRU8yQTEyVjZyNUp6YzdyUjNJSlVreU15dktVRk1QNlEzQ0xRcUFTUUx3M0hlTEZlUnE5MkNadmZwaWtqTUp0SVRQaGFZcHZ1TDh3am5wZ3J3MnBMaHVFOG5oeDZXTDBRb2VHcmVKZS9ORUpHSmFmcHg0V0dWKzdESGRkZnpZUGVoM3lvQU02VVBaalBnPT0tLVRPbTNQSkY3VUczUUk5UnQ1OUtZNkE9PQ%3D%3D--f48ce24828b13200003ee27dcc8717925dcfc9ce; _three-good-things_session=RWZ0NS92QVN2dWoxWkpzVk1RNEN6UmlXMlFhSnYyc0pXd1l1Q2NzMGFQM1BmMkJlM1gzMG9LeTFKY3I0L2NoUzJwRk1PZnprQUx6U3duUStYYkFBT055WkVRVVIxdlVkalFUaVNBaEdqSW9EM1ZSMUR5d0pUbDgxcUJ5cnZ5cDY5YkFhUlJYTStzZ0JINENTbnFjK2tGU1IxZEg2TWlnUGtuUjlvRXozbnVrcFdEZFlOQWdTREFVTCtOTHRhUW1MZDFWMXVSSDZwdXNmQWlHRlk1Q3ZsWmJWbjMwb0NjRDhNQk90L0YyY1RRST0tLVY2ZnZRemluWWNkY2ZyNTJONEpWNmc9PQ%3D%3D--0e7bf64b6d71d668d845f98f35c1f94d239aefc3; _my_site_session=MFE2NWZydk1Fa05PRHpwbWdDNzl3TXJZZHFEa01pdEFSQUdsSWpzN0F0dGx6cklacFZzV2hsaTdITWpubU5PUDdYU1ZZWkZEOUpWb1pIbDUyeDVHR0ZiNDZHU0U4K2V4QnU0K2pRTmdpdWNlUHFvTnZMQ3g3MHBDSEhjV2VKOWRoTEVFUm9NRWdIUzZ1YjFIaE9aVVlnPT0tLWpjVUVuaHJyM0JoWm1GUit0WmFWL2c9PQ%3D%3D--d7711f08ae193bd0528e10198728887b9eedc426; _rails-starter-kit_session=NmRveUJiZ0RMTTlRR003L1RrUE5lem5oMmRjdG5xMmtZcDRlUTFWRjBXNmNPMkFvT1RqSFBPd1pBQVBHSHRLSmg3Qk53WXZ3Ykp6bkQvT2lqa2dyQU5ZYXlJcXBnaEdabzhTSEJteHl5K1lBNzU2R1BMNGx6WGpFa1dOTVpOUS9mZ09LZWJYZlQwMjhRL2xiWFBnVU9BPT0tLUthVEdXNDlQZDREQTd0MWVkU093SUE9PQ%3D%3D--41cea213452b8234f53415d44c98bf55997633be; step-1=60; step-2=140; step-3=0; step-4=13; step-5=30; step-6=26; step-7=26; step-8=0; current-step=9; step-9=0; sid=111; __cypress.initial=false; __cypress.remoteHost=http://localhost:8000; best_fit=14 1/2, 34-35, Traditional',
        },
      })
      .then((res) => {
        expect(res.statusCode).toBe(200)
      })
    })

    // Set custom status message/reason phrase from http response
    // https://github.com/cypress-io/cypress/issues/16973
    it('set custom status message when reason phrase is set', function () {
      nock(t.server.remoteStates.current().origin)
      .post('/companies/validate', {
        payload: { name: 'Brian' },
      })
      .reply(400, function (uri, requestBody) {
        // nock attaches the response to the request at runtime, but its types leave it out
        if ('response' in this.req && this.req.response instanceof http.IncomingMessage) {
          this.req.response.statusMessage = 'This is the custom status message'
        }

        return {
          status: 400,
          message: 'This is the reply body',
        }
      })

      return t.rp({
        method: 'POST',
        url: 'http://localhost:8000/companies/validate',
        json: true,
        body: {
          payload: { name: 'Brian' },
        },
        headers: {
          'x-cypress-status': '400',
        },
      })
      .then((res) => {
        expect(res.statusCode).toBe(400)
        expect(res.statusMessage).toBe('This is the custom status message')
      })
    })

    // use default status message/reason phrase correspond to status code, from http response
    // https://github.com/cypress-io/cypress/issues/16973
    it('uses default status message when reason phrase is not set', function () {
      nock(t.server.remoteStates.current().origin)
      .post('/companies/validate', {
        payload: { name: 'Brian' },
      })
      .reply(400)

      return t.rp({
        method: 'POST',
        url: 'http://localhost:8000/companies/validate',
        json: true,
        body: {
          payload: { name: 'Brian' },
        },
        headers: {
          'x-cypress-status': '400',
        },
      })
      .then((res) => {
        expect(res.statusCode).toBe(400)
        expect(res.statusMessage).toBe('Bad Request')
      })
    })

    it('hands back 201 status codes', function () {
      nock(t.server.remoteStates.current().origin)
      .post('/companies/validate', {
        payload: { name: 'Brian' },
      })
      .reply(201)

      return t.rp({
        method: 'POST',
        url: 'http://localhost:8000/companies/validate',
        json: true,
        body: {
          payload: { name: 'Brian' },
        },
        headers: {
          'Cookie': '__cypress.initial=false',
        },
      })
      .then((res) => {
        expect(res.statusCode).toBe(201)
      })
    })
  })
})
