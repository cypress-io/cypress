import type { RemoteSnapshotDocument } from '@packages/types'

const CACHE_SIZE = 10

// Reads the experimental driver's snapshots from the server, which holds them so the runner doesn't have to
export const createRemoteSnapshotClient = (namespace: string) => {
  const cache = new Map<string, Promise<RemoteSnapshotDocument>>()

  return {
    get (id: string): Promise<RemoteSnapshotDocument> {
      const cached = cache.get(id)

      if (cached) {
        return cached
      }

      const fetched = fetch(`/${namespace}/remote-snapshots/${encodeURIComponent(id)}`, { credentials: 'same-origin' })
      .then((res): Promise<RemoteSnapshotDocument> => {
        if (!res.ok) {
          throw new Error(res.status === 404 ? 'it is no longer stored' : `the server answered ${res.status}`)
        }

        return res.json()
      })

      // the oldest goes first, since Maps keep insertion order
      if (cache.size >= CACHE_SIZE) {
        cache.delete(cache.keys().next().value!)
      }

      cache.set(id, fetched)
      fetched.catch(() => {
        if (cache.get(id) === fetched) {
          cache.delete(id)
        }
      })

      return fetched
    },

    // absolute, since a snapshot's <base> points relative URLs at the AUT
    imageUrl (id: string) {
      return new URL(`/${namespace}/remote-snapshots/images/${encodeURIComponent(id)}`, window.location.origin).href
    },

    clear () {
      cache.clear()
    },
  }
}

export type RemoteSnapshotClient = ReturnType<typeof createRemoteSnapshotClient>
