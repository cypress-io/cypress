import fs from 'fs'
import path from 'path'

/**
 * Removes every file and directory under `rootDir` that matches `patterns`,
 * and returns the matched paths. A pattern starting with `!` keeps its
 * matches, so `[dir/x/*.ts, !dir/x/keep.ts]` removes every TypeScript file
 * in `dir/x` except `keep.ts`.
 *
 * Throws before removing anything if a match resolves to `rootDir` itself or
 * to a path outside it.
 */
export async function removeGlobs (rootDir: string, patterns: string[]): Promise<string[]> {
  const root = path.resolve(rootDir)
  const include = patterns.filter((pattern) => !pattern.startsWith('!'))
  const exclude = patterns.filter((pattern) => pattern.startsWith('!')).map((pattern) => pattern.slice(1))

  const matches = new Set<string>()

  for await (const match of fs.promises.glob(include, { exclude })) {
    matches.add(path.resolve(match))
  }

  for (const match of matches) {
    const relative = path.relative(root, match)

    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`Refusing to remove ${match}: it is not inside ${root}`)
    }
  }

  // A match inside another matched directory goes with it, so removing it
  // separately would only race the recursive removal of its parent.
  const isInsideAnotherMatch = (match: string) => {
    for (let dir = path.dirname(match); dir !== root; dir = path.dirname(dir)) {
      if (matches.has(dir)) {
        return true
      }
    }

    return false
  }

  const outermost = [...matches].filter((match) => !isInsideAnotherMatch(match))

  await Promise.all(outermost.map((match) => fs.promises.rm(match, { recursive: true, force: true })))

  return [...matches]
}
