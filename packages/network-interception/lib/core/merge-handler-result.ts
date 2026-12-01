import _ from 'lodash'
import { debug } from '../debug'
import type { CyHttpMessages } from '../types/external-types'
import { SERIALIZABLE_REQ_PROPS } from '../types/internal-types'

export function mergeDeletedHeaders (before: CyHttpMessages.BaseMessage, after: CyHttpMessages.BaseMessage) {
  for (const k in before.headers) {
    // a header was deleted from `after` but was present in `before`, delete it in `before` too.
    // only treat `undefined` (deleted via `delete` or explicitly set to `undefined`) as removal -
    // an empty string is a valid header value and must be preserved (#25767)
    after.headers[k] === undefined && delete before.headers[k]
  }
}

export function mergeWithPreservedBuffers (before: CyHttpMessages.BaseMessage, after: Partial<CyHttpMessages.BaseMessage>) {
    // Return a Buffer or array from the handler as-is instead of letting lodash merge it:
    // lodash converts a Buffer into an array (https://github.com/lodash/lodash/issues/2964, #15898),
    // and merges arrays index by index, so a shorter header array would keep the origin's trailing values (#35257).
  _.mergeWith(before, after, (_a, b) => {
    if (b instanceof Buffer || Array.isArray(b)) {
      return b
    }

    return undefined
  })
}

export type MergeIncomingRequestChangesOptions = {
  baseUrl: string
  resolveUrl: (baseUrl: string, relativeUrl: string) => string
}

/**
 * Apply driver handler changes from `after` onto `before` for a `before:request` round-trip.
 * Returns the resolved request URL.
 */
export function mergeIncomingRequestChanges (
  before: CyHttpMessages.IncomingRequest,
  after: CyHttpMessages.IncomingRequest,
  options: MergeIncomingRequestChangesOptions,
): string {
  if ('content-length' in before.headers && before.headers['content-length'] === after.headers['content-length']) {
    after.headers['content-length'] = String(Buffer.from(after.body).byteLength)
  }

  const previousUrl = before.url
  const resolvedUrl = options.resolveUrl(options.baseUrl, after.url)

  after.url = resolvedUrl

  mergeWithPreservedBuffers(before, _.pick(after, SERIALIZABLE_REQ_PROPS))

  mergeDeletedHeaders(before, after)

  if (resolvedUrl !== previousUrl) {
    debug.core('merged incoming request changes %s -> %s', previousUrl, resolvedUrl)
  }

  return resolvedUrl
}
