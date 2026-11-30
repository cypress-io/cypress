import semver from 'semver'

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

// `1.2.3` passes and `v1.2.3` fails: `semver.valid` accepts a leading `v` or
// `=` and returns the version without it, and callers build S3 paths from
// `value` itself.
export function isSemver (value: unknown): value is string {
  return typeof value === 'string' && semver.valid(value) === value
}

// `hasExtension('zip', 'cypress.zip')` and `hasExtension('.zip', 'cypress.zip')`
// are both true, so the result of `path.extname` can be passed as is.
export function hasExtension (extension: string, filename: unknown): filename is string {
  const suffix = `.${extension.replace(/^\./, '')}`

  return isUnemptyString(filename) && filename.length > suffix.length && filename.endsWith(suffix)
}

// A full 40-character lowercase Git SHA-1
export function isCommitId (value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{40}$/.test(value)
}

export function isObject (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date)
}
