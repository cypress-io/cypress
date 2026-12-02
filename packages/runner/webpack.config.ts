import { getCommonConfig, getSimpleConfig, getCopyWebpackPlugin } from '@packages/web-config/webpack.config.base'
import { HOST_MODULES_GLOBAL, HOST_MODULE_SPECIFIERS } from '@packages/types/src/host-modules'
import path from 'path'
import zlib from 'zlib'
import webpack from 'webpack'

const commonConfig = getCommonConfig()
const CopyWebpackPlugin = getCopyWebpackPlugin()

const [babelLoader] = commonConfig.module.rules.flatMap(({ use }) => {
  return use && !Array.isArray(use) && use.loader.includes('babel-loader') ? [use] : []
})

const prismPlugin = [require.resolve('babel-plugin-prismjs'), {
  'languages': ['javascript', 'typescript', 'jsx', 'tsx'],
  'plugins': ['line-numbers', 'line-highlight'],
  'theme': 'default',
  'css': false,
}]

// @ts-expect-error - plugins is typed from web-config's own entries, none of which take prism's options
babelLoader.options.plugins.push(prismPlugin)

// Writes `<asset>.br` and `<asset>.gz` next to each JS and CSS asset, which
// the server's runner controller serves instead of compressing on every
// request. Only production builds pay for maximum-quality compression.
class PrecompressPlugin {
  apply (compiler: webpack.Compiler) {
    compiler.hooks.thisCompilation.tap('PrecompressPlugin', (compilation) => {
      compilation.hooks.processAssets.tap({ name: 'PrecompressPlugin', stage: webpack.Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_TRANSFER }, (assets) => {
        for (const [name, asset] of Object.entries(assets)) {
          if (!/\.(?:js|css)$/.test(name)) continue

          const source = asset.buffer()

          compilation.emitAsset(`${name}.br`, new webpack.sources.RawSource(zlib.brotliCompressSync(source, {
            params: {
              [zlib.constants.BROTLI_PARAM_QUALITY]: zlib.constants.BROTLI_MAX_QUALITY,
              [zlib.constants.BROTLI_PARAM_SIZE_HINT]: source.length,
            },
          })))

          compilation.emitAsset(`${name}.gz`, new webpack.sources.RawSource(zlib.gzipSync(source, { level: zlib.constants.Z_BEST_COMPRESSION })))
        }
      })
    })
  }
}

const precompressPlugins = process.env.NODE_ENV === 'production' ? [new PrecompressPlugin()] : []

const mainConfig: webpack.Configuration = {
  ...commonConfig,
  entry: {
    cypress_runner: [path.resolve(__dirname, 'src/assert-host-modules.ts'), path.resolve(__dirname, 'src/index.ts')],
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
  },
  externalsType: 'window',
  externals: Object.fromEntries(HOST_MODULE_SPECIFIERS.map((specifier) => [specifier, [HOST_MODULES_GLOBAL, specifier]])),
}

// The runner and reporter compile against their own react, react-dom and mobx
// but run against the app's copies, so all three packages must resolve the
// same versions.
function assertHostModuleVersionsMatch () {
  const packageName = (specifier: string) => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
  const packageNames = [...new Set(HOST_MODULE_SPECIFIERS.map(packageName))]
  const consumers = ['app', 'runner', 'reporter']

  for (const name of packageNames) {
    const versions = consumers.map((consumer) => {
      const manifest = require.resolve(`${name}/package.json`, { paths: [path.resolve(__dirname, '..', consumer)] })
      const { version } = require(manifest)

      if (typeof version !== 'string') {
        throw new Error(`${manifest} has no version`)
      }

      return { consumer, version }
    })

    if (new Set(versions.map(({ version }) => version)).size > 1) {
      const found = versions.map(({ consumer, version }) => `${consumer}: ${version}`).join(', ')

      throw new Error(`${name} must resolve to one version for app, runner and reporter, which share it at runtime. Found ${found}`)
    }
  }
}

mainConfig.resolve = {
  ...mainConfig.resolve,
  alias: {
    'bluebird': require.resolve('bluebird'),
    'lodash': require.resolve('lodash'),
  },
}

const crossOriginConfig: webpack.Configuration = {
  ...commonConfig,
  entry: {
    cypress_cross_origin_runner: [path.resolve(__dirname, 'src/cross-origin.ts')],
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
  },
  plugins: [...commonConfig.plugins, ...precompressPlugins],
}

const mainInjectionConfig: webpack.Configuration = {
  ...getSimpleConfig(),
  mode: 'production',
  entry: {
    injection: [path.resolve(__dirname, 'injection/main.ts')],
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
  },
}

const crossOriginInjectionConfig: webpack.Configuration = {
  ...getSimpleConfig(),
  mode: 'production',
  entry: {
    injection_cross_origin: [path.resolve(__dirname, 'injection/cross-origin.ts')],
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
  },
}

export default async function () {
  assertHostModuleVersionsMatch()

  const cyIcons = await import('@packages/icons')

  mainConfig.plugins = [
    ...mainConfig.plugins,
    ...precompressPlugins,
    new CopyWebpackPlugin({
      patterns: [{
        from: cyIcons.getPathToFavicon('favicon.ico'),
      }],
    }),
  ]

  return [
    mainConfig,
    mainInjectionConfig,
    crossOriginConfig,
    crossOriginInjectionConfig,
  ]
}
