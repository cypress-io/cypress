import fs from 'fs'
import path from 'path'

interface GlobOptions {
  cwd?: string
  exclude?: string[]
  nodir?: boolean
}

// `Dirent` describes the link itself, so follow symlinks to drop those that
// point at a directory while keeping links to files and broken links.
const isDirectory = async (dirent: fs.Dirent, fullPath: string) => {
  if (dirent.isDirectory()) {
    return true
  }

  if (!dirent.isSymbolicLink()) {
    return false
  }

  const stat = await fs.promises.stat(fullPath).catch(() => undefined)

  return !!stat?.isDirectory()
}

export const globAsync = async (pattern: string | string[], { cwd = process.cwd(), exclude, nodir = false }: GlobOptions = {}): Promise<string[]> => {
  const matches: string[] = []

  for await (const dirent of fs.promises.glob(pattern, { cwd, exclude, withFileTypes: true })) {
    const match = path.resolve(cwd, dirent.parentPath, dirent.name)

    if (nodir && await isDirectory(dirent, match)) {
      continue
    }

    matches.push(match)
  }

  return matches
}
