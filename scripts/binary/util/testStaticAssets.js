const assert = require('assert')
const fs = require('fs-extra')
const _ = require('lodash')
const glob = require('glob')
const chalk = require('chalk')
const Promise = require('bluebird')
const { stripIndent } = require('common-tags')

const globAsync = Promise.promisify(glob)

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
          // DevTools fetches an external map only while it is open; an inline one would sit in every runner page
          (str) => str.split('\n').slice(-1)[0] === '//# sourceMappingURL=cypress_runner.js.map',
          'expected the last line to link the external cypress_runner.js.map, ensure `runner/webpack.config.ts` builds a source map in production',
        ],
        [
          // only the production config's DefinePlugin replaces these comparisons
          (str) => !/process\.env\.NODE_ENV\s*[!=]==?/.test(str),
          'process.env.NODE_ENV comparisons were found, ensure webpack is run with NODE_ENV=production',
        ],
      ],
      sourceMap: true,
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
      assetGlob: `${buildResourcePath}/packages/socket/node_modules/socket.io-parser/build/cjs/binary.js`,
      badStrings: [
        'pack.data = _deconstructPacket(packetData, buffers);',
      ],
      goodStrings: [
        'pack.data = _deconstructPacket(packetData, buffers, [], new WeakMap());',
      ],
    }),
    testPackageStaticAssets({
      assetGlob: `${buildResourcePath}/packages/socket/node_modules/engine.io-parser/build/cjs/encodePacket.browser.js`,
      badStrings: [
        '(data instanceof ArrayBuffer || isView(data))',
      ],
      goodStrings: [
        'This extra check is made because the "instanceof ArrayBuffer" check does not work',
        '(data instanceof ArrayBuffer || isArrayBuffer(data) || isView(data))',
      ],
    }),
    testPackageStaticAssets({
      assetGlob: `${buildResourcePath}/packages/server/node_modules/geckodriver/dist/install.js`,
      badStrings: [
        'await download()',
      ],
      goodStrings: [
        'download()',
      ],
    }),
    testPackageStaticAssets({
      assetGlob: `${buildResourcePath}/packages/server/node_modules/edgedriver/dist/install.js`,
      badStrings: [
        'await download()',
      ],
      goodStrings: [
        'download()',
      ],
    }),
    testPackageStaticAssets({
      assetGlob: `${buildResourcePath}/packages/server/node_modules/@wdio/protocols/build/index.js`,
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
      assetGlob: `${buildResourcePath}/packages/server/node_modules/@wdio/utils/build/node.js`,
      badStrings: [],
      goodStrings: [
        `log.setLevel(debugModule.enabled('cypress-verbose:server:browsers:webdriver') ? 'info' : 'silent')`,
        `log2.setLevel(debugModule.enabled('cypress-verbose:server:browsers:webdriver') ? 'info' : 'silent')`,
      ],
    }),
  ])
}

const testPackageStaticAssets = async (options = {}) => {
  assert(options.assetGlob, 'missing resourcePath')
  const opts = _.defaults(options, {
    assetGlob: '',
    goodStrings: [],
    badStrings: [],
    testAssetStrings: [],
    minLineCount: 0,
    maxLineCount: 0,
    sourceMap: false,
  })

  const foundAssets = await globAsync(opts.assetGlob)
  .map(async (path) => {
    const fileStr = (await fs.readFile(path)).toString()

    opts.goodStrings.forEach((str) => {
      const [passed, count, atLeast] = includesString(fileStr, str)

      assert(passed, stripIndent`
      Error in ${path}: expected to find at least ${atLeast} strings of ${chalk.bold(str)}
      contained: ${count}
    `)
    })

    opts.badStrings.forEach((str) => {
      const [passed, count, atLeast] = includesString(fileStr, str)

      assert(!passed, stripIndent`
        Error in ${path}: expected ${chalk.bold('not')} to find more than ${atLeast - 1} strings of ${chalk.bold(str)}
        contained: ${count}
      `)
    })

    opts.testAssetStrings.forEach(([testFn, errorMsg]) => {
      assert(testFn(fileStr), `Error in ${path}: ${errorMsg}`)
    })

    if (opts.sourceMap) {
      const map = await fs.readJson(`${path}.map`)

      assert(map.sources.length && map.sourcesContent?.length === map.sources.length && map.sourcesContent.every(Boolean), stripIndent`
      Error in ${chalk.red(`${path}.map`)}: expected sourcesContent for every source, so DevTools can show the original code.
      `)
    }

    const lineCount = (fileStr.match(/\n/g) || '').length + 1

    if (opts.minLineCount) {
      assert(lineCount > opts.minLineCount, stripIndent`
      Error in ${chalk.red(path)}: Detected this file was minified, having fewer than ${opts.minLineCount} lines of code.
      Minified code takes longer to inspect in browser Devtools, so we should leave it un-minified.
      `)
    }

    if (opts.maxLineCount) {
      assert(lineCount <= opts.maxLineCount, stripIndent`
      Error in ${chalk.red(path)}: Detected this file was not minified, having more than ${opts.maxLineCount} lines of code.
      Check that build.minify is set in makeConfig in packages/frontend-shared/vite.config.mjs.
      `)
    }

    return path
  })

  assert(!!foundAssets.length, stripIndent`
  expected assets to be found in ${chalk.green(opts.assetGlob)}
  `)
}

module.exports = {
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
