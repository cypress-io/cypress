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
  module: driverBundleModule,
  plugins: [...commonConfig.plugins, assertNoWhatwgUrlPlugin],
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
  module: driverBundleModule,
  plugins: [...commonConfig.plugins, assertNoWhatwgUrlPlugin],
  entry: {
    cypress_cross_origin_runner: [path.resolve(__dirname, 'src/cross-origin.ts')],
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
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

const remoteAutInjectionConfig: webpack.Configuration = {
  ...getSimpleConfig(),
  mode: 'production',
  entry: {
    injection_remote_aut: [path.resolve(__dirname, 'injection/remote-aut.ts')],
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
  },
}

// The server sends this bundle to the AUT every time a page loads in Firefox and
// WebKit, and evaluating it there takes longer the more code it has, so it leaves
// out what the agent never runs and is minified in production.
const remoteAgentConfig: webpack.Configuration = {
  ...commonConfig,
  entry: {
    cypress_remote_agent: [path.resolve(__dirname, '../driver/src/remote/agent/index.ts')],
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
  },
  resolve: {
    ...commonConfig.resolve,
    alias: {
      // error_utils only inspects a chai assertion's values, and the agent makes no assertions
      chai: false,
      // stack_utils maps stacks to the spec's source, which the driver does with the agent's errors
      'source-map': false,
      // ensure only compares origins in a check the driver runs, not the agent
      '@packages/network-tools': false,
    },
  },
  optimization: {
    ...commonConfig.optimization,
    minimize: process.env.NODE_ENV === 'production',
  },
}

const remoteClockConfig: webpack.Configuration = {
  ...commonConfig,
  // runs in the AUT's main world, where a Content-Security-Policy may forbid the eval the dev build wraps modules in
  plugins: commonConfig.plugins.filter((plugin) => !plugin.evalDevToolPlugin),
  entry: {
    cypress_remote_clock: [path.resolve(__dirname, '../driver/src/remote/clock/index.ts')],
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
    remoteAutInjectionConfig,
    remoteAgentConfig,
    remoteClockConfig,
  ]
}
