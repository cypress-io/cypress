import { getCommonConfig, getSimpleConfig, getCopyWebpackPlugin } from '@packages/web-config/webpack.config.base'
import { toAscii } from '@packages/web-config/ascii-only'
import { HOST_MODULES_GLOBAL, HOST_MODULE_SPECIFIERS } from '@packages/types/src/host-modules'
import { existsSync } from 'fs'
import { glob, readdir, rm } from 'fs/promises'
import { getPackageDetailsFromPatchFilename } from 'patch-package/dist/PackageDetails'
import path from 'path'
import TerserPlugin from 'terser-webpack-plugin'
import type webpack from 'webpack'
import { promisify } from 'util'
import zlib from 'zlib'

const brotliCompress = promisify(zlib.brotliCompress)
const gzip = promisify(zlib.gzip)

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

const rootDir = path.resolve(__dirname, '../..')
const driverDir = path.resolve(__dirname, '../driver')

function packageDir (name: string, fromDir: string) {
  return path.dirname(require.resolve(`${name}/package.json`, { paths: [fromDir] }))
}

const dedupedCopies = new Set<string>()

// Swapping one copy for another only keeps behavior while both are the same
// version, so fail the build once a dependency bump makes them diverge.
function checkDedupe (name: string, fromDir: string, toDir: string) {
  const fromVersion = require(path.join(fromDir, 'package.json')).version
  const toVersion = require(path.join(toDir, 'package.json')).version

  if (fromVersion !== toVersion) {
    throw new Error(`${name} is deduplicated from ${fromDir} (${fromVersion}) to ${toDir} (${toVersion}). Remove or update its entry in the runner's webpack config.`)
  }

  dedupedCopies.add(fromDir).add(toDir)
}

// A version match doesn't make two copies identical once patch-package has
// changed one of them, and swapping in the other would drop the patch. A patch
// named `mocha++debug++ms+2.1.3.dev.patch` changes
// `node_modules/mocha/node_modules/debug/node_modules/ms` beside its `patches`
// directory. Reusing patch-package's parser keeps nested and numbered patch
// names resolving to the directory it applies them to.
async function assertDedupedCopiesUnpatched () {
  for await (const patch of glob(['patches/*.patch', '*/patches/*.patch', 'packages/*/patches/*.patch'], { cwd: rootDir })) {
    const details = getPackageDetailsFromPatchFilename(path.basename(patch))
    const patchedDir = details && path.join(rootDir, path.dirname(path.dirname(patch)), details.path)

    if (patchedDir && dedupedCopies.has(patchedDir)) {
      throw new Error(`${patch} patches ${patchedDir}, which the runner's webpack config deduplicates with an unpatched copy. Remove its dedupe entry.`)
    }
  }
}

// `/repo/node_modules/@scope/pkg/lib/index.js` becomes `/repo/node_modules/@scope/pkg`.
function packageRootOf (file: string) {
  const parts = file.split(path.sep)
  const index = parts.lastIndexOf('node_modules')

  if (index === -1) {
    return undefined
  }

  const nameLength = parts[index + 1]?.startsWith('@') ? 2 : 1

  return parts.slice(0, index + 1 + nameLength).join(path.sep)
}

// Fails the build when one version of a package is bundled from two install
// paths, as happens when a new driver dependency duplicates a hoisted one or a
// dedupe entry stops matching where its package is installed.
const assertNoDuplicatePackagesPlugin: webpack.WebpackPluginInstance = {
  apply (compiler) {
    compiler.hooks.compilation.tap('AssertNoDuplicatePackages', (compilation) => {
      compilation.hooks.finishModules.tap('AssertNoDuplicatePackages', (modules) => {
        const rootsByPackage = new Map<string, Set<string>>()

        for (const module of modules) {
          const resource = module instanceof compiler.webpack.NormalModule ? module.nameForCondition() : null
          const root = resource ? packageRootOf(resource) : undefined

          if (root) {
            const manifestPath = path.join(root, 'package.json')
            const manifest: { name?: string, version?: string } = existsSync(manifestPath) ? require(manifestPath) : {}
            // Without a name and version to compare, a root can't be another
            // package's duplicate, so it gets a key of its own.
            const key = manifest.name && manifest.version ? `${manifest.name}@${manifest.version}` : root

            rootsByPackage.set(key, (rootsByPackage.get(key) ?? new Set()).add(root))
          }
        }

        for (const [key, roots] of rootsByPackage) {
          if (roots.size > 1) {
            compilation.errors.push(new compiler.webpack.WebpackError(`${key} is bundled from ${[...roots].join(' and ')}. Deduplicate it in the runner's webpack config.`))
          }
        }
      })
    })
  },
}

