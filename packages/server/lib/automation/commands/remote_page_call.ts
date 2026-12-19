import type { RemotePageCall } from '@packages/types'
import { serializerSource } from './remote_stubs'
import { SERIALIZE_ERROR } from './remote_visit'

// the inverse of the driver's toPageValue, for the callback's `args`, which the driver checks have no functions
const REVIVE = `(value) => {
  const revive = (value) => {
    if (Array.isArray(value)) return value.map(revive)
    if (value === null || typeof value !== 'object') return value
    if (value.__cypressRemote === 'undefined') return undefined
    const result = {}
    for (const key of Object.keys(value)) result[key] = revive(value[key])
    return result
  }
  return revive(value)
}`

// characters of JSON, past which the callback's value isn't sent back
const MAX_RESULT_SIZE = 1_000_000

// A node, or a non-empty array, jQuery object or element list of nodes. Checked by shape and by the prototype
// chain's toStringTag, since a frame's nodes come from another realm, and so subclasses such as `select.options`
// (HTMLOptionsCollection), `form.elements` (HTMLFormControlsCollection) and RadioNodeList count too.
const IS_ELEMENTS = `(value) => {
  const isNode = (item) => item !== null && typeof item === 'object' && typeof item.nodeType === 'number' && typeof item.nodeName === 'string'
  // strict checks, since document.all is loosely equal to null
  if (value === null || value === undefined) return false
  if (isNode(value)) return true
  const isList = () => {
    if (Array.isArray(value) || value.jquery) return true
    for (let proto = Object.getPrototypeOf(value); proto; proto = Object.getPrototypeOf(proto)) {
      if (['NodeList', 'HTMLCollection', 'HTMLAllCollection'].includes(proto[Symbol.toStringTag])) return true
    }
    return false
  }
  return isList() && value.length > 0 && Array.prototype.every.call(value, isNode)
}`

// The function the transports call in the page's main world, as `fn(payload, document, ...elements)`. `payload` is
// the call as JSON, and the nodes are what the agent's pageTargets found. It resolves to a RemotePageCallResult as JSON,
// with whether the page began to unload while the callback ran.
// The callback's source is part of the function rather than evaluated, so the AUT's Content-Security-Policy doesn't
// block it, and it's declared where the only other names are prefixed, so its free variables still reach the page's globals.
export const pageCallDeclaration = ({ source }: Pick<RemotePageCall, 'source'>) => {
  return `async function (...__cypressPageCall) {
  const __cypressCallback = (${source})
  return (async () => {
    const [payload, document, ...elements] = __cypressPageCall
    const { args, hasArgs, subject } = JSON.parse(payload)
    const serialize = ${serializerSource({ maxDepth: 20, toJSON: true, isolateGetters: true, maxSize: MAX_RESULT_SIZE })}
    const isElements = ${IS_ELEMENTS}
    const extra = hasArgs ? [(${REVIVE})(args)] : []
    let target
    if (subject.kind === 'elements') target = elements
    if (subject.kind === 'document') target = document
    if (subject.kind === 'window') {
      target = document.defaultView
      for (let index = 0; index < subject.path.length; index++) {
        try {
          target = target[subject.path[index]]
        } catch (err) {
          return JSON.stringify({ kind: 'unreadableProperty', path: subject.path.slice(0, index + 1), message: String(err && err.message !== undefined ? err.message : err) })
        }
        if (target === undefined || target === null) {
          return JSON.stringify({ kind: 'missingProperty', path: subject.path.slice(0, index + 1), value: String(target) })
        }
      }
    }
    const view = document.defaultView
    let navigating = false
    const onBeforeUnload = () => {
      navigating = true
    }
    view.addEventListener('beforeunload', onBeforeUnload)
    try {
      let value
      try {
        value = await (subject.kind === 'none' ? __cypressCallback(...extra) : __cypressCallback(target, ...extra))
      } catch (err) {
        return JSON.stringify({ kind: 'threw', error: (${SERIALIZE_ERROR})(err), navigating })
      }
      // reading a cross-origin window's properties throws, which isn't the callback failing
      let returnedElements = false
      try {
        returnedElements = isElements(value)
      } catch (err) {}
      if (returnedElements) return JSON.stringify({ kind: 'elements', navigating })
      // read after serializing, since a getter or toJSON can start a navigation
      const tooLarge = () => JSON.stringify({ kind: 'tooLarge', limit: ${MAX_RESULT_SIZE}, navigating })
      let json
      try {
        json = JSON.stringify(serialize(value))
      } catch (err) {
        if (err && err.__cypressTooLarge) return tooLarge()
        throw err
      }
      // the walk stops early only on a sure overrun, so this is the exact check
      if (json.length > ${MAX_RESULT_SIZE}) return tooLarge()
      return '{"kind":"value","value":' + json + ',"navigating":' + navigating + '}'
    } finally {
      view.removeEventListener('beforeunload', onBeforeUnload)
    }
  })()
}`
}

// the steps the agent resolves to the page call's nodes; a window or no subject only needs the document
export const pageTargetsExpression = (agentGlobal: string, context: unknown, steps: unknown) => `${agentGlobal}.pageTargets(${JSON.stringify(context)}, ${JSON.stringify(steps)})`

export const pageCallPayload = ({ args, hasArgs, subject }: RemotePageCall) => JSON.stringify({ args, hasArgs, subject })

// what the transports return to the driver, as an agent response would be
export const toPageCallResponse = (json: string) => {
  const { navigating, ...value } = JSON.parse(json)

  return { ok: true, value, navigating }
}

export const pageCallFailed = (message: string, retry = true) => ({ ok: false, error: { name: 'Error', message, retry } })

const UNLOADED = [
  'Execution context was destroyed',
  'Cannot find context with specified id',
  'Inspected target navigated or closed',
  // Firefox
  'DiscardedBrowsingContextError',
]

// Past the command's timeout, so the driver has stopped retrying and its own error is the one reported: this frees what
// the call holds, and a result that comes back before the timeout is never cut off by the round trip it took
const UNSETTLED_GRACE = 1000

export const settleWithin = async <T>(call: Promise<T>, timeout: number): Promise<{ settled: true, value: T } | { settled: false }> => {
  let timer: NodeJS.Timeout | undefined

  try {
    return await Promise.race([
      call.then((value) => ({ settled: true as const, value })),
      new Promise<{ settled: false }>((resolve) => {
        timer = setTimeout(() => resolve({ settled: false }), timeout + UNSETTLED_GRACE)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export const pageCallUnsettled = () => pageCallFailed('The callback\'s promise didn\'t settle before the command timed out.', false)

// Once the main-world call has started, the callback may have run, so it isn't run again
export const pageCallInterrupted = (message: string) => {
  if (UNLOADED.some((text) => message.includes(text))) {
    return { ...pageCallFailed('The page unloaded before the callback finished, so it has no result to yield.', false), navigating: true }
  }

  return pageCallFailed(`The callback could not run in the page: ${message}`, false)
}
