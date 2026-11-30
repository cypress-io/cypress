import fs from 'fs'
import os from 'os'
import path from 'path'
import { removeGlobs } from '../../../binary/util/remove-globs'

describe('removeGlobs', () => {
  let root: string

  const write = async (...files: string[]) => {
    for (const file of files) {
      await fs.promises.mkdir(path.dirname(path.join(root, file)), { recursive: true })
      await fs.promises.writeFile(path.join(root, file), '')
    }
  }

  const remaining = async () => {
    const entries = await fs.promises.readdir(root, { recursive: true, withFileTypes: true })

    return entries.filter((entry) => entry.isFile()).map((entry) => path.relative(root, path.join(entry.parentPath, entry.name))).sort()
  }

  beforeEach(async () => {
    root = await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'remove-globs-')))
  })

  afterEach(async () => {
    await fs.promises.rm(root, { recursive: true, force: true })
  })

  it('removes matched files and directories, keeping excluded and dot-prefixed paths', async () => {
    await write(
      'packages/server/lib/cloud/api.ts',
      'packages/server/lib/cloud/api.js',
      'packages/server/.eslintrc.ts',
      'node_modules/execa/index.d.ts',
      'node_modules/gifwrap/test/fixtures/frame.gif',
      'node_modules/gifwrap/test/nested/test/frame.gif',
      'node_modules/gifwrap/src/gifwrap.js',
    )

    await removeGlobs(root, [
      path.join(root, '**', '*.ts'),
      path.join(root, '**', 'gifwrap', 'test'),
      `!${path.join(root, '**', 'node_modules', '**', '*.ts')}`,
    ])

    expect(await remaining()).toEqual([
      'node_modules/execa/index.d.ts',
      'node_modules/gifwrap/src/gifwrap.js',
      'packages/server/.eslintrc.ts',
      'packages/server/lib/cloud/api.js',
    ].map((file) => path.normalize(file)))
  })

  it('removes nothing when a match is outside the root', async () => {
    const outside = await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'remove-globs-outside-')))

    try {
      await write('packages/server/index.ts')
      await fs.promises.writeFile(path.join(outside, 'index.ts'), '')

      await expect(removeGlobs(root, [
        path.join(root, '**', '*.ts'),
        path.join(outside, '*.ts'),
      ])).rejects.toThrow(`Refusing to remove ${path.join(outside, 'index.ts')}`)

      expect(await remaining()).toEqual([path.normalize('packages/server/index.ts')])
      expect(fs.existsSync(path.join(outside, 'index.ts'))).toBe(true)
    } finally {
      await fs.promises.rm(outside, { recursive: true, force: true })
    }
  })

  it('refuses to remove the root itself', async () => {
    await expect(removeGlobs(root, [root])).rejects.toThrow(`Refusing to remove ${root}`)
    expect(fs.existsSync(root)).toBe(true)
  })
})
