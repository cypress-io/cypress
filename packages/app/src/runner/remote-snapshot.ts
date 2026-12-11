import type { RemoteSnapshotDocument } from '@packages/types'
import { REMOTE_SNAPSHOT_ID_ATTR, applyRemoteSnapshotChanges, remoteSnapshotElementKey, resolveRemoteSnapshotPath } from '@packages/types/src/remote-snapshot-key'

// the experimental driver's snapshot, which the server holds until the runner fetches it by id
export interface RemoteSnapshotRef {
  remote: { id: PromiseLike<string>, subjectOutsideAutDocument?: boolean }
}

// stands for the live AUT, which a remote snapshot is shown over rather than in place of
export const LIVE_AUT_SNAPSHOT = { liveAut: true } as const

export type LiveAutSnapshot = typeof LIVE_AUT_SNAPSHOT

export const isRemoteSnapshotRef = (snapshot: unknown): snapshot is RemoteSnapshotRef => {
  return typeof snapshot === 'object' && snapshot !== null && 'remote' in snapshot && typeof snapshot.remote === 'object' && snapshot.remote !== null && 'id' in snapshot.remote
}

// The same walk as the agent's capture, so the elements line up with a snapshot's `tags`. A parsed
// snapshot runs no scripts, so a noscript's contents are elements, not text.
const walkElements = (root: ParentNode, visit: (el: Element) => void) => {
  const walk = (parent: ParentNode) => {
    for (let el = parent.firstElementChild; el; el = el.nextElementSibling) {
      visit(el)

      if (el.localName === 'noscript') {
        continue
      }

      if (el.shadowRoot) {
        walk(el.shadowRoot)
      }

      walk(el)
    }
  }

  walk(root)
}

const isElement = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE

// unlike querySelectorAll, also finds a highlighted subject inside a shadow root, or the root itself
export const findHighlighted = (root: ParentNode, highlightAttr: string): Element[] => {
  const found: Element[] = isElement(root) && root.hasAttribute(highlightAttr) ? [root] : []

  walkElements(root, (el) => {
    if (el.hasAttribute(highlightAttr)) {
      found.push(el)
    }
  })

  return found
}

// how far past an element the parse may have added others before it, such as a <tbody>
const ALIGN_LOOKAHEAD = 8

// Gives each captured position the parsed element with its key, skipping elements the parser added.
// A captured element the parser dropped or moved elsewhere, such as content fostered out of a
// table, has none.
const alignElements = (keys: readonly string[], parsed: readonly Element[]) => {
  const parsedKeys = parsed.map(remoteSnapshotElementKey)
  const aligned: (Element | undefined)[] = []
  let next = 0

  keys.forEach((key, position) => {
    const end = Math.min(parsed.length, next + ALIGN_LOOKAHEAD + 1)

    for (let candidate = next; candidate < end; candidate++) {
      if (parsedKeys[candidate] === key) {
        aligned[position] = parsed[candidate]
        next = candidate + 1

        return
      }
    }
  })

  return aligned
}

// each element the agent marked with REMOTE_SNAPSHOT_ID_ATTR, by its number
const markedElements = (parsed: readonly Element[]) => {
  const marked: (Element | undefined)[] = []

  parsed.forEach((el) => {
    const id = el.getAttribute(REMOTE_SNAPSHOT_ID_ATTR)

    if (id !== null) {
      marked[Number(id)] = el
      el.removeAttribute(REMOTE_SNAPSHOT_ID_ATTR)
    }
  })

  return marked
}

const parsedElementsOf = (parsed: Document, keys: readonly string[]) => {
  const parsedElements: Element[] = []

  walkElements(parsed, (el) => parsedElements.push(el))

  return keys.length ? alignElements(keys, parsedElements) : markedElements(parsedElements)
}

const locatedElements = (parsed: Document, locate: NonNullable<RemoteSnapshotDocument['locate']>) => {
  return locate.map((path) => {
    const found = resolveRemoteSnapshotPath(parsed, path)

    return found && isElement(found) ? found : undefined
  })
}

