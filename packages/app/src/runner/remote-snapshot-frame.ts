import type { RemoteSnapshotDocument } from '@packages/types'
import { LIVE_AUT_SNAPSHOT, canvasImageIds, findHighlightedDocument, isRemoteSnapshotRef, renderRemoteSnapshot, showSnapshotMessage } from './remote-snapshot'
import type { RemoteSnapshotRef } from './remote-snapshot'
import type { RemoteSnapshotClient } from './remote-snapshot-client'

// A snapshot's markup comes from the AUT, so its frame runs no scripts. allow-same-origin lets the
// runner write and highlight its document.
const SANDBOX = 'allow-same-origin'

const IMAGE_WAIT_MS = 1000

interface RemoteSnapshotProps {
  coords?: { x: number, y: number }
  highlightAttr?: string
}

type Highlight = (doc: Document, props: { coords?: RemoteSnapshotProps['coords'], highlightAttr: string }) => void

// Shows the experimental driver's snapshots in a frame over the AUT, which stays loaded underneath
export class RemoteSnapshotFrame {
  readonly $iframe: JQuery<HTMLIFrameElement>
  // counts what was last asked for, so a snapshot that finishes loading late isn't shown
  private render = 0
  // the render whose snapshot is still being fetched and drawn
  private loading?: number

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

    try {
      await this.load(render, remote, coords, highlightAttr)
    } finally {
      if (this.loading === render) {
        this.loading = undefined
      }
    }
  }

  get isLoading () {
    return this.loading === this.render
  }

  private async load (render: number, remote: RemoteSnapshotRef['remote'], coords: RemoteSnapshotProps['coords'], highlightAttr: string) {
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
      return
    }

    // the click guard doesn't stop every navigation, and one to another origin leaves a frame the runner can't write to
    const doc = frame.contentDocument ?? await this.blank()
    // it covers the AUT rather than hiding it, so the live page keeps its size, scroll and focus
    const show = () => this.$iframe.css('visibility', 'visible')

    if (!doc || render !== this.render) {
      return
    }

    if (!snapshot) {
      showSnapshotMessage(doc, `This snapshot can't be shown: ${failure}`)
      show()

      return
    }

    const imageUrl = (id: string) => this.client.imageUrl(id)
    // shown with its canvases drawn, unless an image is slow; one that fails to load shows as broken
    const deadline = Date.now() + IMAGE_WAIT_MS
    const settle = (loading: Promise<unknown>[]) => {
      return Promise.race([Promise.all(loading), new Promise((resolve) => setTimeout(resolve, Math.max(0, deadline - Date.now())))])
    }

    // loaded before the snapshot is written, so the snapshot already shown stays until they're ready;
    // the image route's cache header lets the snapshot's own images reuse these loads
    await settle(canvasImageIds(snapshot).map((id) => {
      const img = new Image()

      img.src = imageUrl(id)

      return img.decode().catch(() => {})
    }))

    if (render !== this.render) {
      return
    }

    const images = renderRemoteSnapshot(doc, snapshot, highlightAttr, imageUrl)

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
  }

  hide () {
    this.render++
    this.$iframe.css('visibility', 'hidden')
  }

  destroy () {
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