// The driver nohoists all of its dependencies, so a package it shares with a
// hoisted one, such as common-tags with @packages/config, is installed twice at
// the same version. Each redirect applies only to the modules of the `issuer`
// package, not those in its own node_modules: their requests for `name` load
// the copy that `target` resolves, so the driver's `import debug from 'debug'`
// loads the root copy. Requests from anywhere else are untouched, so mocha
// still loads its own nested debug. The driver's redirects cover its specs as
// well as its source, because the driver's spec preprocessor reuses this config
// and a spec would otherwise load a second copy beside the source it imports.
const dedupes = [
  { name: 'common-tags', issuer: driverDir, target: rootDir },
  { name: 'debug', issuer: driverDir, target: rootDir },
  { name: 'lodash', issuer: driverDir, target: rootDir },
  { name: 'minimatch', issuer: driverDir, target: rootDir },
  { name: 'url-parse', issuer: driverDir, target: rootDir },
  { name: 'ms', issuer: packageDir('debug', packageDir('mocha', driverDir)), target: rootDir },
  { name: 'punycode', issuer: packageDir('url', rootDir), target: driverDir },
  {
    name: 'type-detect',
    issuer: packageDir('@sinonjs/commons', packageDir('@sinonjs/fake-timers', driverDir)),
    target: packageDir('@sinonjs/commons', rootDir),
  },
]

const dedupeRules: webpack.RuleSetRule[] = dedupes.map(({ name, issuer, target }) => {
  const to = packageDir(name, target)

  checkDedupe(name, packageDir(name, issuer), to)

  // webpack matches a string `include` as a prefix, so without the separator
  // the rule for `node_modules/url` would also cover `node_modules/url-parse`.
  return {
    include: `${issuer}${path.sep}`,
    exclude: `${path.join(issuer, 'node_modules')}${path.sep}`,
    resolve: { alias: { [name]: to } },
  }
})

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
  rules: [...commonConfig.module.rules, ...dedupeRules, sourceMapNativeUrlRule],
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
  'nise$': require.resolve('nise/lib/index.js', { paths: [packageDir('sinon', driverDir)] }),
  '@sinonjs/text-encoding$': false as const,
}

// Fails the build if nise's prebuilt bundle or the polyfill is bundled, which
// happens silently when sinon's import of `nise`, or nise's import of the
// polyfill, stops using the bare name niseAliases matches.
const assertNoPrebuiltNisePlugin = assertNotBundledPlugin(
  'AssertNoPrebuiltNise',
  /[\\/]node_modules[\\/](?:nise[\\/]nise\.js\b|@sinonjs[\\/]text-encoding[\\/])/,
  'nise should resolve to nise/lib/index.js and @sinonjs/text-encoding to an empty module, so check niseAliases.',
)

// Writes `cypress_runner.js.br` and `cypress_runner.js.gz` beside
// `cypress_runner.js`, and the same for each other JS and CSS asset. The
// server's runner controller sends these instead of compressing the bundle
// again for every spec. Other builds delete them before compiling, because
// `yarn watch` doesn't clear `dist` and the server would keep sending a stale
// copy left by an earlier production build.
const precompressPlugin: webpack.WebpackPluginInstance = {
  apply (compiler) {
    const isPrecompressed = (name: string) => /\.(?:js|css)$/.test(name)

    if (process.env.NODE_ENV !== 'production') {
      const removeSiblings = async () => {
        const files = await readdir(compiler.outputPath).catch((err) => {
          if (err.code === 'ENOENT') {
            return []
          }

          throw err
        })

        await Promise.all(files.filter((file) => /\.(?:js|css)\.(?:br|gz)$/.test(file)).map((file) => rm(path.join(compiler.outputPath, file), { force: true })))
      }

      compiler.hooks.beforeRun.tapPromise('Precompress', removeSiblings)
      compiler.hooks.watchRun.tapPromise('Precompress', removeSiblings)

      return
    }

    // The async zlib calls run in parallel on libuv's thread pool rather than
    // one after another on the main thread.
    compiler.hooks.thisCompilation.tap('Precompress', (compilation) => {
      compilation.hooks.processAssets.tapPromise({ name: 'Precompress', stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_TRANSFER }, async (assets) => {
        const siblings = await Promise.all(Object.entries(assets).filter(([name]) => isPrecompressed(name)).flatMap(([name, asset]) => {
          const source = asset.buffer()

          return [
            // Quality 9, not the maximum of 11: the server sends these over
            // localhost, where 11's smaller output saves next to nothing, and
            // 11 takes many times longer to compress.
            brotliCompress(source, {
              params: {
                [zlib.constants.BROTLI_PARAM_QUALITY]: 9,
                [zlib.constants.BROTLI_PARAM_SIZE_HINT]: source.length,
              },
            }).then((compressed) => ({ file: `${name}.br`, compressed })),
            gzip(source, { level: zlib.constants.Z_BEST_COMPRESSION }).then((compressed) => ({ file: `${name}.gz`, compressed })),
          ]
        }))

        for (const { file, compressed } of siblings) {
          compilation.emitAsset(file, new compiler.webpack.sources.RawSource(compressed))
        }
      })
    })
  },
}