interface ParseHTMLUnsafe {
  parseHTMLUnsafe: (html: string) => Document
}

// Document.parseHTMLUnsafe is newer than this TypeScript's DOM types
const hasParseHTMLUnsafe = (ctor: unknown): ctor is ParseHTMLUnsafe => typeof Reflect.get(Object(ctor), 'parseHTMLUnsafe') === 'function'

// the ids of a snapshot's canvas images, in its document and its frames
export const canvasImageIds = (snapshot: RemoteSnapshotDocument): string[] => {
  return [
    ...Object.values(snapshot.elements).flatMap((state) => (state.canvasImage ? [state.canvasImage] : [])),
    ...Object.values(snapshot.frames).flatMap((frame) => (frame.kind === 'document' ? canvasImageIds(frame.document) : [])),
  ]
}

export const showSnapshotMessage = (doc: Document, message: string) => {
  doc.open()
  doc.write('<!DOCTYPE html><body style="font:14px sans-serif;color:#555;padding:8px"></body>')
  doc.close()
  doc.body.textContent = message
}

// guards by tag, since a snapshot's elements belong to another document's realm
const isTag = <K extends keyof HTMLElementTagNameMap>(el: Element, tag: K): el is HTMLElementTagNameMap[K] => el.localName === tag

const isFrame = (el: Element): el is HTMLIFrameElement => el.localName === 'iframe' || el.localName === 'frame'

// the snapshot's document, or one of its frames', that holds the highlighted subject
export const findHighlightedDocument = (doc: Document, highlightAttr: string): Document | undefined => {
  if (findHighlighted(doc, highlightAttr).length) {
    return doc
  }

  const frames: HTMLIFrameElement[] = []

  walkElements(doc, (el) => {
    if (isFrame(el)) {
      frames.push(el)
    }
  })

  for (const frame of frames) {
    const found = frame.contentDocument ? findHighlightedDocument(frame.contentDocument, highlightAttr) : undefined

    if (found) {
      return found
    }
  }

  return undefined
}

