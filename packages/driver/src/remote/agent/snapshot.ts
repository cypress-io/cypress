import type { RemoteSnapshotDocument, RemoteSnapshotElementState, RemoteSnapshotFrame } from '@packages/types'
import { remoteSnapshotElementKey } from '@packages/types/src/remote-snapshot-key'

// the global a frame that is only captured for snapshots gets instead of the full agent
export const SNAPSHOT_GLOBAL = '__cypressSnapshot'

export interface SnapshotFrameStep {
  type: 'snapshotFrame'
  // the capture whose iframes `index` counts
  capture: string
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

// guards by tag, since a same-origin iframe's elements belong to that frame's realm
// An SVG or MathML element can share an HTML tag's name, such as a <template> or <canvas> inside
// an <svg>, without the HTML element's properties.
const isTag = <K extends keyof HTMLElementTagNameMap>(el: Element, tag: K): el is HTMLElementTagNameMap[K] => {
  return el.localName === tag && el.namespaceURI === 'http://www.w3.org/1999/xhtml'
}

// an SVG <style> has a sheet too
const hasSheet = (el: Element): el is Element & LinkStyle => (el.localName === 'style' || el.localName === 'link') && 'sheet' in el

const isFrame = (el: Element): el is HTMLIFrameElement | HTMLFrameElement => el.localName === 'iframe' || el.localName === 'frame'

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

const isPassword = (el: Element): el is HTMLInputElement => isTag(el, 'input') && el.type === 'password'

// a password's `value` attribute, which a framework such as React keeps in step with what was typed, is left out
const keyOf = (el: Element) => {
  if (!isPassword(el)) {
    return remoteSnapshotElementKey(el)
  }

  return remoteSnapshotElementKey({ localName: el.localName, attributes: Array.from(el.attributes).filter((attr) => attr.name !== 'value') })
}

// Document.parseHTMLUnsafe is newer than this TypeScript's DOM types
interface ParseHTMLUnsafe {
  parseHTMLUnsafe: (html: string) => Document
}

const hasParseHTMLUnsafe = (ctor: unknown): ctor is ParseHTMLUnsafe => typeof Reflect.get(Object(ctor), 'parseHTMLUnsafe') === 'function'

const serializeDocument = (doc: Document, shadowRoots: ShadowRoot[]) => {
  const root = doc.documentElement

  if (!hasGetHTML(root)) {
    throw new Error('This browser can\'t serialize a document with its shadow roots.')
  }

  return `${doctype(doc)}${openTag(root)}${root.getHTML({ serializableShadowRoots: true, shadowRoots })}</${root.localName}>`
}

// the CSSOM writes every URL in a rule as url("..."), escaping quotes and backslashes in it
const CSS_URL = /url\("((?:[^"\\]|\\.)*)"\)/g

// `url("fonts/a.woff")` in /css/site.css becomes `url("http://localhost:3500/css/fonts/a.woff")`. The
// runner restores a linked sheet as a <style>, where URLs resolve against the page instead.
const absoluteUrls = (css: string, sheetUrl: string) => {
  return css.replace(CSS_URL, (match, escaped: string) => {
    const url = escaped.replace(/\\(.)/g, '$1')

    // a fragment names an element of the page, such as an SVG filter
    if (url.startsWith('#')) {
      return match
    }

    try {
      return `url(${JSON.stringify(new URL(url, sheetUrl).href)})`
    } catch (err) {
      return match
    }
  })
}

// a sheet's rules as the CSSOM holds them, so rules added with insertRule are kept; undefined when cross-origin
const sheetText = (sheet: CSSStyleSheet | null): string | undefined => {
  if (!sheet) {
    return undefined
  }

  try {
    const css = Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n')

    return sheet.href ? absoluteUrls(css, sheet.href) : css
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
  // the canvases' PNG data URLs, by the `canvasEncoding` of each canvas in `document`
  encoding: Promise<string | undefined>[]
}

// The markup with every password's `value` attribute removed, by parsing it and serializing it again,
// since the page itself can't be changed. Parsing gives the runner's parse of it the same elements.
// every password with a `value` attribute that `root`'s markup holds, a <template>'s content and open
// shadow roots included
const passwordsWithAttribute = (root: ParentNode, found: HTMLInputElement[] = []): HTMLInputElement[] => {
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (isPassword(el) && el.hasAttribute('value')) {
      found.push(el)
    } else if (isTag(el, 'template')) {
      passwordsWithAttribute(el.content, found)
    }

    if (el.shadowRoot) {
      passwordsWithAttribute(el.shadowRoot, found)
    }
  }

  return found
}

