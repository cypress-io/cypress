import { getCommonConfig, getSimpleConfig, getCopyWebpackPlugin } from '@packages/web-config/webpack.config.base'
import { HOST_MODULES_GLOBAL, HOST_MODULE_SPECIFIERS } from '@packages/types/src/host-modules'
import path from 'path'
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

const driverDir = path.dirname(require.resolve('@packages/driver/package.json'))

// Scoped to requests made from source-map's own files, so any other
// package that needs the rest of whatwg-url's API still gets it.
const sourceMapNativeUrlRule: webpack.RuleSetRule = {
  include: path.dirname(require.resolve('source-map/package.json', { paths: [driverDir] })),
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

function assertNotBundledPlugin (name: string, pattern: RegExp, hint: string): webpack.WebpackPluginInstance {
  return {
    apply (compiler) {
      compiler.hooks.compilation.tap(name, (compilation) => {
        compilation.hooks.finishModules.tap(name, (modules) => {
          for (const module of modules) {
            if (pattern.test(module.identifier())) {
              compilation.errors.push(new compiler.webpack.WebpackError(`${module.identifier()} is bundled. ${hint}`))

              return
            }
          }
        })
      })
    },
  }
}

// Fails the build if whatwg-url is bundled again, which happens silently when
// sourceMapNativeUrlRule's `include` stops matching where source-map is installed.
const assertNoWhatwgUrlPlugin = assertNotBundledPlugin(
  'AssertNoWhatwgUrl',
  /[\\/]node_modules[\\/](?:whatwg-url|tr46)[\\/]/,
  'source-map should resolve whatwg-url to src/native-url.ts, so check sourceMapNativeUrlRule\'s include path.',
)

// Points `nise` at its source instead of the prebuilt `nise.js` its `module`
// field names, which inlines its own lolex, samsam and text-encoding polyfill.
// From source, nise shares sinon's lolex and samsam. The polyfill resolves to
// an empty module: nise only loads it when `TextEncoder` is missing, and every
// supported browser has `TextEncoder`. nise is resolved from sinon's directory
// so the alias picks the copy sinon itself would load.
const niseAliases = {
  'nise$': require.resolve('nise/lib/index.js', { paths: [path.dirname(require.resolve('sinon/package.json', { paths: [driverDir] }))] }),
  '@sinonjs/text-encoding$': false as const,
}

// Fails the build if nise's prebuilt bundle or the polyfill is bundled again,
// which happens silently when sinon stops importing them by the bare names
// niseAliases matches.
const assertNoPrebuiltNisePlugin = assertNotBundledPlugin(
  'AssertNoPrebuiltNise',
  /[\\/]node_modules[\\/](?:nise[\\/]nise\.js\b|@sinonjs[\\/]text-encoding[\\/])/,
  'nise should resolve to nise/lib/index.js and @sinonjs/text-encoding to an empty module, so check niseAliases.',
)

const driverBundlePlugins = [...commonConfig.plugins, assertNoWhatwgUrlPlugin, assertNoPrebuiltNisePlugin]

const mainConfig: webpack.Configuration = {
  ...commonConfig,
  module: driverBundleModule,
  plugins: driverBundlePlugins,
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
    ...niseAliases,
  },
}

const crossOriginConfig: webpack.Configuration = {
  ...commonConfig,
  module: driverBundleModule,
  plugins: driverBundlePlugins,
  entry: {
    cypress_cross_origin_runner: [path.resolve(__dirname, 'src/cross-origin.ts')],
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
  },
  resolve: {
    ...commonConfig.resolve,
    alias: niseAliases,
  },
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
