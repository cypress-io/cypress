import debugLib from 'debug'
import fs from 'fs'
import path from 'path'
import type { Configuration as WebpackDevServer5Configuration } from 'webpack-dev-server'
import type { WebpackDevServerConfig } from './devServer'
import type { SourceRelativeWebpackResult } from './helpers/sourceRelativeWebpackModules'
import { makeWebpackConfig } from './makeWebpackConfig'
import { isWebpackBundleAnalyzerEnabled } from './util'

const debug = debugLib('cypress:webpack-dev-server:start')

/**
 * Takes the webpack / webpackDevServer modules, the configuration provide
 * from the framework override (if any), and the configuration provided
 * from the user config (if any) and makes the final config we want to
 * serve into webpack
 */
export interface CreateFinalWebpackConfig {
  /**
   * Initial config passed to devServer
   */
  devServerConfig: WebpackDevServerConfig
  /**
   * Result of sourcing the webpack from the
   */
  sourceWebpackModulesResult: SourceRelativeWebpackResult
  /**
   * Framework-specific config overrides
   */
  frameworkConfig?: unknown
}

export async function createWebpackDevServer (
  config: CreateFinalWebpackConfig,
) {
  const {
    sourceWebpackModulesResult: {
      webpack: {
        module: webpack,
      },
      webpackDevServer: {
        majorVersion: webpackDevServerMajorVersion,
      },
    },
  } = config

  const finalWebpackConfig = await makeWebpackConfig(config)
  const webpackCompiler = webpack(finalWebpackConfig)

  if (webpackDevServerMajorVersion === 5 || webpackDevServerMajorVersion === 6) {
    debug(`using webpack-dev-server v${webpackDevServerMajorVersion}`)

    return webpackDevServer5(config, webpackCompiler, finalWebpackConfig)
  }

  throw new Error(`Unsupported webpackDevServer version ${webpackDevServerMajorVersion}`)
}

function webpackDevServer5 (
  config: CreateFinalWebpackConfig,
  compiler: object,
  finalWebpackConfig: Record<string, any>,
) {
  const { devServerConfig: { cypressConfig: { devServerPublicPathRoute } } } = config
  const isOpenMode = !config.devServerConfig.cypressConfig.isTextTerminal
  const WebpackDevServer = config.sourceWebpackModulesResult.webpackDevServer.module
  const webpackDevServerConfig: WebpackDevServer5Configuration = {
    host: '127.0.0.1',
    port: 'auto',
    // The watcher only drives live reload, and with no `public/` it watches the project
    // root with no error listener, so a failed fs.watch (e.g. EMFILE) crashes the config process
    static: { watch: isOpenMode && fs.existsSync(path.join(process.cwd(), 'public')) },
    ...finalWebpackConfig.devServer,
    devMiddleware: {
      publicPath: devServerPublicPathRoute,
      stats: finalWebpackConfig.stats ?? 'minimal',
      ...(isWebpackBundleAnalyzerEnabled() ? {
        // the bundle needs to be written to disk in order to determine source map sizes
        writeToDisk: true,
      } : {}),
    },
    hot: false,
    // Only enable file watching & reload when executing tests in `open` mode
    liveReload: isOpenMode,
  }

  debug(WebpackDevServer)
  debug(webpackDevServerConfig)

  const server = new WebpackDevServer(webpackDevServerConfig, compiler)

  debug(server)

  return {
    server,
    compiler,
  }
}
