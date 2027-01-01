import path from 'path'
import os from 'os'
import { ensureDir, remove } from 'fs-extra'
import Debug from 'debug'
import { resolveCypressCacheRoot } from '../../util/cypress-cache'
import { withBundleCacheContext } from './bundle_cache_context'

const debug = Debug('cypress:server:cloud:bundles:cache-root')

const BUNDLES_DIRNAME = 'bundles'

const getBundleCacheRoot = (): string => {
  return path.join(resolveCypressCacheRoot(), BUNDLES_DIRNAME)
}

export const getBundleCacheDir = (kind: 'cy-prompt' | 'studio'): string => {
  return path.join(getBundleCacheRoot(), kind)
}

export const getFallbackBundleCacheDir = (kind: 'cy-prompt' | 'studio'): string => {
  return path.join(os.tmpdir(), 'cypress-cache', BUNDLES_DIRNAME, kind)
}

// A read-only filesystem usually surfaces as ENOENT rather than EROFS: when a
// recursive `mkdir` fails with EROFS, Node stats the missing directory and
// reports that error instead. ENOTDIR means part of the path is a file or a
// broken symlink.
const UNUSABLE_DIR_CODES = new Set<unknown>(['EACCES', 'EPERM', 'EROFS', 'ENOENT', 'ENOTDIR'])

export const isUnusableDirError = (err: unknown): err is NodeJS.ErrnoException => {
  const code = typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined

  return UNUSABLE_DIR_CODES.has(code)
}

const randomSuffix = (): string => Math.random().toString(36).substring(2, 15)

// `ensureDir` is a no-op on an existing directory and never checks whether we can
// write into it, so confirm writability by creating (and removing) a sentinel
// child — the same `mkdir`-of-a-child operation the bundle flow later performs.
// The `.staging-` prefix means a probe left behind by a failed cleanup is reaped
// by sweepOrphanStaging rather than lingering forever.
const ensureDirWritable = async (dir: string): Promise<void> => {
  await ensureDir(dir)

  const probe = path.join(dir, `.staging-probe-${randomSuffix()}`)

  await ensureDir(probe)
  await remove(probe).catch(() => { /* best-effort cleanup */ })
}

export const ensureWritableFallbackBundleCacheDir = async (kind: 'cy-prompt' | 'studio'): Promise<string> => {
  const fallback = getFallbackBundleCacheDir(kind)

  await withBundleCacheContext('tmp-fallback', () => ensureDirWritable(fallback))

  return fallback
}

// Ensure a writable bundle cache dir, returning the directory that was created.
// When the configured Cypress cache folder can't be created or written to (e.g. a
// root-owned or read-only cache in locked-down CI), fall back to the OS temp dir
// rather than failing outright.
export const ensureWritableBundleCacheDir = async (kind: 'cy-prompt' | 'studio'): Promise<string> => {
  const primary = getBundleCacheDir(kind)

  try {
    await withBundleCacheContext('primary-cache', () => ensureDirWritable(primary))

    return primary
  } catch (err) {
    if (!isUnusableDirError(err)) throw err

    debug('bundle cache dir %s not usable (%s); falling back to %s', primary, err.code, getFallbackBundleCacheDir(kind))

    return ensureWritableFallbackBundleCacheDir(kind)
  }
}
