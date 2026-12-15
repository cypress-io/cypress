import type { RemoteSnapshotDocument } from '@packages/types'
import { LIVE_AUT_SNAPSHOT, canvasImageIds, findHighlightedDocument, isRemoteSnapshotRef, renderRemoteSnapshot, showSnapshotMessage } from './remote-snapshot'
import type { RemoteSnapshotRef } from './remote-snapshot'
import type { RemoteSnapshotClient } from './remote-snapshot-client'

// A snapshot's markup comes from the AUT, so its frame runs no scripts. allow-same-origin lets the
// runner write and highlight its document.
const SANDBOX = 'allow-same-origin'

const IMAGE_WAIT_MS = 1000

// an image that can't be read, so the <img> shows the browser's broken-image icon
const BROKEN_IMAGE = 'data:,'

interface RemoteSnapshotProps {
  coords?: { x: number, y: number }
  highlightAttr?: string
}

// The blob URLs one render draws its canvases from, freed together once the render isn't shown
class ImageUrls {
  private urls: string[] = []
  private freed = false

  create (blob: Blob) {
    if (this.freed) {
      return BROKEN_IMAGE
    }

    const url = URL.createObjectURL(blob)

    this.urls.push(url)

    return url
  }

  free () {
    this.freed = true
    this.urls.forEach((url) => URL.revokeObjectURL(url))
    this.urls = []
  }
}

type Highlight = (doc: Document, props: { coords?: RemoteSnapshotProps['coords'], highlightAttr: string }) => void

// Shows the experimental driver's snapshots in a frame over the AUT, which stays loaded underneath
export class RemoteSnapshotFrame {
  readonly $iframe: JQuery<HTMLIFrameElement>
  // counts what was last asked for, so a snapshot that finishes loading late isn't shown
  private render = 0
  // the render whose snapshot is still being fetched and drawn
  private loading?: number
  // why the snapshot last asked for wasn't drawn, once it's done loading
  private latest: Promise<string | undefined> = Promise.resolve(undefined)
  private shownImages = new ImageUrls()

  constructor ($: (html: string, attrs: object) => JQuery<HTMLIFrameElement>, name: string, readonly client: RemoteSnapshotClient, private highlight: Highlight) {
    this.$iframe = $('<iframe>', {
      id: name,
      name,
      title: name,
      class: 'aut-snapshot-iframe aut-remote-snapshot-iframe',
      sandbox: SANDBOX,
    })

    // Hidden with visibility rather than display, so it keeps a layout that the snapshot's scroll
    // positions apply to while it's written
    this.$iframe.css('visibility', 'hidden')
  }

  // shows a remote snapshot, or hides the frame for anything else; true when the AUT needs nothing restored
  restore (snapshot: unknown, props: RemoteSnapshotProps = {}) {
    if (isRemoteSnapshotRef(snapshot)) {
      void this.show(snapshot, props)

      return true
    }

    this.hide()

    return snapshot === LIVE_AUT_SNAPSHOT
  }

  async show ({ remote }: RemoteSnapshotRef, { coords, highlightAttr = 'data-cypress-el' }: RemoteSnapshotProps) {
    const render = ++this.render

    this.loading = render

    const loaded = this.load(render, remote, coords, highlightAttr)

    this.latest = loaded.catch((err) => (err instanceof Error ? err.message : String(err)))

    try {
      await loaded
    } finally {
      if (this.loading === render) {
        this.loading = undefined
      }
    }
  }

  get isLoading () {
    return this.loading === this.render
  }

  // resolves with why the snapshot last asked for isn't shown, or with nothing once it's drawn or dropped for a newer one
  async settled (timeoutMs: number): Promise<string | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve(`it didn't load within ${timeoutMs / 1000} seconds`), timeoutMs)
    })

    try {
      return await Promise.race([this.lastLoaded(), timedOut])
    } finally {
      clearTimeout(timer)
    }
  }

  private async lastLoaded () {
    let awaited: Promise<string | undefined>
    let failure: string | undefined

    do {
      awaited = this.latest
      failure = await awaited
    } while (awaited !== this.latest)

    return failure
  }

  private async load (render: number, remote: RemoteSnapshotRef['remote'], coords: RemoteSnapshotProps['coords'], highlightAttr: string): Promise<string | undefined> {
    const frame = this.$iframe[0]
    let snapshot: RemoteSnapshotDocument | undefined
    let failure: string | undefined

    try {
      snapshot = await this.client.get(await remote.id)
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err)
    }

    // a newer snapshot was asked for, or the live AUT put back, while this one loaded
    if (render !== this.render) {
      return undefined
    }

    // the click guard doesn't stop every navigation, and one to another origin leaves a frame the runner can't write to
    const doc = frame.contentDocument ?? await this.blank()
    // it covers the AUT rather than hiding it, so the live page keeps its size, scroll and focus
    const show = () => this.$iframe.css('visibility', 'visible')

    if (!doc || render !== this.render) {
      return undefined
    }

    if (!snapshot) {
      showSnapshotMessage(doc, `This snapshot can't be shown: ${failure}`)
      show()

      return failure
    }

    // shown with its canvases drawn, unless an image is slow; one that fails to load shows as broken
    const deadline = Date.now() + IMAGE_WAIT_MS
    const settle = (loading: Promise<unknown>[]) => {
      return Promise.race([Promise.all(loading), new Promise((resolve) => setTimeout(resolve, Math.max(0, deadline - Date.now())))])
    }
    const urls = new ImageUrls()
    const loaded = new Map<string, string>()
    const loading = new Map(canvasImageIds(snapshot).map((id) => {
      return [id, this.client.image(id).then((blob) => urls.create(blob), () => BROKEN_IMAGE).then((url) => {
        loaded.set(id, url)

        return url
      })]
    }))
    let written = false

    try {
      // loaded before the snapshot is written, so the snapshot already shown stays until they're ready;
      // in the frame's document, since Firefox draws a blob URL decoded in another document a frame late
      await settle([...loading.values()].map(async (url) => {
        const img = doc.createElement('img')

        img.src = await url

        return img.decode().catch(() => {})
      }))

      if (render !== this.render) {
        return undefined
      }

      const images = renderRemoteSnapshot(doc, snapshot, highlightAttr, (img, id) => {
        const url = loaded.get(id)

        if (url) {
          img.src = url
        } else {
          void loading.get(id)?.then((later) => {
            img.src = later
          })
        }
      })

      written = true
      this.shownImages.free()
      this.shownImages = urls

      // a frame's agent measures click coordinates in that frame's viewport, so its subject is highlighted there
      // and coordinates measured in an iframe whose subject is gone have no document to go in
      const highlightDoc = findHighlightedDocument(doc, highlightAttr) ?? (coords && !remote.subjectOutsideAutDocument ? doc : undefined)

      if (highlightDoc) {
        this.highlight(highlightDoc, { coords, highlightAttr })
      }

      await settle(images.map((img) => img.decode().catch(() => {})))

      if (render === this.render) {
        show()
      }
    } finally {
      if (!written) {
        urls.free()
      }
    }

    return undefined
  }

  hide () {
    this.render++
    this.$iframe.css('visibility', 'hidden')
    this.shownImages.free()
  }

  destroy () {
    this.hide()
    this.$iframe.remove()
    this.client.clear()
  }

  private blank () {
    const frame = this.$iframe[0]

    return new Promise<Document | null>((resolve) => {
      frame.addEventListener('load', () => resolve(frame.contentDocument), { once: true })
      frame.src = 'about:blank'
    })
  }
}
