import type { RemoteSnapshotDocument, RemoteSnapshotElementState, RemoteSnapshotFrame } from '@packages/types'

// the global a frame that is only captured for snapshots gets instead of the full agent
export const SNAPSHOT_GLOBAL = '__cypressSnapshot'

export interface SnapshotFrameStep {
  type: 'snapshotFrame'
  index: number
}

export const isSnapshotFrameSteps = (steps: readonly unknown[]): steps is [SnapshotFrameStep] => {
  const [step] = steps

  return steps.length === 1 && typeof step === 'object' && step !== null && Reflect.get(step, 'type') === 'snapshotFrame'
}

// Calls `visit` with each element and its position: tree order, entering each open shadow root
// before the host's children. The runner walks a restored snapshot the same way.
const walkElements = (root: ParentNode, visit: (el: Element, position: number) => void) => {
  let position = 0

  const walk = (parent: ParentNode) => {
    for (let el = parent.firstElementChild; el; el = el.nextElementSibling) {
      visit(el, position++)

      // its contents are text while scripts run, but elements in a parsed snapshot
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

const escapeAttr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

// `getHTML` leaves out the element it's called on
const openTag = (el: Element) => {
  return `<${el.localName}${Array.from(el.attributes, (attr) => ` ${attr.name}="${escapeAttr(attr.value)}"`).join('')}>`
}

const doctype = (doc: Document) => (doc.doctype ? new XMLSerializer().serializeToString(doc.doctype) : '')

// Element.getHTML is newer than this TypeScript's DOM types
interface GetHTML {
  getHTML: (options: { serializableShadowRoots: boolean, shadowRoots: ShadowRoot[] }) => string
}

const hasGetHTML = (el: Element): el is Element & GetHTML => typeof Reflect.get(el, 'getHTML') === 'function'

// a document's markup with the given open shadow roots, for the runner to parse
const serializeDocument = (doc: Document, shadowRoots: ShadowRoot[]) => {
  const root = doc.documentElement

  if (!hasGetHTML(root)) {
    throw new Error('This browser can\'t serialize a document with its shadow roots.')
  }

  return `${doctype(doc)}${openTag(root)}${root.getHTML({ serializableShadowRoots: true, shadowRoots })}</${root.localName}>`
}

// a sheet's rules as the CSSOM holds them, so rules added with insertRule are kept; undefined when cross-origin
const sheetText = (sheet: CSSStyleSheet | null): string | undefined => {
  if (!sheet) {
    return undefined
  }

  try {
    return Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n')
  } catch (err) {
    return undefined
  }
}

const adoptedCss = (root: Document | ShadowRoot) => Array.from(root.adoptedStyleSheets ?? [], (sheet) => sheetText(sheet) ?? '')

// toBlob copies the bitmap when called, then encodes it off the page's thread in Firefox and in idle
// time in Chromium, where toDataURL makes the page wait. WebKit encodes synchronously either way.
const encodeCanvas = (canvas: HTMLCanvasElement) => {
  return new Promise<string | undefined>((resolve) => {
    try {
      canvas.toBlob((blob) => {
        if (!blob) {
          resolve(undefined)

          return
        }

        const reader = new FileReader()

        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined)
        reader.onerror = () => resolve(undefined)
        reader.readAsDataURL(blob)
      })
    } catch (err) {
      // a canvas the page drew cross-origin images on can't be read back
      resolve(undefined)
    }
  })
}

interface CaptureResult {
  document: RemoteSnapshotDocument
  // the cross-origin iframes the snapshot names by index, for the server's frame hops
  remoteFrames: Element[]
  // the canvases' images, which fill in `document` once they settle
  encoding: Promise<unknown>[]
}

// Snapshots a document without changing it. Cross-origin iframes are left for the server, which
// captures each through the frame hop and puts it in place of its `remote` entry.
const captureDocument = (doc: Document, highlight: ReadonlySet<Element> = new Set()): CaptureResult => {
  const remoteFrames: Element[] = []
  const encoding: Promise<unknown>[] = []

  const capture = (current: Document): RemoteSnapshotDocument => {
    const elements: Record<number, RemoteSnapshotElementState> = {}
    const frames: Record<number, RemoteSnapshotFrame> = {}
    const shadowRoots: ShadowRoot[] = []
    const adoptedSheets: RemoteSnapshotDocument['adoptedSheets'] = []
    const documentSheets = adoptedCss(current)

    if (documentSheets.length) {
      adoptedSheets.push({ host: -1, css: documentSheets })
    }

    walkElements(current, (el, position) => {
      const state: RemoteSnapshotElementState = { tag: el.localName }

      if (el.shadowRoot) {
        shadowRoots.push(el.shadowRoot)

        const css = adoptedCss(el.shadowRoot)

        if (css.length) {
          adoptedSheets.push({ host: position, css })
        }
      }

      if (highlight.has(el)) {
        state.highlight = true
      }

      if (el.scrollTop || el.scrollLeft) {
        state.scroll = [el.scrollLeft, el.scrollTop]
      }

      switch (el.localName) {
        case 'input': {
          const input = el as HTMLInputElement

          state.value = input.value
          state.checked = input.checked
          break
        }
        case 'textarea':
          state.value = (el as HTMLTextAreaElement).value
          break
        case 'option':
          state.selected = (el as HTMLOptionElement).selected
          break
        case 'style':
          state.css = sheetText((el as HTMLStyleElement).sheet)
          break
        case 'link':
          state.css = sheetText((el as HTMLLinkElement).sheet)
          break
        case 'canvas':
          elements[position] = state
          encoding.push(encodeCanvas(el as HTMLCanvasElement).then((dataUrl) => {
            state.canvas = dataUrl
          }))

          break
        case 'iframe':
        case 'frame': {
          let child: Document | null = null

          try {
            child = (el as HTMLIFrameElement).contentDocument
          } catch (err) {
            // cross-origin
          }

          if (child?.documentElement) {
            frames[position] = { kind: 'document', document: capture(child) }
          } else if ((el as HTMLIFrameElement).contentWindow) {
            frames[position] = { kind: 'remote', index: remoteFrames.push(el) - 1 }
          } else {
            frames[position] = { kind: 'missing', reason: 'its document is not loaded' }
          }

          break
        }
        default:
          break
      }

      if (Object.keys(state).length > 1) {
        elements[position] = state
      }
    })

    const view = current.defaultView

    return {
      html: serializeDocument(current, shadowRoots),
      baseUri: current.baseURI,
      scroll: { x: view?.scrollX ?? 0, y: view?.scrollY ?? 0 },
      elements,
      adoptedSheets,
      frames,
    }
  }

  return { document: capture(doc), remoteFrames, encoding }
}

// The cross-origin iframes of the last capture in this frame. The server hops into them right
// after it, by index, so it finds the frames the capture saw.
let lastRemoteFrames: Element[] = []

export const captureForServer = async (highlight?: ReadonlySet<Element>) => {
  const { document: snapshot, remoteFrames, encoding } = captureDocument(document, highlight)

  lastRemoteFrames = remoteFrames
  await Promise.all(encoding)

  return snapshot
}

export const snapshotFrameOwner = ([{ index }]: [SnapshotFrameStep]): Element | string => {
  const el = lastRemoteFrames[index]

  if (!el) {
    return 'found no element'
  }

  return el.isConnected ? el : 'it was removed from the page after the snapshot'
}
