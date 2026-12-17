import * as errors from '../../errors'
import type { SpecWithRelativeRoot } from '@packages/types'

export function resolveWorkerCount (requested: unknown): number {
  if (typeof requested === 'number' && Number.isInteger(requested) && requested >= 1) {
    return requested
  }

  return errors.throwErr('INVALID_WORKERS', requested)
}

export interface Shard {
  index: number
  total: number
}

export function parseShard (value: unknown): Shard {
  const match = /^(\d+)\/(\d+)$/.exec(String(value).trim())
  const index = Number(match?.[1])
  const total = Number(match?.[2])

  if (!match || !Number.isSafeInteger(total) || total < 1 || index < 1 || index > total) {
    errors.throwErr('INVALID_SHARD', value)
  }

  return { index, total }
}

// Depends only on the spec list, so every machine computes the same split.
export function shardSpecs (specs: SpecWithRelativeRoot[], { index, total }: Shard): SpecWithRelativeRoot[] {
  // `/` keys sort the same on Windows as on macOS and Linux
  const key = (spec: SpecWithRelativeRoot) => spec.relative.replace(/\\/g, '/')
  const sorted = [...specs].sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)

  return sorted.filter((_, i) => i % total === index - 1)
}
