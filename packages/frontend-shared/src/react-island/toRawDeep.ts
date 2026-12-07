import { toRaw } from 'vue'

function isPlainContainer (value: object): value is Record<PropertyKey, unknown> | unknown[] {
  if (Array.isArray(value)) {
    return true
  }

  const prototype = Object.getPrototypeOf(value)

  return prototype === Object.prototype || prototype === null
}

// Keeps a null prototype, which `{ ...raw }` would replace with Object.prototype
function clonePlainObject (raw: Record<PropertyKey, unknown>): Record<PropertyKey, unknown> {
  return Object.assign(Object.create(Object.getPrototypeOf(raw)), raw)
}

/**
 * Swaps every Vue proxy in `value` for its raw object: `{ user: reactive({ name }) }`
 * becomes `{ user: { name } }`. A container is copied only when one of its
 * children changed, so unchanged objects keep their identity for React's
 * comparisons.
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
export function toRawDeep<T> (value: T, seen = new Map<object, unknown>()): T {
  if (typeof value !== 'object' || value === null) {
    return value
  }

  const raw = toRaw(value)

  if (!isPlainContainer(raw)) {
    return raw
  }

  if (seen.has(raw)) {
    // Safe because `seen` maps each raw container to its own unwrapped result
    return seen.get(raw) as T
  }

  // A cycle back to this container resolves to the raw object
  seen.set(raw, raw)

  // Safe because `value` is either `raw` or a Vue proxy of it, so it has the same shape
  const source = value as unknown as Record<PropertyKey, unknown> | unknown[]
  let result: object = raw

  if (Array.isArray(raw) && Array.isArray(source)) {
    let copy: unknown[] | undefined

    for (let i = 0; i < source.length; i++) {
      const child = toRawDeep(source[i], seen)

      if (child !== raw[i]) {
        copy ??= raw.slice()
        copy[i] = child
      }
    }

    result = copy ?? raw
  } else if (!Array.isArray(raw) && !Array.isArray(source)) {
    let copy: Record<PropertyKey, unknown> | undefined

    for (const key of Object.keys(source)) {
      const child = toRawDeep(source[key], seen)

      if (child !== raw[key]) {
        copy ??= clonePlainObject(raw)
        copy[key] = child
      }
    }

    result = copy ?? raw
  }

  seen.set(raw, result)

  // Safe because the result has the same shape as `value`, with proxies replaced by their targets
  return result as T
}
