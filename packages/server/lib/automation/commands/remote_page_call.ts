import type { RemotePageCall } from '@packages/types'
import { serializerSource } from './remote_stubs'
import { SERIALIZE_ERROR } from './remote_visit'

// the inverse of the driver's toPageValue, for the callback's `args`
const REVIVE = `(value) => {
  const revive = (value) => {
    if (Array.isArray(value)) return value.map(revive)
    if (value === null || typeof value !== 'object') return value
    if (value.__cypressRemote === 'undefined') return undefined
    if (value.__cypressRemote === 'function') return Object.defineProperty(function () {}, 'name', { value: value.name })
    const result = {}
    for (const key of Object.keys(value)) result[key] = revive(value[key])
    return result
  }
  return revive(value)
}`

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
// the call as JSON, and the nodes are what the agent's pageTargets found. It resolves to a RemotePageCallResult as JSON.
// The callback's source is part of the function rather than evaluated, so the AUT's Content-Security-Policy doesn't
// block it, and it's declared where the only other names are prefixed, so its free variables still reach the page's globals.
export const pageCallDeclaration = ({ source }: Pick<RemotePageCall, 'source'>) => {
  return `async function (...__cypressPageCall) {
  const __cypressCallback = (${source})
  return (async () => {
    const [payload, document, ...elements] = __cypressPageCall
    const { args, hasArgs, subject } = JSON.parse(payload)
    const serialize = ${serializerSource({ maxDepth: 20, toJSON: true })}
    const isElements = ${IS_ELEMENTS}
    const extra = hasArgs ? [(${REVIVE})(args)] : []
    let target
    if (subject.kind === 'elements') target = elements
    if (subject.kind === 'document') target = document
    if (subject.kind === 'window') target = subject.path.reduce((value, key) => value == null ? value : value[key], document.defaultView)
    let value
    try {
      value = await (subject.kind === 'none' ? __cypressCallback(...extra) : __cypressCallback(target, ...extra))
    } catch (err) {
      return JSON.stringify({ kind: 'threw', error: (${SERIALIZE_ERROR})(err) })
    }
    // reading a cross-origin window's properties throws, which isn't the callback failing
    let returnedElements = false
    try {
      returnedElements = isElements(value)
    } catch (err) {}
    return JSON.stringify(returnedElements ? { kind: 'elements' } : { kind: 'value', value: serialize(value) })
  })()
}`
}

// the steps the agent resolves to the page call's nodes; a window or no subject only needs the document
export const pageTargetsExpression = (agentGlobal: string, steps: unknown) => `${agentGlobal}.pageTargets(${JSON.stringify(steps)})`

export const pageCallPayload = ({ args, hasArgs, subject }: RemotePageCall) => JSON.stringify({ args, hasArgs, subject })

// what the transports return to the driver, as an agent response would be
export const toPageCallResponse = (result: string) => ({ ok: true, value: JSON.parse(result) })

export const pageCallFailed = (message: string, retry = true) => ({ ok: false, error: { name: 'Error', message, retry } })
