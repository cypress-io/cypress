import { EventEmitter } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { IndexHtmlTransformContext, MinimalPluginContextWithoutEnvironment, Plugin, PluginOption, ViteDevServer } from 'vite-8'
import type { ViteDevServerConfig } from '../../src/devServer.js'
import type { Vite } from '../../src/getVite.js'
import { Cypress } from '../../src/plugins/index.js'

const INIT_FILEPATH = fileURLToPath(new URL('../../client/initCypressTests.js', import.meta.url))

const INDEX_HTML_FILE = 'cypress/support/component-index.html'

// From @packages/scaffold-config's componentIndexHtmlGenerator
const INDEX_HTML = `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8">
    <meta http-equiv="X-UA-Compatible" content="IE=edge">
    <meta name="viewport" content="width=device-width,initial-scale=1.0">
    <title>Components App</title>
  </head>
  <body>
    <div data-cy-root></div>
  </body>
</html>
`

function isPlugin (option: PluginOption): option is Plugin {
  return !!option && typeof option === 'object' && 'name' in option
}

async function transformIndexHtml (option: PluginOption, html: string): Promise<string> {
  if (!isPlugin(option) || typeof option.transformIndexHtml !== 'function') {
    throw new Error('expected a plugin with a transformIndexHtml function')
  }

  // Safe because the hook reads neither its plugin context nor its transform context
  const result = await option.transformIndexHtml.call({} as MinimalPluginContextWithoutEnvironment, html, {} as IndexHtmlTransformContext)

  if (typeof result !== 'string') {
    throw new Error(`expected transformIndexHtml to return a string, got ${typeof result}`)
  }

  return result
}

async function configureServer (option: PluginOption, server: ViteDevServer): Promise<void> {
  if (!isPlugin(option) || typeof option.configureServer !== 'function') {
    throw new Error('expected a plugin with a configureServer function')
  }

  // Safe because the hook doesn't read its plugin context
  await option.configureServer.call({} as MinimalPluginContextWithoutEnvironment, server)
}

describe('cypress plugin', () => {
  let projectRoot: string
  let options: ViteDevServerConfig
  const vite = {} as Vite

  beforeEach(async () => {
    projectRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vite-dev-server-cypress-plugin-'))
    await fs.promises.mkdir(path.join(projectRoot, 'cypress/support'), { recursive: true })
    await fs.promises.writeFile(path.join(projectRoot, INDEX_HTML_FILE), INDEX_HTML)

    options = {
      specs: [],
      // Safe because the plugin reads only these three fields of the resolved config
      cypressConfig: {
        projectRoot,
        supportFile: false,
        indexHtmlFile: INDEX_HTML_FILE,
      } as Cypress.PluginConfigOptions,
      devServerEvents: new EventEmitter(),
    }
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.promises.rm(projectRoot, { recursive: true, force: true })
  })

  describe('transformIndexHtml', () => {
    it('injects the client loader at the end of the project index.html body', async () => {
      const loader = await fs.promises.readFile(INIT_FILEPATH, 'utf8')

      const html = await transformIndexHtml(Cypress(options, vite), '')

      const loaderIndex = html.indexOf(`<script>${loader}</script>`)

      expect(loaderIndex).toBeGreaterThan(html.indexOf('<div data-cy-root></div>'))
      expect(loaderIndex).toBeLessThan(html.lastIndexOf('</body>'))
    })

    it('moves script tags from the incoming html into the head', async () => {
      const preamble = '<script type="module">window.__vite_plugin_react_preamble_installed__ = true</script>'

      const html = await transformIndexHtml(Cypress(options, vite), preamble)

      expect(html.indexOf(preamble)).toBeGreaterThan(html.indexOf('<head>'))
      expect(html.indexOf(preamble)).toBeLessThan(html.indexOf('<meta charset="utf-8">'))
    })

    it('reads the client loader once, when the plugin is created', async () => {
      const readFile = vi.spyOn(fs.promises, 'readFile')
      const loaderReads = () => readFile.mock.calls.filter(([filePath]) => filePath === INIT_FILEPATH)

      const plugin = Cypress(options, vite)

      expect(loaderReads()).toHaveLength(1)

      await transformIndexHtml(plugin, '')
      await transformIndexHtml(plugin, '')

      expect(loaderReads()).toHaveLength(1)
    })
  })

  describe('configureServer', () => {
    let use: ReturnType<typeof vi.fn>
    let server: ViteDevServer

    beforeEach(() => {
      use = vi.fn()
      // Safe because the hook touches only server.middlewares while it runs
      server = { middlewares: { use } } as unknown as ViteDevServer
    })

    it('serves index.html once the client loader is read', async () => {
      await configureServer(Cypress(options, vite), server)

      expect(use).toHaveBeenCalledWith('/index.html', expect.any(Function))
    })

    it('rejects with the read error when the client loader cannot be read', async () => {
      const missingFilePath = path.join(projectRoot, 'client/initCypressTests.js')
      const readError = await fs.promises.readFile(missingFilePath, 'utf8').catch((err: unknown) => err)
      const originalReadFile = fs.promises.readFile
      const onUnhandledRejection = vi.fn()

      // Not vi.spyOn: a spy attaches handlers to the promise it returns, which
      // would hide the unhandled rejection this test looks for
      fs.promises.readFile = ((filePath: fs.PathLike, ...args: [BufferEncoding]) => {
        return filePath === INIT_FILEPATH ? Promise.reject(readError) : originalReadFile(filePath, ...args)
      }) as typeof fs.promises.readFile

      process.on('unhandledRejection', onUnhandledRejection)

      try {
        const plugin = Cypress(options, vite)

        // Vite runs configureServer some time after it creates the plugin
        await new Promise((resolve) => setImmediate(resolve))

        await expect(configureServer(plugin, server)).rejects.toThrow(`ENOENT: no such file or directory, open '${missingFilePath}'`)
        expect(use).not.toHaveBeenCalled()
        expect(onUnhandledRejection).not.toHaveBeenCalled()
      } finally {
        fs.promises.readFile = originalReadFile
        process.off('unhandledRejection', onUnhandledRejection)
      }
    })
  })
})
