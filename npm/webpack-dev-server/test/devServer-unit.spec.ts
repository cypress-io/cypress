import { expect, it, describe, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createModuleMatrixResult } from './test-helpers/createModuleMatrixResult'
import EventEmitter from 'events'
import debug from 'debug'

const cypressConfig = {
  projectRoot: path.join(__dirname, 'test-fixtures'),
  devServerPublicPathRoute: path.join(__dirname, './test-public-path'),
  indexHtmlFile: path.join(__dirname, 'component-index.html'),
} as Cypress.PluginConfigOptions

vi.mock('../src/helpers/sourceRelativeWebpackModules', async (importActual) => {
  const actual = await importActual()

  return {
    // @ts-expect-error - importActual() returns unknown, which cannot be spread
    ...actual,
    sourceDefaultWebpackDependencies: vi.fn(),
  }
})

describe('devServer', { timeout: 10000 }, function () {
  it('creates a new devServer webpack5, webpackDevServer5', async () => {
    const sourceRelativeWebpackModules = await import('../src/helpers/sourceRelativeWebpackModules')

    vi.mocked(sourceRelativeWebpackModules.sourceDefaultWebpackDependencies).mockReturnValue(createModuleMatrixResult({
      webpack: 5,
      webpackDevServer: 5,
    }))

    const { devServer } = await import('../src/devServer')

    const result = await devServer.create({
      specs: [],
      cypressConfig,
      webpackConfig: {},
      devServerEvents: new EventEmitter(),
    })

    const webpackDevServer = await import('webpack-dev-server')

    expect(result.server).toBeInstanceOf(webpackDevServer.default)
    expect(result.version).toEqual(5)
  })

  it('creates a new devServer webpack5, webpackDevServer6', async () => {
    const sourceRelativeWebpackModules = await import('../src/helpers/sourceRelativeWebpackModules')

    vi.mocked(sourceRelativeWebpackModules.sourceDefaultWebpackDependencies).mockReturnValue(createModuleMatrixResult({
      webpack: 5,
      webpackDevServer: 6,
    }))

    const { devServer } = await import('../src/devServer')

    const result = await devServer.create({
      specs: [],
      cypressConfig,
      webpackConfig: {},
      devServerEvents: new EventEmitter(),
    })

    // webpack-dev-server 6 ships separate ESM and CommonJS builds, and Cypress loads the CommonJS one
    expect(result.server).toBeInstanceOf(require('webpack-dev-server-6'))
    expect(result.version).toEqual(6)
  })

  describe('static files', () => {
    const WEBPACK_DEV_SERVER_VERSIONS: (5 | 6)[] = [5, 6]
    let projectDir: string

    beforeEach(async () => {
      projectDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cy-wds-static-'))
      vi.spyOn(process, 'cwd').mockReturnValue(projectDir)
    })

    afterEach(async () => {
      vi.mocked(process.cwd).mockRestore()
      await fs.promises.rm(projectDir, { recursive: true, force: true })
    })

    const createServer = async (version: 5 | 6, options: { isTextTerminal?: boolean, webpackConfig?: Record<string, any> } = {}) => {
      const sourceRelativeWebpackModules = await import('../src/helpers/sourceRelativeWebpackModules')

      vi.mocked(sourceRelativeWebpackModules.sourceDefaultWebpackDependencies).mockReturnValue(createModuleMatrixResult({
        webpack: 5,
        webpackDevServer: version,
      }))

      const { devServer } = await import('../src/devServer')

      const result = await devServer.create({
        specs: [],
        cypressConfig: { ...cypressConfig, isTextTerminal: options.isTextTerminal ?? false },
        webpackConfig: options.webpackConfig ?? {},
        devServerEvents: new EventEmitter(),
      })

      // @ts-expect-error - options isn't typed
      return result.server.options.static
    }

    WEBPACK_DEV_SERVER_VERSIONS.forEach((version) => {
      it(`watches public/ in open mode when it exists for webpack-dev-server v${version}`, async () => {
        await fs.promises.mkdir(path.join(projectDir, 'public'))

        expect(await createServer(version)).toEqual({ watch: true })
      })

      it(`does not watch in open mode without public/ for webpack-dev-server v${version}`, async () => {
        expect(await createServer(version)).toEqual({ watch: false })
      })

      it(`does not watch public/ in run mode for webpack-dev-server v${version}`, async () => {
        await fs.promises.mkdir(path.join(projectDir, 'public'))

        expect(await createServer(version, { isTextTerminal: true })).toEqual({ watch: false })
      })

      it(`keeps the user's static option for webpack-dev-server v${version}`, async () => {
        const userStatic = { directory: path.join(__dirname, 'fixtures', 'assets'), watch: true }

        expect(await createServer(version, { webpackConfig: { devServer: { static: userStatic } } })).toEqual(userStatic)
      })
    })
  })

  // Writing to disk includes the correct source map size, where the difference will be made up from stat size vs parsed size
  // This is critical if a user is trying to debug to determine if they have large source maps or other large files in their dev-server under test
  describe('writes to disk if DEBUG=cypress-verbose:webpack-dev-server:bundle-analyzer is set', async () => {
    const WEBPACK_DEV_SERVER_VERSIONS: (5)[] = [5]

    beforeEach(() => {
      debug.enable('cypress-verbose:webpack-dev-server:bundle-analyzer')
    })

    afterEach(() => {
      debug.disable()
    })

    WEBPACK_DEV_SERVER_VERSIONS.forEach((version) => {
      it(`works for webpack-dev-server v${version}`, async () => {
        const sourceRelativeWebpackModules = await import('../src/helpers/sourceRelativeWebpackModules')

        vi.mocked(sourceRelativeWebpackModules.sourceDefaultWebpackDependencies).mockReturnValue(createModuleMatrixResult({
          webpack: version,
          webpackDevServer: version,
        }))

        const { devServer } = await import('../src/devServer')

        const result = await devServer.create({
          specs: [],
          cypressConfig,
          webpackConfig: {},
          devServerEvents: new EventEmitter(),
        })

        // @ts-expect-error - options isn't typed
        expect(result.server.options.devMiddleware.writeToDisk).toBe(true)
      })
    })
  })
})
