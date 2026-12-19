import type { Compiler, Compilation } from 'webpack'
import type webpack from 'webpack'
import type { EventEmitter } from 'events'
import fs from 'fs-extra'
import path from 'path'
import { isDeepStrictEqual, promisify } from 'node:util'

interface CypressCTWebpackPluginOptions {
  files: Cypress.Cypress['spec'][]
  projectRoot: string
  supportFile: string | false
  devServerEvents: EventEmitter
  webpack: typeof webpack
  indexHtmlFile: string
}

type CypressCTContextOptions = Omit<CypressCTWebpackPluginOptions, 'devServerEvents' | 'webpack'>

export interface CypressCTWebpackContext {
  _cypress: CypressCTContextOptions
}

/**
 * A webpack 5 compatible Cypress Component Testing Plugin
 *
 * @internal
 */
export class CypressCTWebpackPlugin {
  private files: Cypress.Cypress['spec'][] = []
  private supportFile: string | false
  private compilation: Compilation | null = null
  private compiler: Compiler | null = null
  private webpack: typeof webpack
  private indexHtmlFile: string

  private readonly projectRoot: string
  private readonly devServerEvents: EventEmitter

  constructor (options: CypressCTWebpackPluginOptions) {
    this.files = options.files
    this.supportFile = options.supportFile
    this.projectRoot = options.projectRoot
    this.devServerEvents = options.devServerEvents
    this.webpack = options.webpack
    this.indexHtmlFile = options.indexHtmlFile
  }

  private addLoaderContext = (loaderContext: object, module: any) => {
    (loaderContext as CypressCTWebpackContext)._cypress = {
      files: this.files,
      projectRoot: this.projectRoot,
      supportFile: this.supportFile,
      indexHtmlFile: this.indexHtmlFile,
    }
  }

  private beforeCompile = async (compilationParams: object, callback: () => void) => {
    if (!this.compilation) {
      callback()

      return
    }

    let files: Cypress.Spec[]
    let foundFiles: (Cypress.Spec | null)[]

    // onSpecsChange can replace the list while the checks are pending. Checking again until
    // the list holds still means this compile builds the newest list, filtered.
    do {
      files = this.files

      // Ensure we don't try to load files that have been removed from the file system
      // but have not yet been detected by the onSpecsChange handler
      foundFiles = await Promise.all(files.map(async (file) => {
        try {
          const exists = await fs.pathExists(file.absolute)

          return exists ? file : null
        } catch (e) {
          return null
        }
      }))
    } while (this.files !== files)

    this.files = foundFiles.filter((file) => file !== null) as Cypress.Spec[]

    callback()
  }

  /*
   * `webpack --watch` watches the existing specs and their dependencies for changes.
   * When new specs are created, we need to trigger a recompilation to add the new specs
   * as dependencies. Invalidating the watcher makes webpack-dev-middleware hold spec requests until the rebuild.
   * Without a watcher, this informs webpack that `component-index.html` has been "updated on disk",
   * causing a recompilation (and pulling the new specs in as dependencies). We use the component
   * index file because we know that it will be there since the project is using Component Testing.
   *
   * We were using `browser.js` before to cause a recompilation but we ran into an
   * issue with MacOS Ventura that will not allow us to write to files inside of our application bundle.
   *
   * See https://github.com/cypress-io/cypress/issues/24398
   */
  private onSpecsChange = async ({ specs, options }: { specs: Cypress.Cypress['spec'][], options?: { neededForJustInTimeCompile: boolean } }) => {
    if (!this.compilation || isDeepStrictEqual(specs, this.files)) {
      return
    }

    this.files = specs

    if (this.compiler?.watching) {
      this.compiler.watching.invalidate()

      return
    }

    const { inputFileSystem } = this.compilation
    const indexHtmlFilePath = path.isAbsolute(this.indexHtmlFile) ? this.indexHtmlFile : path.join(this.projectRoot, this.indexHtmlFile)
    const now = new Date()

    // webpack checks the index's timestamp through `inputFileSystem`, so a custom one such as memfs
    // has to be touched itself. Its type doesn't declare `utimes`, hence the check.
    if ('utimes' in inputFileSystem && typeof inputFileSystem.utimes === 'function') {
      await promisify(inputFileSystem.utimes).call(inputFileSystem, indexHtmlFilePath, now, now)

      return
    }

    await fs.promises.utimes(indexHtmlFilePath, now, now)
  }

  /**
   * The webpack compiler generates a new `compilation` each time it compiles, so
   * we have to apply hooks to it fresh each time
   *
   * @param compilation webpack 5 `Compilation`
   */
  private addCompilationHooks = (compilation: Compilation) => {
    this.compilation = compilation

    const loader = this.webpack.NormalModule.getCompilationHooks(compilation).loader

    loader.tap('CypressCTPlugin', this.addLoaderContext)
  }

  /**
   * The plugin's entrypoint, called once by webpack when the compiler is initialized.
   */
  apply (compiler: unknown): void {
    const _compiler = compiler as Compiler

    this.compiler = _compiler
    this.devServerEvents.on('dev-server:specs:changed', this.onSpecsChange)
    _compiler.hooks.beforeCompile.tapAsync('CypressCTPlugin', this.beforeCompile)
    _compiler.hooks.compilation.tap('CypressCTPlugin', (compilation) => this.addCompilationHooks(compilation))
    _compiler.hooks.done.tap('CypressCTPlugin', () => {
      this.devServerEvents.emit('dev-server:compile:success')
    })
  }
}
