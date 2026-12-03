import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import os from 'os'
import path from 'path'
import fs from 'fs-extra'
import Module from 'module'
import _ from 'lodash'
import Debug from 'debug'

const debug = Debug('test')

const packages = require('../../../binary/util/packages')
const { transformRequires, rewritePackageNames } = require('../../../binary/util/transform-requires')
const { testPackageStaticAssets } = require('../../../binary/util/testStaticAssets')

const transformRequiresPath = require.resolve('../../../binary/util/transform-requires')

const originalCwd = process.cwd()
let root: string

const writeFiles = async (dir: string, tree: object) => {
  for (const [key, val] of Object.entries(tree)) {
    const p = path.join(dir, key)

    if (_.isString(val)) {
      await fs.outputFile(p, val)
    } else {
      await fs.ensureDir(p)
      await writeFiles(p, val)
    }
  }
}

const readFiles = async (dir: string) => {
  const entries = await Promise.all((await fs.readdir(dir)).map(async (name) => {
    const p = path.join(dir, name)

    return {
      [name]: (await fs.stat(p)).isDirectory() ? await readFiles(p) : await fs.readFile(p, 'utf8'),
    }
  }))

  return _.extend({}, ...entries)
}

const getFs = async () => {
  return {
    '[cwd]': await readFiles(path.join(root, 'cwd')),
    'tmp': await readFiles(path.join(root, 'tmp')),
  }
}

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'packages-spec-')))
  await fs.ensureDir(path.join(root, 'cwd'))
  await fs.ensureDir(path.join(root, 'tmp'))
  process.chdir(path.join(root, 'cwd'))
})

afterEach(async () => {
  vi.restoreAllMocks()
  process.chdir(originalCwd)
  await fs.remove(root)
})

describe('packages', () => {
  it('can copy files from package.json', async () => {
    vi.spyOn(os, 'tmpdir').mockReturnValue(path.join(root, 'tmp'))

    await writeFiles('.', {
      'packages': {
        'coffee': {
          'package.json': '{"main":"src/main.js", "name": "foo", "files": ["lib"]}',
          'src': { 'main.js': 'console.log()' },
          'lib': { 'foo.js': '{}' },
        },
      },
    })

    const destinationFolder = os.tmpdir()

    debug('destination folder %s', destinationFolder)
    await packages.copyAllToDist(destinationFolder)

    const files = await getFs()

    expect(files).toMatchSnapshot()
  })
})

describe('rewritePackageNames', () => {
  it('renames requires', () => {
    const fileStr = `
      const a = require('@packages/server')
    `

    const stub = vi.fn()

    const newStr = rewritePackageNames(fileStr, '/root/build', '/root/packages/dep/index.js', stub)

    expect(newStr).toBe(`
      const a = require('../../build/packages/server')
    `)

    expect(stub.mock.calls[0][0]).toBe(`require('../../build/packages/server'`)
  })
})

describe('transformRequires', () => {
  afterEach(() => {
    delete require.cache[transformRequiresPath]
  })

  it('can find and replace symlink requires', async function () {
    const buildRoot = 'build/linux/Cypress/resources/app'

    await writeFiles('.', {
      [buildRoot]: { 'packages': {
        'foo': {
          'package.json': '{"main":"src/main.js", "name": "foo", "files": ["lib"]}',
          'src': { 'main.js': 'console.log()' },
          'lib': { 'foo.js': /*js*/`require("@packages/bar/src/main")${''}` },
        },
        'bar': {
          'package.json': '{"main":"src/main.js", "name": "foo", "files": ["lib"]}',
          'src': { 'main.js': 'console.log()' },
          'lib': { 'foo.js': `require("@packages/foo/lib/somefoo")${''}` },
          'node_modules': { 'no-search.js': '' },
          'dist': { 'no-search.js': '' },
        },
      },
      },
    })

    // should return number of transformed requires
    await expect(transformRequires(buildRoot)).resolves.toBe(2)

    const files = await getFs()

    if (debug.enabled) {
      debug('returned file system')
      console.error(files)
    }

    expect(files).toMatchSnapshot()
  })

  it('can find and replace symlink requires on win32', async function () {
    // @ts-expect-error Module._load is internal to Node
    const load = Module._load

    // @ts-expect-error Module._load is internal to Node
    vi.spyOn(Module, '_load').mockImplementation(function (this: unknown, request: string, parent: NodeModule | undefined, ...rest: unknown[]) {
      if (request === 'path' && parent?.filename === transformRequiresPath) {
        return path.win32
      }

      return load.call(this, request, parent, ...rest)
    })

    delete require.cache[transformRequiresPath]
    const { transformRequires } = require(transformRequiresPath)
    const buildRoot = 'build/linux/Cypress/resources/app'

    await writeFiles('.', {
      [buildRoot]: { 'packages': {
        'foo': {
          'package.json': '{"main":"src/main.js", "name": "foo", "files": ["lib"]}',
          'src': { 'main.js': 'console.log()' },
          'lib': { 'foo.js': /*js*/`require("@packages/bar/src/main")${''}` },
        },
        'bar': {
          'package.json': '{"main":"src/main.js", "name": "foo", "files": ["lib"]}',
          'src': { 'main.js': 'console.log()' },
          'lib': { 'foo.js': `require("@packages/foo/lib/somefoo")${''}` },
          'node_modules': { 'no-search.js': '' },
          'dist': { 'no-search.js': '' },
        },
      },
      },
    })

    await transformRequires(buildRoot)

    expect(await getFs()).toMatchSnapshot()
  })
})

