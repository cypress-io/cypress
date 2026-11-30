import os from 'os'

// `~`, `~/.cache` and `~\.cache` become `<home>`, `<home>/.cache` and `<home>\.cache`.
// `~user/.cache` is left as-is, since Node has no API to look up another user's home.
export const untildify = (filePath: string): string => {
  if (filePath !== '~' && !filePath.startsWith('~/') && !filePath.startsWith('~\\')) {
    return filePath
  }

  const homeDirectory = os.homedir()

  return homeDirectory ? `${homeDirectory}${filePath.slice(1)}` : filePath
}
