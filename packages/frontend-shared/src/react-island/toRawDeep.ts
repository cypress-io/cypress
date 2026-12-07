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
 * Only arrays and plain objects are walked. Class instances, such as stores and
 * the event manager, and built-ins such as Map and Set pass through as their raw
 * selves without being traversed, so changing one in place doesn't re-render
 * React.
 * A Vue ref is a class instance too, so one stored in a reactive array, where
 * Vue doesn't unwrap it, arrives as the ref rather than its value.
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

  let result: object

  if (Array.isArray(raw)) {
    // Safe because `raw` is an array, and toRaw returns the target of a proxy unchanged in shape
    const source = value as unknown as unknown[]
    let copy: unknown[] | undefined

    for (let i = 0; i < source.length; i++) {
      const child = toRawDeep(source[i], seen)

      if (child !== raw[i]) {
        copy ??= raw.slice()
        copy[i] = child
      }
    }

    result = copy ?? raw
  } else {
    // Safe because `raw` is a plain object, and toRaw returns the target of a proxy unchanged in shape
    const source = value as unknown as Record<string, unknown>
    let copy: Record<string, unknown> | undefined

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
