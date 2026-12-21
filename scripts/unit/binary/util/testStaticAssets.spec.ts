import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'

const { resolveInstalledFiles } = require('../../../binary/util/testStaticAssets')

describe('resolveInstalledFiles', () => {
  let rootDir: string

  const install = (packageDir: string, name: string) => {
    return fs.outputJson(path.join(rootDir, packageDir, 'package.json'), { name })
  }

  beforeEach(async () => {
    rootDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'test-static-assets-')))
    await install('packages/server', '@packages/server')
    await install('packages/socket', '@packages/socket')
  })

  afterEach(async () => {
    await fs.remove(rootDir)
  })

  it('finds the copy nested in the workspace package, as Yarn installs a nohoisted dependency', async () => {
    await install('packages/server/node_modules/geckodriver', 'geckodriver')
    // an unpatched copy elsewhere must not be the one checked
    await install('node_modules/geckodriver', 'geckodriver')

    expect(resolveInstalledFiles(rootDir, [['packages/server', 'geckodriver']], 'dist/install.js')).toEqual([
      path.join(rootDir, 'packages/server/node_modules/geckodriver/dist/install.js'),
    ])
  })

  it('finds the hoisted copy when the workspace package has none, as pnpm\'s hoisted linker installs it', async () => {
    await install('node_modules/webdriver', 'webdriver')
    await install('node_modules/@wdio/utils', '@wdio/utils')

    expect(resolveInstalledFiles(rootDir, [['packages/server', 'webdriver', '@wdio/utils']], 'build/node.js')).toEqual([
      path.join(rootDir, 'node_modules/@wdio/utils/build/node.js'),
    ])
  })

  it('follows each dependent to the copy it loads, and lists a shared copy once', async () => {
    await install('packages/socket/node_modules/socket.io', 'socket.io')
    await install('packages/socket/node_modules/socket.io-client', 'socket.io-client')
    await install('packages/socket/node_modules/socket.io-parser', 'socket.io-parser')
    await install('packages/socket/node_modules/socket.io-client/node_modules/socket.io-parser', 'socket.io-parser')

    expect(resolveInstalledFiles(rootDir, [
      ['packages/socket', 'socket.io-parser'],
      ['packages/socket', 'socket.io', 'socket.io-parser'],
      ['packages/socket', 'socket.io-client', 'socket.io-parser'],
    ], 'build/cjs/binary.js')).toEqual([
      path.join(rootDir, 'packages/socket/node_modules/socket.io-parser/build/cjs/binary.js'),
      path.join(rootDir, 'packages/socket/node_modules/socket.io-client/node_modules/socket.io-parser/build/cjs/binary.js'),
    ])
  })

  it('follows a driver to the copy that @wdio/utils starts, not one that packages/server only imports types from', async () => {
    await install('packages/server/node_modules/geckodriver', 'geckodriver')
    await install('node_modules/webdriver', 'webdriver')
    await install('node_modules/@wdio/utils', '@wdio/utils')
    await install('node_modules/@wdio/utils/node_modules/geckodriver', 'geckodriver')

    expect(resolveInstalledFiles(rootDir, [['packages/server', 'webdriver', '@wdio/utils', 'geckodriver']], 'dist/install.js')).toEqual([
      path.join(rootDir, 'node_modules/@wdio/utils/node_modules/geckodriver/dist/install.js'),
    ])
  })

  it('does not look above the root directory', async () => {
    expect(() => resolveInstalledFiles(rootDir, [['packages/server', 'edgedriver']], 'dist/install.js')).toThrow('could not find edgedriver')
  })
})
