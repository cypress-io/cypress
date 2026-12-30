import { hasCustomCacheFolder } from '../../util/cypress-cache'

export type BundleCacheLocation = 'primary-cache' | 'tmp-fallback'

export interface BundleCacheContext {
  bundleCacheLocation: BundleCacheLocation
  hasCustomCacheFolder: boolean
}

// Kept beside the error rather than on it, so callers still receive the original
// error unchanged.
const contexts = new WeakMap<object, BundleCacheContext>()

// Paths are stripped from reported errors, so record which bundle cache location
// was in use when `fn` failed.
export const withBundleCacheContext = async <T>(bundleCacheLocation: BundleCacheLocation, fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn()
  } catch (err) {
    if (typeof err === 'object' && err !== null) {
      contexts.set(err, { bundleCacheLocation, hasCustomCacheFolder: hasCustomCacheFolder() })
    }

    throw err
  }
}

export const getBundleCacheContext = (err: unknown): BundleCacheContext | undefined => {
  return typeof err === 'object' && err !== null ? contexts.get(err) : undefined
}
