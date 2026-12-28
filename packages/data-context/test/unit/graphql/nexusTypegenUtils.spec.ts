import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import { windowsTouch } from '../../../graphql/utils/nexusTypegenUtils'

describe('windowsTouch', () => {
  let tmpDir: string
  const touchTime = new Date('2026-03-14T09:26:53.000Z')

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cypress-nexus-touch-'))
  })

  afterEach(async () => {
    await fs.remove(tmpDir)
  })

  it('updates the timestamps of an existing file without changing its contents', async () => {
    const filename = path.join(tmpDir, 'nxs.gen.ts')
    const contents = 'export interface NexusGenObjects {\n  Query: {}\n}\n'

    await fs.writeFile(filename, contents)
    await fs.utimes(filename, new Date(0), new Date(0))

    await windowsTouch(filename, touchTime)

    const stats = await fs.stat(filename)

    expect(await fs.readFile(filename, 'utf8')).toBe(contents)
    expect(stats.mtime.getTime()).toBe(touchTime.getTime())
    expect(stats.atime.getTime()).toBe(touchTime.getTime())
  })

  it('creates an empty file when it does not exist', async () => {
    const filename = path.join(tmpDir, 'cloud-source-types.gen.ts')

    await windowsTouch(filename, touchTime)

    expect(await fs.readFile(filename, 'utf8')).toBe('')
  })
})
