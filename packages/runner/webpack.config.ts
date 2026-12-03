import { getCommonConfig, getSimpleConfig, getCopyWebpackPlugin } from '@packages/web-config/webpack.config.base'
import { HOST_MODULES_GLOBAL, HOST_MODULE_SPECIFIERS } from '@packages/types/src/host-modules'
import path from 'path'
import TerserPlugin from 'terser-webpack-plugin'
import type webpack from 'webpack'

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

// Every runner page holds the bundle's source text, so production builds ship it minified, with an
// external source map that DevTools loads only when it is open
const productionBundleConfig: webpack.Configuration = process.env.NODE_ENV === 'production' ? {
  devtool: 'source-map',
  optimization: {
    ...commonConfig.optimization,
    minimize: true,
    minimizer: [new TerserPlugin({
      terserOptions: {
        // stack frames name functions after their source identifiers, and the driver drops its own
        // frames by those names, so nothing is renamed or inlined
        mangle: false,
        compress: false,
        format: { ascii_only: true },
      },
      // ascii_only doesn't escape comments, and license headers such as jQuery.scrollTo's aren't ASCII
      extractComments: true,
    })],
  },
} : {}

const bundleOutput = {
  path: path.resolve(__dirname, 'dist'),
  filename: '[name].js',
  devtoolModuleFilenameTemplate: 'cypress://[namespace]/[resource-path]',
}

// Scoped to requests made from source-map's own files, so any other
// package that needs the rest of whatwg-url's API still gets it.
const sourceMapNativeUrlRule: webpack.RuleSetRule = {
  include: path.dirname(require.resolve('source-map/package.json', { paths: [path.dirname(require.resolve('@packages/driver/package.json'))] })),
  resolve: {
    alias: {
      'whatwg-url': path.resolve(__dirname, 'src/native-url.ts'),
    },
  },
}

const driverBundleModule: webpack.ModuleOptions = {
  ...commonConfig.module,
  rules: [...commonConfig.module.rules, sourceMapNativeUrlRule],
}

// Fails the build if whatwg-url is bundled again, which happens silently when
// sourceMapNativeUrlRule's `include` stops matching where source-map is installed.
const assertNoWhatwgUrlPlugin: webpack.WebpackPluginInstance = {
  apply (compiler) {
    compiler.hooks.compilation.tap('AssertNoWhatwgUrl', (compilation) => {
      compilation.hooks.finishModules.tap('AssertNoWhatwgUrl', (modules) => {
        for (const module of modules) {
          if (/[\\/]node_modules[\\/](?:whatwg-url|tr46)[\\/]/.test(module.identifier())) {
            compilation.errors.push(new compiler.webpack.WebpackError(`${module.identifier()} is bundled. source-map should resolve whatwg-url to src/native-url.ts, so check sourceMapNativeUrlRule's include path.`))

            return
          }
        }
      })
    })
  },
}

const mainConfig: webpack.Configuration = {
  ...commonConfig,
  ...productionBundleConfig,
  module: driverBundleModule,
  plugins: [...commonConfig.plugins, assertNoWhatwgUrlPlugin],
  entry: {
    cypress_runner: [path.resolve(__dirname, 'src/assert-host-modules.ts'), path.resolve(__dirname, 'src/index.ts')],
  },
  output: bundleOutput,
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
  ...productionBundleConfig,
  module: driverBundleModule,
  plugins: [...commonConfig.plugins, assertNoWhatwgUrlPlugin],
  entry: {
    cypress_cross_origin_runner: [path.resolve(__dirname, 'src/cross-origin.ts')],
  },
  output: bundleOutput,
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
