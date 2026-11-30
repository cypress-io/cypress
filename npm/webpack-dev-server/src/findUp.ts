import { stat } from 'fs/promises'
import * as path from 'path'

/**
 * Returns the absolute path of the first of `names` that is a file in `cwd`, or
 * else in the nearest parent directory that has one, up to the filesystem root.
 * Every name is tried in a directory before moving up, so with
 * `['webpack.config.ts', 'webpack.config.cjs']` a `webpack.config.cjs` in `cwd`
 * wins over a `webpack.config.ts` in its parent. Directories with a matching
 * name are skipped, and symlinks are followed.
 */
export async function findUp (names: readonly string[], { cwd }: { cwd: string }): Promise<string | undefined> {
  const directory = path.resolve(cwd)

  for (const name of names) {
    const candidate = path.join(directory, name)

    if (await isFile(candidate)) {
      return candidate
    }
  }

  const parent = path.dirname(directory)

  return parent === directory ? undefined : findUp(names, { cwd: parent })
}

async function isFile (filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile()
  } catch {
    return false
  }
}
