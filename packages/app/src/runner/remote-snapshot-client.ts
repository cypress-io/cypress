import type { RemoteSnapshotDocument } from '@packages/types'

const CACHE_SIZE = 10

// a markup is shared by the snapshots taken while a page changed little, so more of them are kept
const MARKUP_CACHE_SIZE = 20

const IMAGE_CACHE_SIZE = 20

// the oldest goes first, since Maps keep insertion order, and a failed fetch is asked for again
const cached = <T>(cache: Map<string, Promise<T>>, size: number, key: string, fetchIt: () => Promise<T>) => {
  const found = cache.get(key)

  if (found) {
    return found
  }

  const fetched = fetchIt()

  if (cache.size >= size) {
    cache.delete(cache.keys().next().value!)
  }

  cache.set(key, fetched)
  fetched.catch(() => {
    if (cache.get(key) === fetched) {
      cache.delete(key)
    }
  })

  return fetched
}

const read = async (url: string): Promise<Response> => {
  const res = await fetch(url, { credentials: 'same-origin' })

  if (!res.ok) {
    throw new Error(res.status === 404 ? 'it is no longer stored' : `the server answered ${res.status}`)
  }

  return res
}

const readJson = async <T>(url: string): Promise<T> => (await read(url)).json()

const documentsOf = (doc: RemoteSnapshotDocument): RemoteSnapshotDocument[] => {
  return [doc, ...Object.values(doc.frames).flatMap((frame) => (frame.kind === 'document' ? documentsOf(frame.document) : []))]
}

// Reads the experimental driver's snapshots from the server, which holds them so the runner doesn't have to
export const createRemoteSnapshotClient = (namespace: string) => {
  const cache = new Map<string, Promise<RemoteSnapshotDocument>>()
  const markups = new Map<string, Promise<string>>()
  const images = new Map<string, Promise<Blob>>()

  const getMarkup = (id: string) => {
    return cached(markups, MARKUP_CACHE_SIZE, id, () => readJson<{ html: string }>(`/${namespace}/remote-snapshots/markups/${encodeURIComponent(id)}`).then(({ html }) => html))
  }

  return {
    get (id: string): Promise<RemoteSnapshotDocument> {
      return cached(cache, CACHE_SIZE, id, async () => {
        const snapshot = await readJson<RemoteSnapshotDocument>(`/${namespace}/remote-snapshots/${encodeURIComponent(id)}`)

        await Promise.all(documentsOf(snapshot).map(async (doc) => {
          if (doc.markup) {
            doc.html = await getMarkup(doc.markup)
            delete doc.markup
          }
        }))

        return snapshot
      })
    },

    // An <img> pointed at the route would be a no-cors request, which the route's CORP header blocks
    // wherever the browser sees it as cross-origin, so the image is read here and drawn from a blob URL.
    image (id: string): Promise<Blob> {
      return cached(images, IMAGE_CACHE_SIZE, id, async () => (await read(`/${namespace}/remote-snapshots/images/${encodeURIComponent(id)}`)).blob())
    },

    clear () {
      cache.clear()
      markups.clear()
      images.clear()
    },
  }
}

export type RemoteSnapshotClient = ReturnType<typeof createRemoteSnapshotClient>
