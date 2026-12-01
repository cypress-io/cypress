import { prerelease, valid } from 'semver'

export function isUnemptyString (value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

export function isWebUrl (value: unknown): value is string {
  if (typeof value !== 'string' || !URL.canParse(value)) {
    return false
  }

  const { protocol } = new URL(value)

  return protocol === 'http:' || protocol === 'https:'
}

// `1.2.3` passes; `v1.2.3`, `1.2.3-beta.1` and `1.2.3+build.7` fail. Release
// folders and CDN URLs are built from `value` itself, so only a plain
// `major.minor.patch` is accepted. `valid` drops a leading `v` or `=` and any
// build metadata from what it returns, so comparing with `value` rejects those.
export function isSemver (value: unknown): value is string {
  return typeof value === 'string' && valid(value) === value && prerelease(value) === null
}

// `hasExtension('zip', 'cypress.zip')` and `hasExtension('.zip', 'cypress.zip')`
// are both true, so the result of `path.extname` can be passed as is. An empty
// extension (what `path.extname` returns for `cypress`) matches nothing.
export function hasExtension (extension: string, filename: unknown): filename is string {
  const bareExtension = extension.replace(/^\./, '')

  if (!bareExtension) {
    return false
  }

  const suffix = `.${bareExtension}`

  return isUnemptyString(filename) && filename.length > suffix.length && filename.endsWith(suffix)
}

// A full 40-character lowercase Git SHA-1
export function isCommitId (value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{40}$/.test(value)
}

export function isObject (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date)
}
