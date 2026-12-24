import execa from 'execa'
import Promise from 'bluebird'
import path from 'path'

interface CommitInfo {
  branch: string | null
  message: string | null
  email: string | null
  author: string | null
  sha: string | null
  timestamp: number | null
  remote: string | null
}

interface GitCommand<T extends string | number> {
  envVar: string
  gitCmd: string[]
  transform: (result: string) => T | null
}

type GitCommands = { [K in keyof CommitInfo]: GitCommand<NonNullable<CommitInfo[K]>> }

const keepResult = (result: string): string => result

// Strips credentials from remote origin URLs to prevent them from leaking into
// proxy logs or other storage. For HTTP/HTTPS, any username or password is
// removed. For other schemes (e.g. ssh://), only passwords are removed —
// usernames like "git" are protocol components and must be preserved.
//
// Known gaps (intentional tradeoffs):
//   - ssh://token@host (username-as-token, no password): indistinguishable from
//     legitimate ssh://git@host without a scheme-specific allowlist.
//   - Tokens embedded in query params (e.g. ?token=secret): clearing all query
//     params would break remotes that use them for non-credential purposes.
function sanitizeRemoteOrigin (remoteOrigin: string): string {
  if (!/\/\//.test(remoteOrigin)) {
    return remoteOrigin
  }

  try {
    const parsed = new URL(remoteOrigin)

    const isHttpUrl = parsed.protocol === 'https:' || parsed.protocol === 'http:'
    const hasCredentials = parsed.password || (isHttpUrl && parsed.username)

    if (hasCredentials) {
      parsed.username = ''
      parsed.password = ''

      return parsed.toString()
    }
  } catch {
    // not a valid URL, return as-is
  }

  return remoteOrigin
}

/**
 * Returns the git command configuration for all commit info properties.
 * Exported for use in tests.
 */
function getGitCommands (): GitCommands {
  return {
    branch: {
      envVar: 'COMMIT_INFO_BRANCH',
      gitCmd: ['rev-parse', '--abbrev-ref', 'HEAD'],
      transform: (value) => value === 'HEAD' ? null : value,
    },
    message: {
      envVar: 'COMMIT_INFO_MESSAGE',
      gitCmd: ['show', '-s', '--pretty=%B'],
      transform: keepResult,
    },
    email: {
      envVar: 'COMMIT_INFO_EMAIL',
      gitCmd: ['log', '-1', '--pretty=format:%ae'],
      transform: keepResult,
    },
    author: {
      envVar: 'COMMIT_INFO_AUTHOR',
      gitCmd: ['log', '-1', '--pretty=format:%an'],
      transform: keepResult,
    },
    sha: {
      envVar: 'COMMIT_INFO_SHA',
      gitCmd: ['rev-parse', 'HEAD'],
      transform: keepResult,
    },
    timestamp: {
      envVar: 'COMMIT_INFO_TIMESTAMP',
      gitCmd: ['log', '-1', '--pretty=format:%ct'],
      transform: (value) => {
        const timestamp = parseInt(value, 10)

        return isNaN(timestamp) ? null : timestamp
      },
    },
    remote: {
      envVar: 'COMMIT_INFO_REMOTE',
      gitCmd: ['config', '--get', 'remote.origin.url'],
      transform: sanitizeRemoteOrigin,
    },
  }
}

/**
 * Executes a git command or returns value from environment variable.
 * Falls back to null if git command fails.
 */
function getGitValue<T extends string | number> (
  cwd: string,
  { envVar, gitCmd, transform }: GitCommand<T>,
): Promise<T | null> {
  // Check environment variable first
  const envValue = process.env[envVar]

  if (envValue) {
    return Promise.resolve(transform(envValue))
  }

  // Execute git command
  return Promise.resolve(execa('git', gitCmd, { cwd }))
    .then((result) => transform(result.stdout.trim()))
    .catch(() => null)
}

/**
 * Collects Git commit info using git CLI commands.
 * Falls back to environment variables if git commands fail.
 *
 * @param folder - The folder path (defaults to current working directory)
 * @returns Promise resolving to commit info object
 */
function commitInfo (folder?: string): Promise<CommitInfo> {
  // Normalize path for cross-platform compatibility (handles Windows backslashes, etc.)
  const cwd = folder ? path.resolve(folder) : process.cwd()

  // Get git commands configuration
  const commands = getGitCommands()

  // Execute all git commands in parallel
  return Promise.props({
    branch: getGitValue(cwd, commands.branch),
    message: getGitValue(cwd, commands.message),
    email: getGitValue(cwd, commands.email),
    author: getGitValue(cwd, commands.author),
    sha: getGitValue(cwd, commands.sha),
    timestamp: getGitValue(cwd, commands.timestamp),
    remote: getGitValue(cwd, commands.remote),
  })
}

export = {
  commitInfo,
  getGitCommands,
  sanitizeRemoteOrigin,
}
