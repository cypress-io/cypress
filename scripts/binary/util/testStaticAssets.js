const assert = require('assert')
const fs = require('fs-extra')
const path = require('path')
const _ = require('lodash')
const glob = require('glob')
const chalk = require('chalk')
const Promise = require('bluebird')
const { stripIndent } = require('common-tags')

const globAsync = Promise.promisify(glob)

// The directory of the copy of `name` that Node loads for a require from `fromDir`: the nearest
// `node_modules/<name>` in fromDir or an ancestor, up to rootDir. Unlike require.resolve, this
// ignores the package's `exports`, which need not expose the file being checked.
const resolvePackageDir = (rootDir, fromDir, name) => {
  let dir = fromDir

  while (true) {
    if (path.basename(dir) !== 'node_modules') {
      const candidate = path.join(dir, 'node_modules', name)

      if (fs.existsSync(path.join(candidate, 'package.json'))) {
        return candidate
      }
    }

    if (path.relative(rootDir, dir) === '' || dir === path.dirname(dir)) {
      throw new Error(`could not find ${name} from ${fromDir}`)
    }

    dir = path.dirname(dir)
  }
}

// The file in each copy of a patched dependency that its dependents load, wherever the package
// manager installed it: the chain ['packages/server', 'webdriver', '@wdio/utils'] finds the webdriver
// that packages/server loads, then the @wdio/utils that webdriver loads. Checking the copy each
// dependent loads, rather than a fixed path, also catches a dependent that loads an unpatched copy.
const resolveInstalledFiles = (rootDir, chains, file) => {
  const files = chains.map(([dependent, ...chain]) => {
    const packageDir = chain.reduce((fromDir, name) => resolvePackageDir(rootDir, fromDir, name), path.join(rootDir, dependent))

    return path.join(packageDir, file)
  })

  return [...new Set(files)]
}

const testStaticAssets = async (buildResourcePath) => {
  await Promise.all([
    testPackageStaticAssets({
      assetGlob: `${buildResourcePath}/packages/runner/dist/cypress_runner.js`,
      badStrings: [
        // should only exist during development
        'webpack-livereload-plugin',
        // indicates eval source maps were included, which cause cross-origin errors
        '//# sourceURL=cypress://',
        // React and MobX are read from the app's copies, so the runner must not
        // bundle its own: these are React's license headers and a MobX core global
        'react.production.min.js',
        'react-dom.production.min.js',
        '__mobxInstanceCount',
        // error-stack-parser's function-name regex, which hangs on long lines
        // with quotes. Present only if patches/error-stack-parser+2.0.6.dev.patch
        // in @packages/driver was not applied.
        '[^@]*)?[^@]*)(?:@)',
      ],
      // each host module must be read through its webpack external, not bundled
      goodStrings: [
        'window["__CYPRESS_HOST_MODULES__"]["react"]',
        'window["__CYPRESS_HOST_MODULES__"]["react-dom"]',
        'window["__CYPRESS_HOST_MODULES__"]["react-dom/client"]',
        'window["__CYPRESS_HOST_MODULES__"]["mobx"]',
      ],
      testAssetStrings: [
        [
          (str) => !str.split('\n').slice(-1)[0].includes('//# sourceMappingURL'),
          'sourcemaps were detected, ensure `web-config/webpack.config.base.ts` does not have sourcemaps enabled in production',
        ],
        [
          // only the production config's DefinePlugin replaces these comparisons
          (str) => !/process\.env\.NODE_ENV\s*[!=]==?/.test(str),
          'process.env.NODE_ENV comparisons were found, ensure webpack is run with NODE_ENV=production',
        ],
      ],
      minLineCount: 5000,
    }),
    testPackageStaticAssets({
      // the React that the app publishes to the runner must be the production build
      assetGlob: `${buildResourcePath}/packages/app/dist/assets/hostModules-*.js`,
      goodStrings: [
        'Minified React error #',
      ],
      badStrings: [
        // only React's development builds carry the full message text
        'Invalid hook call',
      ],
    }),
    testPackageStaticAssets({
      // launchpad ships minified
      assetGlob: `${buildResourcePath}/packages/launchpad/dist/assets/*.js`,
      maxLineCount: 10000,
    }),
    testPackageStaticAssets({
      assetGlob: `${buildResourcePath}/packages/runner/dist/injection.js`,
      goodStrings: [
        'action("app:window:before:load",window)',
      ],
    }),
    testPackageStaticAssets({
      assetGlob: `${buildResourcePath}/packages/runner/dist/*.css`,
      goodStrings: [
        // indicates css autoprefixer is correctly appending vendor prefixes (e.g -moz-touch)
        ['-ms-', 20],
      ],
    }),
    testPackageStaticAssets({
      assetPaths: resolveInstalledFiles(buildResourcePath, [
        ['packages/socket', 'socket.io-parser'],
        ['packages/socket', 'socket.io', 'socket.io-parser'],
        ['packages/socket', 'socket.io-client', 'socket.io-parser'],
      ], 'build/cjs/binary.js'),
      badStrings: [
        'pack.data = _deconstructPacket(packetData, buffers);',
      ],
      goodStrings: [
        'pack.data = _deconstructPacket(packetData, buffers, [], new WeakMap());',
      ],
    }),
    testPackageStaticAssets({
      assetPaths: resolveInstalledFiles(buildResourcePath, [
        ['packages/socket', 'engine.io-parser'],
        ['packages/socket', 'socket.io', 'engine.io', 'engine.io-parser'],
        ['packages/socket', 'socket.io-client', 'engine.io-client', 'engine.io-parser'],
      ], 'build/cjs/encodePacket.browser.js'),
      badStrings: [
        '(data instanceof ArrayBuffer || isView(data))',
      ],
      goodStrings: [
        'This extra check is made because the "instanceof ArrayBuffer" check does not work',
        '(data instanceof ArrayBuffer || isArrayBuffer(data) || isView(data))',
      ],
    }),
    testPackageStaticAssets({
      assetPaths: resolveInstalledFiles(buildResourcePath, [['packages/server', 'webdriver', '@wdio/utils', 'geckodriver']], 'dist/install.js'),
      badStrings: [
        'await download()',
      ],
      goodStrings: [
        'download()',
      ],
    }),
    testPackageStaticAssets({
      assetPaths: resolveInstalledFiles(buildResourcePath, [['packages/server', 'webdriver', '@wdio/utils', 'edgedriver']], 'dist/install.js'),
      badStrings: [
        'await download()',
      ],
      goodStrings: [
        'download()',
      ],
    }),
    testPackageStaticAssets({
      assetPaths: resolveInstalledFiles(buildResourcePath, [['packages/server', 'webdriver', '@wdio/protocols']], 'build/index.js'),
      badStrings: [
        'name: "addon"',
        'description: "base64 string of the add on file"',
      ],
      goodStrings: [
        'name: "path"',
        'description: "path to the extension"',
      ],
    }),
    testPackageStaticAssets({
      assetPaths: resolveInstalledFiles(buildResourcePath, [['packages/server', 'webdriver', '@wdio/utils']], 'build/node.js'),
      badStrings: [],
      goodStrings: [
        `log.setLevel(debugModule.enabled('cypress-verbose:server:browsers:webdriver') ? 'info' : 'silent')`,
        `log2.setLevel(debugModule.enabled('cypress-verbose:server:browsers:webdriver') ? 'info' : 'silent')`,
      ],
    }),
  ])
}