// tldts's public suffix `'公司'` becomes `'\u516C\u53F8'`; see @packages/web-config/ascii-only.
const asciiOnlyPlugin: webpack.WebpackPluginInstance = {
  apply (compiler) {
    compiler.hooks.thisCompilation.tap('AsciiOnly', (compilation) => {
      compilation.hooks.processAssets.tap({ name: 'AsciiOnly', stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_INLINE }, (assets) => {
        for (const [name, asset] of Object.entries(assets)) {
          if (!name.endsWith('.js')) {
            continue
          }

          const source = asset.source().toString()

          try {
            compilation.updateAsset(name, new compiler.webpack.sources.RawSource(toAscii(source)))
          } catch (err) {
            compilation.errors.push(new compiler.webpack.WebpackError(`${name} could not be written as ASCII: ${err.message}`))
          }
        }
      })
    })
  },
}

const driverBundlePlugins = [...commonConfig.plugins, assertNoWhatwgUrlPlugin, assertNoDuplicatePackagesPlugin, assertNoPrebuiltNisePlugin, precompressPlugin]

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

// Resolves every `diff` import to the copy sinon depends on, so the bundle
// carries one major instead of the two the driver's mocha and sinon ask for.
// Sinon uses it to format `sinon.assert.calledWith` mismatches. Mocha calls it
// only from its reporters, which the driver never runs: it gives mocha a no-op
// reporter. The two copies are different versions, so this sits outside
// `dedupes`, whose entries must match.
const diffAlias = {
  'diff': packageDir('diff', packageDir('sinon', driverDir)),
}

mainConfig.resolve = {
  ...mainConfig.resolve,
  alias: {
    'bluebird': require.resolve('bluebird'),
    ...niseAliases,
    ...diffAlias,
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
    alias: { ...niseAliases, ...diffAlias },
  },
}

// Escapes every non-ASCII character, so `公司:a` becomes `\u516c\u53f8:a`. The
// proxy inlines these bundles into the AUT document and re-encodes the page in its
// own charset, which is latin1 when the page declares none. Each character latin1
// can't hold, such as those in the Public Suffix List's unquoted keys, becomes `?`
// and leaves a syntax error that stops the injection from running.
const getInjectionConfig = (): webpack.Configuration => {
  const simpleConfig = getSimpleConfig()

  return {
    ...simpleConfig,
    mode: 'production',
    optimization: {
      ...simpleConfig.optimization,
      minimizer: [new TerserPlugin({ terserOptions: { compress: { passes: 2 }, format: { ascii_only: true } } })],
    },
  }
}

const mainInjectionConfig: webpack.Configuration = {
  ...getInjectionConfig(),
  entry: {
    injection: [path.resolve(__dirname, 'injection/main.ts')],
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
  },
}

const crossOriginInjectionConfig: webpack.Configuration = {
  ...getInjectionConfig(),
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
  await assertDedupedCopiesUnpatched()

  const cyIcons = await import('@packages/icons')

  mainConfig.plugins = [
    ...mainConfig.plugins,
    new CopyWebpackPlugin({
      patterns: [{
        from: cyIcons.getPathToFavicon('favicon.ico'),
      }],
    }),
  ]

  const configs = [
    mainConfig,
    mainInjectionConfig,
    crossOriginConfig,
    crossOriginInjectionConfig,
    remoteAutInjectionConfig,
    remoteAgentConfig,
    remoteClockConfig,
  ]

  if (process.env.NODE_ENV === 'production') {
    for (const config of configs) {
      config.plugins = [...(config.plugins ?? []), asciiOnlyPlugin]
    }
  }

  return configs
}