describe('testStaticAssets', () => {
  it('can detect bad strings in asset', async () => {
    const buildDir = 'resources/app'

    await writeFiles('.', {
      [buildDir]: {
        'packages': {
          'runner': {
            'dist': {
              'runner.js': `
              some js
              some really bad string
              some more js
              `,
            },
          },
        },
      },
    })

    await expect(testPackageStaticAssets({
      assetGlob: `${buildDir}/packages/runner/dist/*.js`,
      badStrings: ['some really bad string'],
    })).rejects.toThrow('some really bad string')

    await fs.remove('resources')

    await writeFiles('.', {
      [buildDir]: {
        'packages': {
          'runner': {
            'dist': {},
          },
        },
      },
    })

    await expect(testPackageStaticAssets({
      assetGlob: `${buildDir}/packages/runner/dist/*.js`,
      badStrings: ['some really bad string'],
    })).rejects.toThrow('assets to be found')
  })

  it('can detect a source map without the original sources', async () => {
    const buildDir = 'resources/app'

    await writeFiles('.', {
      [buildDir]: {
        'packages': {
          'runner': {
            'dist': {
              'runner.js': 'minified code;\n//# sourceMappingURL=runner.js.map',
              'runner.js.map': JSON.stringify({ version: 3, sources: ['cypress://driver/src/main.ts'], sourcesContent: [null], mappings: 'AAAA' }),
            },
          },
        },
      },
    })

    await expect(testPackageStaticAssets({
      assetGlob: `${buildDir}/packages/runner/dist/*.js`,
      sourceMap: true,
    })).rejects.toThrow('sourcesContent')
  })

  it('can detect a missing source map', async () => {
    const buildDir = 'resources/app'

    await writeFiles('.', {
      [buildDir]: {
        'packages': {
          'runner': {
            'dist': {
              'runner.js': 'minified code;',
            },
          },
        },
      },
    })

    await expect(testPackageStaticAssets({
      assetGlob: `${buildDir}/packages/runner/dist/*.js`,
      sourceMap: true,
    })).rejects.toThrow('runner.js.map')
  })

  it('can detect asset with too many lines', async () => {
    const buildDir = 'resources/app'

    await writeFiles('.', {
      [buildDir]: {
        'packages': {
          'runner': {
            'dist': {
              'runner.js': `
              ${'minified code;minified code;minified code;\n'.repeat(50)}
              `,
            },
          },
        },
      },
    })

    await expect(testPackageStaticAssets({
      assetGlob: `${buildDir}/packages/runner/dist/*.js`,
      minLineCount: 100,
    })).rejects.toThrow('minified')
  })

  it('can detect asset that was not minified', async () => {
    const buildDir = 'resources/app'
    const unminified = 'const greeting = "Welcome to Cypress"\n'.repeat(200)

    await writeFiles('.', {
      [buildDir]: {
        'packages': {
          'launchpad': {
            'dist': {
              'assets': {
                'index-DL0Y2ITL.js': unminified,
              },
            },
          },
        },
      },
    })

    await expect(testPackageStaticAssets({
      assetGlob: `${buildDir}/packages/launchpad/dist/assets/*.js`,
      maxLineCount: 100,
    })).rejects.toThrow('not minified')

    await expect(testPackageStaticAssets({
      assetGlob: `${buildDir}/packages/launchpad/dist/assets/*.js`,
      maxLineCount: 1000,
    })).resolves.toBeUndefined()
  })

  it('can detect asset that includes specified number of goodStrings', async () => {
    const buildDir = 'resources/app'

    await writeFiles('.', {
      [buildDir]: {
        'packages': {
          'test': {
            'file.css': `
              ${'-moz-user-touch: "none"\n'.repeat(5)}
              `,
          },
        },
      },
    })

    await expect(testPackageStaticAssets({
      assetGlob: `${buildDir}/packages/test/file.css`,
      goodStrings: [['-moz-', 10]],
    })).rejects.toThrow('at least 10')
  })

  it('can have custom testAssetString tests', async () => {
    const buildDir = 'resources/app'

    await writeFiles('.', {
      [buildDir]: {
        'packages': {
          'test': {
            'file.css': `
              ${'-moz-user-touch: "none"\n'.repeat(5)}
              foo-bar-baz\
              `,
          },
        },
      },
    })

    await expect(testPackageStaticAssets({
      assetGlob: `${buildDir}/packages/test/file.css`,
      testAssetStrings: [
        [(str) => !str.split('\n').slice(-1)[0].includes('foo-bar-baz'), 'expected not to end with foo-bar-baz'],
      ],
    })).rejects.toThrow('foo-bar-baz')
  })
})