const testPackageStaticAssets = async (options = {}) => {
  assert(options.assetGlob || options.assetPaths, 'missing assetGlob or assetPaths')
  const opts = _.defaults(options, {
    assetGlob: '',
    assetPaths: undefined,
    goodStrings: [],
    badStrings: [],
    testAssetStrings: [],
    minLineCount: 0,
    maxLineCount: 0,
  })

  if (opts.assetPaths) {
    await Promise.all(opts.assetPaths.map(async (assetPath) => {
      assert(await fs.pathExists(assetPath), `expected asset to be found at ${chalk.green(assetPath)}`)
    }))
  }

  const foundAssets = await Promise.resolve(opts.assetPaths || globAsync(opts.assetGlob))
  .map(async (assetPath) => {
    const fileStr = (await fs.readFile(assetPath)).toString()

    opts.goodStrings.forEach((str) => {
      const [passed, count, atLeast] = includesString(fileStr, str)

      assert(passed, stripIndent`
      Error in ${assetPath}: expected to find at least ${atLeast} strings of ${chalk.bold(str)}
      contained: ${count}
    `)
    })

    opts.badStrings.forEach((str) => {
      const [passed, count, atLeast] = includesString(fileStr, str)

      assert(!passed, stripIndent`
        Error in ${assetPath}: expected ${chalk.bold('not')} to find more than ${atLeast - 1} strings of ${chalk.bold(str)}
        contained: ${count}
      `)
    })

    opts.testAssetStrings.forEach(([testFn, errorMsg]) => {
      assert(testFn(fileStr), `Error in ${assetPath}: ${errorMsg}`)
    })

    const lineCount = (fileStr.match(/\n/g) || '').length + 1

    if (opts.minLineCount) {
      assert(lineCount > opts.minLineCount, stripIndent`
      Error in ${chalk.red(assetPath)}: Detected this file was minified, having fewer than ${opts.minLineCount} lines of code.
      Minified code takes longer to inspect in browser Devtools, so we should leave it un-minified.
      `)
    }

    if (opts.maxLineCount) {
      assert(lineCount <= opts.maxLineCount, stripIndent`
      Error in ${chalk.red(assetPath)}: Detected this file was not minified, having more than ${opts.maxLineCount} lines of code.
      Check that build.minify is set in makeConfig in packages/frontend-shared/vite.config.mjs.
      `)
    }

    return assetPath
  })

  assert(!!foundAssets.length, stripIndent`
  expected assets to be found in ${chalk.green(opts.assetGlob || opts.assetPaths.join(', '))}
  `)
}

module.exports = {
  resolveInstalledFiles,
  testStaticAssets,
  testPackageStaticAssets,
}

function includesCount (string, subString) {
  string += ''
  subString += ''
  if (subString.length <= 0) return (string.length + 1)

  let n = 0
  let pos = 0
  const step = subString.length

  while (true) {
    pos = string.indexOf(subString, pos)
    if (pos >= 0) {
      ++n
      pos += step
    } else {
      break
    }
  }

  return n
}

const includesString = (fileStr, options) => {
  const opts = _.isArray(options) ? options : [options, 1]

  const [substr, atLeast] = opts

  const count = includesCount(fileStr, substr)

  const passed = count >= atLeast

  return [passed, count, atLeast]
}