const withoutPasswordAttributes = (html: string) => {
  const parsed = hasParseHTMLUnsafe(Document) ? Document.parseHTMLUnsafe(html) : new DOMParser().parseFromString(html, 'text/html')
  const shadowRoots: ShadowRoot[] = []

  passwordsWithAttribute(parsed).forEach((el) => el.removeAttribute('value'))
  walkElements(parsed, (el) => {
    if (el.shadowRoot) {
      shadowRoots.push(el.shadowRoot)
    }
  })

  return serializeDocument(parsed, shadowRoots)
}

// Snapshots a document without changing it. Cross-origin iframes, and every iframe when `hopFrames`
// is set, are left for the server, which captures each through the frame hop and puts it in place
// of its `remote` entry.
const captureDocument = (doc: Document, highlight: ReadonlySet<Element>, hopFrames: boolean): CaptureResult => {
  const remoteFrames: Element[] = []
  const encoding: Promise<string | undefined>[] = []

  const capture = (current: Document): RemoteSnapshotDocument => {
    const keys: string[] = []
    const elements: Record<number, RemoteSnapshotElementState> = {}
    const frames: Record<number, RemoteSnapshotFrame> = {}
    const shadowRoots: ShadowRoot[] = []
    const adoptedSheets: RemoteSnapshotDocument['adoptedSheets'] = []
    const documentSheets = adoptedCss(current)

    if (documentSheets.length) {
      adoptedSheets.push({ host: -1, css: documentSheets })
    }

    walkElements(current, (el, position) => {
      const state: RemoteSnapshotElementState = {}

      keys.push(keyOf(el))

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

      if (isTag(el, 'input')) {
        // a file input's value is a placeholder path, which the runner can't set
        if (el.type === 'password') {
          // the snapshot is stored on disk, and the field shows only how many characters it holds
          state.value = '*'.repeat(el.value.length)
        } else if (el.type !== 'file') {
          state.value = el.value
        }

        state.checked = el.checked
      } else if (isTag(el, 'textarea')) {
        state.value = el.value
      } else if (isTag(el, 'option')) {
        state.selected = el.selected
      } else if (hasSheet(el)) {
        state.css = sheetText(el.sheet)
      } else if (isTag(el, 'canvas')) {
        state.canvasEncoding = encoding.push(encodeCanvas(el)) - 1
      } else if (isFrame(el)) {
        let child: Document | null = null

        try {
          child = el.contentDocument
        } catch (err) {
          // cross-origin
        }

        if (child?.documentElement && !hopFrames) {
          frames[position] = { kind: 'document', document: capture(child) }
        } else if (el.contentWindow) {
          frames[position] = { kind: 'remote', index: remoteFrames.push(el) - 1 }
        } else {
          frames[position] = { kind: 'missing', reason: 'its document is not loaded' }
        }
      }

      if (Object.keys(state).length) {
        elements[position] = state
      }
    })

    const view = current.defaultView

    return {
      html: passwordsWithAttribute(current).length ? withoutPasswordAttributes(serializeDocument(current, shadowRoots)) : serializeDocument(current, shadowRoots),
      baseUri: current.baseURI,
      scroll: { x: view?.scrollX ?? 0, y: view?.scrollY ?? 0 },
      keys,
      elements,
      adoptedSheets,
      frames,
    }
  }

  return { document: capture(doc), remoteFrames, encoding }
}

// The server hops into a capture's cross-origin iframes by index, and collects its canvases after
// the test has moved on, while later captures in this frame may run
const KEPT_CAPTURES = 8
const CAPTURES_GLOBAL = '__cypressSnapshotCaptures'
const installed = Reflect.get(window, CAPTURES_GLOBAL)
// shared by the snapshot-only script and the agent, which installs beside it in the same world and
// then answers the calls for captures the snapshot-only script took
const captures: Map<string, Omit<CaptureResult, 'document'>> = installed instanceof Map ? installed : new Map()

Reflect.set(window, CAPTURES_GLOBAL, captures)

// A subject in an iframe is marked in that frame's agent, which only the capture of that frame
// sees, so a snapshot with a `mark` captures every iframe through its own hop.
export const captureForServer = (capture: string, highlight: ReadonlySet<Element> = new Set(), mark?: string) => {
  const { document: snapshot, remoteFrames, encoding } = captureDocument(document, highlight, mark !== undefined)

  captures.set(capture, { remoteFrames, encoding })
  Array.from(captures.keys()).slice(0, -KEPT_CAPTURES).forEach((key) => captures.delete(key))

  return snapshot
}

// each canvas's PNG data URL by its `canvasEncoding`, or undefined when it can't be read
export const captureCanvases = async (capture: string) => {
  const kept = captures.get(capture)

  if (!kept) {
    return []
  }

  const { encoding } = kept

  kept.encoding = []

  return Promise.all(encoding)
}

export const snapshotFrameOwner = ([{ capture, index }]: [SnapshotFrameStep]): Element | string => {
  const el = captures.get(capture)?.remoteFrames[index]

  if (!el) {
    return 'found no element'
  }

  return el.isConnected ? el : 'it was removed from the page after the snapshot'
}
