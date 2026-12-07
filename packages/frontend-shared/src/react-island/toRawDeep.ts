import { toRaw } from 'vue'

// Arrays count too: Object.keys lists their indexes, so one loop walks both
function isPlainContainer (value: object): value is Record<PropertyKey, unknown> {
  if (Array.isArray(value)) {
    return true
  }

  const prototype = Object.getPrototypeOf(value)

  return prototype === Object.prototype || prototype === null
}

// Keeps a null prototype, which `{ ...raw }` would replace with Object.prototype
function cloneContainer (raw: Record<PropertyKey, unknown>): Record<PropertyKey, unknown> {
  return Array.isArray(raw) ? raw.slice() : Object.assign(Object.create(Object.getPrototypeOf(raw)), raw)
}

const IN_PROGRESS = Symbol('in progress')

interface Walk {
  // Copy each container before walking its children
  eager: boolean
  seen: Map<object, unknown>
  foundCycle: boolean
}

function unwrap<T> (value: T, walk: Walk): T {
  if (typeof value !== 'object' || value === null) {
    return value
  }

  const raw = toRaw(value)

  if (!isPlainContainer(raw)) {
    return raw
  }

  if (walk.seen.has(raw)) {
    const known = walk.seen.get(raw)

    if (known === IN_PROGRESS) {
      walk.foundCycle = true

      return raw
    }

    // Safe because `seen` maps each raw container to its own unwrapped result
    return known as T
  }

  // Safe because `value` is either `raw` or a Vue proxy of it, so it has the same shape
  const source = value as unknown as Record<PropertyKey, unknown>
  let copy = walk.eager ? cloneContainer(raw) : undefined

  walk.seen.set(raw, copy ?? IN_PROGRESS)

  for (const key of Object.keys(source)) {
    const child = unwrap(source[key], walk)

    if (copy) {
      copy[key] = child
    } else if (child !== raw[key]) {
      copy = cloneContainer(raw)
      copy[key] = child
    }
  }

  const result = copy ?? raw

  walk.seen.set(raw, result)

  // Safe because the result has the same shape as `value`, with proxies replaced by their targets
  return result as T
}

/**
 * Swaps every Vue proxy in `value` for its raw object: `{ user: reactive({ name }) }`
 * becomes `{ user: { name } }`. A container is copied only when one of its
 * children changed, so unchanged objects keep their identity for React's
 * comparisons. When `value` holds a cycle, every container is copied instead,
 * because a back-reference to an original could still lead to a proxy.
 *
 * Only arrays and plain objects are walked. Anything else, such as a store, the
 * event manager, a Map or a Set, passes through as its raw self, so changing one
 * in place doesn't re-render React. That includes a Vue ref stored in a reactive
 * array, where Vue doesn't unwrap it: React receives the ref, not its value.
 *
 * Children are read through `value`, not through its raw object, so when this
 * runs inside a Vue effect, every reactive property it reads becomes a
 * dependency of that effect.
 */
export function toRawDeep<T> (value: T): T {
  const lazy: Walk = { eager: false, seen: new Map(), foundCycle: false }
  const result = unwrap(value, lazy)

  if (!lazy.foundCycle) {
    return result
  }

  return unwrap(value, { eager: true, seen: new Map(), foundCycle: false })
}
