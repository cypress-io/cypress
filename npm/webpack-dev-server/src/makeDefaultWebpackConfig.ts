import path from 'path'
import debugLib from 'debug'
import type { Configuration } from 'webpack'
import type { CreateFinalWebpackConfig } from './createWebpackDevServer'
import { CypressCTWebpackPlugin } from './CypressCTWebpackPlugin'
import { isWebpackBundleAnalyzerEnabled, WBADebugNamespace } from './util'
import { BundleAnalyzerPlugin } from 'webpack-bundle-analyzer'

const debug = debugLib('cypress:webpack-dev-server:makeDefaultWebpackConfig')

const OUTPUT_PATH = path.join(__dirname, 'dist')

const OsSeparatorRE = RegExp(`\\${path.sep}`, 'g')
const posixSeparator = '/'

type WatchIgnored = NonNullable<Configuration['watchOptions']>['ignored']

const escapeRegExp = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// `/app/[work]/screenshots` becomes `/app/?work?/screenshots`: watchpack's globs have no escape syntax, and `?` matches any one character, including the original
const escapeGlob = (str: string) => str.replace(/[[\]{}*?]/g, '?')

// Webpack takes either a RegExp or glob strings for `ignored`, not a mix of the two
function ignoreCypressOutputFolders (userIgnored: WatchIgnored, folders: (string | false | undefined | null)[]): WatchIgnored {
  // watchpack matches against paths with backslashes converted to forward slashes
  const posixFolders = folders.filter((folder): folder is string => !!folder).map((folder) => folder.replace(/\\/g, posixSeparator))

  if (!posixFolders.length) {
    return userIgnored
  }

  if (typeof userIgnored === 'string' || Array.isArray(userIgnored)) {
    return [userIgnored].flat().concat(posixFolders.map(escapeGlob))
  }

  const foldersSource = `^(?:${posixFolders.map(escapeRegExp).join('|')})(?:$|/)`

  if (userIgnored instanceof RegExp) {
    return new RegExp(`(?:${userIgnored.source})|${foldersSource}`, userIgnored.flags)
  }

  return new RegExp(foldersSource)
}

export function makeCypressWebpackConfig (
  config: CreateFinalWebpackConfig,
  userWatchIgnored?: WatchIgnored,
): Configuration {
  const {
    devServerConfig: {
      cypressConfig: {
        port,
        projectRoot,
        devServerPublicPathRoute,
        supportFile,
        indexHtmlFile,
        isTextTerminal: isRunMode,
        screenshotsFolder,
        videosFolder,
        downloadsFolder,
      },
      specs: files,
      devServerEvents,
      framework,
    },
    sourceWebpackModulesResult: {
      webpack: {
        module: webpack,
        majorVersion: webpackMajorVersion,
      },
      htmlWebpackPlugin: {
        module: HtmlWebpackPlugin,
        majorVersion: htmlWebpackPluginVersion,
        importPath: htmlWebpackPluginImportPath,
      },
      webpackDevServer: {
        majorVersion: webpackDevServerMajorVersion,
      },
    },
  } = config

  const webpackDevServerPort = port ?? undefined

  debug(`Using HtmlWebpackPlugin version ${htmlWebpackPluginVersion} from ${htmlWebpackPluginImportPath}`)

  const optimization: Record<string, any> = {
    // To prevent files from being tree shaken by webpack, we set optimization.sideEffects: false ensuring that
    // webpack does not recognize the sideEffects flag in the package.json and thus files are not unintentionally
    // dropped during testing in production mode.
    sideEffects: false,
    splitChunks: {
      chunks: 'all',
    },
  }

  if (webpackMajorVersion === 5) {
    optimization.emitOnErrors = true
  } else {
    optimization.noEmitOnErrors = false
  }

  const publicPath = (path.sep === posixSeparator)
    ? path.join(devServerPublicPathRoute, posixSeparator)
    // The second line here replaces backslashes on windows with posix compatible slash
    // See https://github.com/cypress-io/cypress/issues/16097
    : path.join(devServerPublicPathRoute, posixSeparator)
    .replace(OsSeparatorRE, posixSeparator)

  const finalConfig = {
    mode: 'development',
    optimization,
    output: {
      filename: '[name].js',
      path: OUTPUT_PATH,
      publicPath,
    },
    plugins: [
      new (HtmlWebpackPlugin as typeof import('html-webpack-plugin-5'))({
        template: indexHtmlFile ? path.isAbsolute(indexHtmlFile) ? indexHtmlFile : path.join(projectRoot, indexHtmlFile) : undefined,
        // Angular generates all of it's scripts with <script type="module">. Live-reloading breaks without this option.
        // We need to manually set the base here to `/__cypress/src/` so that static assets load with our proxy
        ...(framework === 'angular' ? { scriptLoading: 'module', base: '/__cypress/src/' } : {}),
      }),
      new CypressCTWebpackPlugin({
        files,
        projectRoot,
        devServerEvents,
        supportFile,
        webpack,
        indexHtmlFile,
      }),
      ...(isWebpackBundleAnalyzerEnabled() ? [new BundleAnalyzerPlugin()] : []),
    ],
    devtool: 'inline-source-map',
  } as any

  if (isWebpackBundleAnalyzerEnabled()) {
    debugLib(WBADebugNamespace)('webpack-bundle-analyzer is enabled.')
  }

  if (isRunMode) {
    finalConfig.watchOptions = {
      ignored: '**/*',
    }
  } else {
    const ignored = ignoreCypressOutputFolders(userWatchIgnored, [screenshotsFolder, videosFolder, downloadsFolder])

    if (ignored) {
      finalConfig.watchOptions = { ignored }
    }
  }

  if (webpackDevServerMajorVersion === 4) {
    return {
      ...finalConfig,
      devServer: {
        port: webpackDevServerPort,
        client: {
          overlay: false,
        },
      },
    }
  }

  // default is webpack-dev-server v5
  return {
    ...finalConfig,
    devServer: {
      port: webpackDevServerPort,
      client: {
        overlay: false,
      },
    },
  }
}