// Writes a snapshot into `doc`, which must be in a frame sandboxed without allow-scripts, since a
// snapshot's markup comes from the AUT. Marks the elements the capture highlighted with `highlightAttr`,
// and draws each canvas from the absolute URL `imageUrl` gives for its stored image. Returns those
// images, in this document and its frames, which load after it returns.
export const renderRemoteSnapshot = (doc: Document, snapshot: RemoteSnapshotDocument, highlightAttr: string, imageUrl: (id: string) => string): HTMLImageElement[] => {
  const win = doc.defaultView

  if (!win || !hasParseHTMLUnsafe(win.Document)) {
    showSnapshotMessage(doc, 'This browser can\'t show snapshots from the experimental driver.')

    return []
  }

  const parsed = win.Document.parseHTMLUnsafe(snapshot.html)

  if (snapshot.changes && !applyRemoteSnapshotChanges(parsed, snapshot.changes)) {
    showSnapshotMessage(doc, 'This snapshot couldn\'t be rebuilt from what changed in the page.')

    return []
  }

  const elements = snapshot.locate ? locatedElements(parsed, snapshot.locate) : parsedElementsOf(parsed, snapshot.keys)
  const children: [HTMLIFrameElement, RemoteSnapshotDocument['frames'][number]][] = []
  const sheets: [number, Element, string][] = []
  const canvases: [number, Element, string][] = []
  const images: HTMLImageElement[] = []

  Object.entries(snapshot.frames).forEach(([position, frame]) => {
    const el = elements[Number(position)]

    if (el && isFrame(el)) {
      // the frame is drawn from the snapshot, never loaded
      el.removeAttribute('src')
      el.removeAttribute('srcdoc')
      // a sandbox without allow-same-origin would keep the runner from writing into the frame; the
      // snapshot's own sandbox still keeps scripts from running in every frame inside it
      el.removeAttribute('sandbox')
      children.push([el, frame])
    }
  })

  Object.entries(snapshot.elements).forEach(([key, state]) => {
    const position = Number(key)
    const el = elements[position]

    if (!el) {
      return
    }

    if (state.highlight) {
      el.setAttribute(highlightAttr, 'true')
    }

    if (state.css !== undefined && (el.localName === 'style' || el.localName === 'link')) {
      sheets.push([position, el, state.css])
    }

    if (state.canvasImage && el.localName === 'canvas') {
      canvases.push([position, el, imageUrl(state.canvasImage)])
    }
  })

  // the CSSOM's rules, so rules added with insertRule are kept and a <link> isn't fetched again
  sheets.forEach(([position, el, css]) => {
    const style = parsed.createElement('style')

    style.textContent = css

    for (const { name, value } of Array.from(el.attributes)) {
      if (name !== 'href' && name !== 'rel') {
        style.setAttribute(name, value)
      }
    }

    el.replaceWith(style)
    elements[position] = style
  })

  // a frame without scripting shows a canvas's fallback content instead of its bitmap
  canvases.forEach(([position, el, src]) => {
    const img = parsed.createElement('img')

    for (const { name, value } of Array.from(el.attributes)) {
      img.setAttribute(name, value)
    }

    img.src = src
    images.push(img)
    el.replaceWith(img)
    elements[position] = img
  })

  // a sandbox without allow-scripts already stops a refresh in the browsers checked; this doesn't rely on it
  parsed.querySelectorAll('meta[http-equiv="refresh" i]').forEach((meta) => meta.remove())

  // relative URLs resolve against the AUT's page, not the runner's
  const base = parsed.createElement('base')

  base.href = snapshot.baseUri
  parsed.head.prepend(base)

  // a fresh about:blank is in quirks mode until a doctype is written
  doc.open()
  doc.write(parsed.compatMode === 'CSS1Compat' ? '<!DOCTYPE html>' : '')
  doc.close()
  doc.replaceChild(doc.adoptNode(parsed.documentElement), doc.documentElement)

  Object.entries(snapshot.elements).forEach(([position, state]) => {
    const el = elements[Number(position)]

    if (!el) {
      return
    }

    if (state.value !== undefined && (isTag(el, 'input') || isTag(el, 'textarea'))) {
      el.value = state.value
    }

    if (state.checked !== undefined && isTag(el, 'input')) {
      el.checked = state.checked
    }

    if (state.selected !== undefined && isTag(el, 'option')) {
      el.selected = state.selected
    }
  })

  snapshot.adoptedSheets.forEach(({ host, css }) => {
    const root = host === -1 ? doc : elements[host]?.shadowRoot

    if (!root) {
      return
    }

    root.adoptedStyleSheets = css.map((text) => {
      const sheet = new win.CSSStyleSheet()

      sheet.replaceSync(text)

      return sheet
    })
  })

  children.forEach(([iframe, frame]) => {
    const childDoc = iframe.contentDocument

    if (!childDoc) {
      return
    }

    if (frame.kind === 'document') {
      images.push(...renderRemoteSnapshot(childDoc, frame.document, highlightAttr, imageUrl))
    } else {
      showSnapshotMessage(childDoc, frame.kind === 'missing' ? `This frame wasn't captured: ${frame.reason}` : 'This frame wasn\'t captured.')
    }
  })

  Object.entries(snapshot.elements).forEach(([position, state]) => {
    const el = elements[Number(position)]

    if (state.scroll && el) {
      [el.scrollLeft, el.scrollTop] = state.scroll
    }
  })

  win.scrollTo(snapshot.scroll.x, snapshot.scroll.y)

  // a link would navigate the frame away from the snapshot; doc.open removes this with the snapshot
  doc.addEventListener('click', (event) => event.preventDefault(), true)

  return images
}
