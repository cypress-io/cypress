import { REMOTE_SHADOW_ATTACHED_EVENT } from '@packages/types/src/injection'
import type { RemoteSnapshotDocument, RemoteSnapshotElementState, RemoteSnapshotFrame } from '@packages/types'
import { REMOTE_SNAPSHOT_ID_ATTR } from '@packages/types/src/remote-snapshot-key'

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

const serializeRoot = (root: Element, doctype: string, shadowRoots: ShadowRoot[]) => {
  if (!hasGetHTML(root)) {
    throw new Error('This browser can\'t serialize a document with its shadow roots.')
  }

  return `${doctype}${openTag(root)}${root.getHTML({ serializableShadowRoots: false, shadowRoots })}</${root.localName}>`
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

// A password's `value` attribute, which a framework such as React keeps in step with what was typed,
// is removed from the copy, a <template>'s content included
const stripPasswordValues = (root: ParentNode) => {
  root.querySelectorAll('input[value]').forEach((el) => {
    if (isPassword(el)) {
      el.removeAttribute('value')
    }
  })

  root.querySelectorAll('template').forEach((template) => {
    if (isTag(template, 'template')) {
      stripPasswordValues(template.content)
    }
  })
}

// What a document's last capture read that a later one can reuse until the page changes it
interface DocumentWatch {
  observe: (root: Node) => boolean
  takeChanged: () => boolean
  // the last capture's copy of the document, which the next reuses if nothing changed
  copy?: Element
  // the elements a later capture reads the scroll position of: those scrolled when the last capture
  // read them, and those that fired `scroll` since
  scrolled: Set<Element>
  // the elements with an open shadow root, found in what is added to the page, and from the AUT
  // script's report of an element in the page getting one
  hosts: Set<Element>
}

const isElement = (target: unknown): target is Element => typeof target === 'object' && target !== null && Reflect.get(target, 'nodeType') === Node.ELEMENT_NODE

const OBSERVED = { subtree: true, childList: true, attributes: true, characterData: true }

const watchDocument = (doc: Document): DocumentWatch => {
  const observed = new WeakSet<Node>()
  let changed = true

  // `root` and the shadow roots in it, at every depth
  const findHosts = (root: Element | ShadowRoot) => {
    const found = isElement(root) ? [root, ...Array.from(root.querySelectorAll('*'))] : Array.from(root.querySelectorAll('*'))

    found.forEach((el) => {
      const shadowRoot = el.shadowRoot

      if (shadowRoot && !watch.hosts.has(el)) {
        watch.hosts.add(el)
        watch.observe(shadowRoot)
        findHosts(shadowRoot)
      }
    })
  }

  const note = (records: MutationRecord[]) => {
    records.forEach((record) => {
      changed = true

      record.addedNodes.forEach((node) => {
        if (isElement(node)) {
          findHosts(node)
        }
      })
    })
  }

  const observer = new MutationObserver(note)

  const noteScroll = (event: Event) => {
    if (isElement(event.target)) {
      watch.scrolled.add(event.target)
    }
  }

  const noteShadowRoot = (event: Event) => {
    const [host] = event.composedPath()

    if (isElement(host) && host.shadowRoot) {
      changed = true
      findHosts(host)
    }
  }

  const watch: DocumentWatch = {
    // true when `root` wasn't observed yet, so a capture can't tell what changed in it
    observe: (root) => {
      if (observed.has(root)) {
        return false
      }

      observer.observe(root, OBSERVED)
      // `scroll` isn't composed, so one inside a shadow root never reaches the document
      root.addEventListener('scroll', noteScroll, { capture: true, passive: true })
      observed.add(root)

      return true
    },
    takeChanged: () => {
      note(observer.takeRecords())

      const was = changed

      changed = false

      return was
    },
    scrolled: new Set(),
    hosts: new Set(),
  }

  watch.observe(doc)
  doc.defaultView?.addEventListener(REMOTE_SHADOW_ATTACHED_EVENT, noteShadowRoot, { capture: true })

  if (doc.documentElement) {
    findHosts(doc.documentElement)
  }

  return watch
}

const WATCHES_GLOBAL = '__cypressSnapshotWatches'
const installedWatches = Reflect.get(window, WATCHES_GLOBAL)
// shared with the other script in this world, as `captures` is
const watches: WeakMap<Document, DocumentWatch> = installedWatches instanceof WeakMap ? installedWatches : new WeakMap()

Reflect.set(window, WATCHES_GLOBAL, watches)

const watchOf = (doc: Document) => {
  let watch = watches.get(doc)

  if (!watch) {
    watch = watchDocument(doc)
    watches.set(doc, watch)
  }

  return watch
}

// for a scroll the agent makes, since the next snapshot can come before its `scroll` event
export const noteScrolled = (el: Element) => {
  watchOf(el.ownerDocument).scrolled.add(el)
}

// A template's content is a fragment apart from the page, as is each nested template's content
const observeTemplate = (watch: DocumentWatch, template: HTMLTemplateElement): boolean => {
  let unobserved = watch.observe(template.content)

  template.content.querySelectorAll('template').forEach((nested) => {
    if (isTag(nested, 'template')) {
      unobserved = observeTemplate(watch, nested) || unobserved
    }
  })

  return unobserved
}

const parentOf = (el: Element): Element | null => {
  if (el.parentElement) {
    return el.parentElement
  }

  // a shadow root's host
  const host = Reflect.get(Object(el.parentNode), 'host')

  return isElement(host) ? host : null
}

// the highlighted elements and their ancestors, which scrolling a subject into view moves
const withAncestors = (elements: ReadonlySet<Element>) => {
  const found = new Set<Element>()

  elements.forEach((el) => {
    for (let current: Element | null = el; current && !found.has(current); current = parentOf(current)) {
      found.add(current)
    }
  })

  return found
}

// A document as one capture saw it. The markup is a copy taken with importNode, so the test can go on
// before it's serialized; what a copy doesn't keep (form state, scroll positions, CSSOM rules,
// adopted sheets, canvases, frames) is read from the page at capture time, by the copy's element.
interface ClonedDocument {
  root: Element
  doctype: string
  baseUri: string
  scroll: { x: number, y: number }
  states: Map<Element, RemoteSnapshotElementState>
  // keyed by the copy of each shadow root's host, and null for the document's own
  adoptedSheets: Map<Element | null, string[]>
  frames: Map<Element, ClonedFrame>
  // elements copied for this capture, none when it shares its copy with an earlier capture
  copied: number
}

type ClonedFrame =
  | { kind: 'document', document: ClonedDocument }
  | { kind: 'remote', index: number }
  | { kind: 'missing', reason: string }

// importNode into a document with no browsing context, so a copy loads nothing, runs nothing and
// upgrades no custom elements
const inertDocument = document.implementation.createHTMLDocument('')

// the shadow roots copied into each copy, which getHTML must be given
const shadowRootsOfCopy = new WeakMap<Element, ShadowRoot[]>()

// Raised when a document's last copy no longer matches the page, which a fresh copy fixes
class StaleCopy extends Error {}

// An element's place from the document: its index among its parent's element children at each
// level, and 'shadow' where it steps from a host into the host's shadow root.
type PathStep = number | 'shadow'

const pathOf = (el: Element): PathStep[] | undefined => {
  const steps: PathStep[] = []

  for (let node: Element = el; ;) {
    let index = 0

    for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      index++
    }

    steps.push(index)

    const parent = node.parentNode

    if (!parent) {
      return undefined
    }

    if (parent.nodeType === Node.DOCUMENT_NODE) {
      return steps.reverse()
    }

    if (parent.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
      const host = Reflect.get(parent, 'host')

      if (!isElement(host)) {
        return undefined
      }

      steps.push('shadow')
      node = host
    } else if (isElement(parent)) {
      node = parent
    } else {
      return undefined
    }
  }
}

// the element at `steps` in a copy, whose root `holder` holds
const resolvePath = (holder: ParentNode, steps: PathStep[]): Element | undefined => {
  let current: ParentNode = holder
  let el: Element | undefined

  for (const step of steps) {
    if (step === 'shadow') {
      const shadowRoot = el?.shadowRoot

      if (!shadowRoot) {
        return undefined
      }

      current = shadowRoot
    } else {
      el = current.children[step]

      if (!el) {
        return undefined
      }

      current = el
    }
  }

  return el
}

const shadowDepth = (steps: PathStep[]) => steps.filter((step) => step === 'shadow').length

// the elements a capture reads beyond the markup
const READ = 'input, textarea, option, style, link, canvas, iframe, frame'

// Calls `visit` with each element of `live` that `selector` matches and the element of `copy` in the
// same place, since a copy matches the page until the observer records a change
const pairMatches = (live: ParentNode, copy: ParentNode, selector: string, visit: (el: Element, copyEl: Element) => void) => {
  const liveMatches = live.querySelectorAll(selector)
  const copyMatches = copy.querySelectorAll(selector)

  if (liveMatches.length !== copyMatches.length) {
    throw new StaleCopy()
  }

  for (let i = 0; i < liveMatches.length; i++) {
    if (liveMatches[i].localName !== copyMatches[i].localName) {
      throw new StaleCopy()
    }

    visit(liveMatches[i], copyMatches[i])
  }
}

interface CloneResult {
  document: ClonedDocument
  // the cross-origin iframes the snapshot names by index, for the server's frame hops
  remoteFrames: Element[]
  // the canvases' PNG data URLs, by the `canvasEncoding` of each canvas in `document`
  encoding: Promise<string | undefined>[]
}

// Copies a document without changing it, and without visiting each of its elements: the copy is
// made with importNode, and what it doesn't keep is read from elements found by selector or by path.
// Cross-origin iframes, and every iframe when `hopFrames` is set, are left for the server, which
// copies each through the frame hop.
// A document's last copy is reused while a MutationObserver reports no change. Scroll positions are
// read from every element on a document's first capture only, then from the elements in its watch's
// `scrolled` and the highlighted subjects' ancestors.
const cloneDocument = (doc: Document, highlight: ReadonlySet<Element>, hopFrames: boolean, fresh = false): CloneResult => {
  const remoteFrames: Element[] = []
  const encoding: Promise<string | undefined>[] = []
  const subjectPath = withAncestors(highlight)

  const capture = (current: Document): ClonedDocument => {
    const watch = watchOf(current)
    let changed = watch.takeChanged()
    const firstCapture = watch.copy === undefined
    const states = new Map<Element, RemoteSnapshotElementState>()
    const frames = new Map<Element, ClonedFrame>()
    const adoptedSheets = new Map<Element | null, string[]>()
    const scrolled = new Set<Element>()

    const stateOf = (copyEl: Element) => {
      let state = states.get(copyEl)

      if (!state) {
        state = {}
        states.set(copyEl, state)
      }

      return state
    }

    // the hosts still in this document, outer ones first, so each one's copy is reached through its host's
    const hosts = Array.from(watch.hosts).flatMap((host) => {
      const shadowRoot = host.shadowRoot
      const steps = shadowRoot && host.ownerDocument === current && host.isConnected ? pathOf(host) : undefined

      if (!shadowRoot || !steps) {
        watch.hosts.delete(host)

        return []
      }

      return [{ host, shadowRoot, steps }]
    }).sort((a, b) => shadowDepth(a.steps) - shadowDepth(b.steps))

    const liveRoots: (Document | ShadowRoot)[] = [current, ...hosts.map(({ shadowRoot }) => shadowRoot)]

    liveRoots.forEach((root) => {
      root.querySelectorAll('template').forEach((template) => {
        if (isTag(template, 'template')) {
          changed = observeTemplate(watch, template) || changed
        }
      })
    })

    const reused = !fresh && !changed && watch.copy !== undefined
    let root: Element

    if (reused && watch.copy) {
      root = watch.copy
    } else {
      root = inertDocument.importNode(current.documentElement, true)
      // keeps the copy's root a child, so a path from the document leads to the same element in it
      inertDocument.createDocumentFragment().append(root)
      shadowRootsOfCopy.set(root, [])
    }

    const holder = root.parentNode ?? root
    const attached = shadowRootsOfCopy.get(root) ?? []
    const copyRoots: ParentNode[] = [holder]
    let copied = reused ? 0 : current.getElementsByTagName('*').length

    hosts.forEach(({ host, shadowRoot, steps }) => {
      const copyHost = resolvePath(holder, steps)

      if (!copyHost || copyHost.localName !== host.localName) {
        throw new StaleCopy()
      }

      let copyRoot = copyHost.shadowRoot

      if (!copyRoot) {
        if (reused) {
          throw new StaleCopy()
        }

        copyRoot = copyHost.attachShadow({ mode: 'open' })
        copyRoot.append(...Array.from(shadowRoot.childNodes, (node) => inertDocument.importNode(node, true)))
        attached.push(copyRoot)
        copied += shadowRoot.querySelectorAll('*').length
      }

      copyRoots.push(copyRoot)

      const css = adoptedCss(shadowRoot)

      if (css.length) {
        adoptedSheets.set(copyHost, css)
      }
    })

    const documentSheets = adoptedCss(current)

    if (documentSheets.length) {
      adoptedSheets.set(null, documentSheets)
    }

    liveRoots.forEach((liveRoot, i) => {
      pairMatches(liveRoot, copyRoots[i], READ, (el, copyEl) => {
        if (isTag(el, 'input')) {
          const state = stateOf(copyEl)

          // a file input's value is a placeholder path, which the runner can't set
          if (el.type === 'password') {
            // the snapshot is stored on disk, and the field shows only how many characters it holds
            state.value = '*'.repeat(el.value.length)
          } else if (el.type !== 'file') {
            state.value = el.value
          }

          state.checked = el.checked
        } else if (isTag(el, 'textarea')) {
          stateOf(copyEl).value = el.value
        } else if (isTag(el, 'option')) {
          stateOf(copyEl).selected = el.selected
        } else if (hasSheet(el)) {
          stateOf(copyEl).css = sheetText(el.sheet)
        } else if (isTag(el, 'canvas')) {
          stateOf(copyEl).canvasEncoding = encoding.push(encodeCanvas(el)) - 1
        } else if (isFrame(el)) {
          let child: Document | null = null

          try {
            child = el.contentDocument
          } catch (err) {
            // cross-origin
          }

          if (child?.documentElement && !hopFrames) {
            frames.set(copyEl, { kind: 'document', document: capture(child) })
          } else if (el.contentWindow) {
            frames.set(copyEl, { kind: 'remote', index: remoteFrames.push(el) - 1 })
          } else {
            frames.set(copyEl, { kind: 'missing', reason: 'its document is not loaded' })
          }
        }
      })
    })

    const noteScroll = (el: Element, copyEl: Element | undefined) => {
      if ((el.scrollTop || el.scrollLeft) && copyEl) {
        stateOf(copyEl).scroll = [el.scrollLeft, el.scrollTop]
        scrolled.add(el)
      }
    }

    if (firstCapture) {
      liveRoots.forEach((liveRoot, i) => pairMatches(liveRoot, copyRoots[i], '*', noteScroll))
    } else {
      new Set([...watch.scrolled, ...subjectPath]).forEach((el) => {
        if (el.ownerDocument === current && (el.scrollTop || el.scrollLeft)) {
          const steps = pathOf(el)

          noteScroll(el, steps && resolvePath(holder, steps))
        }
      })
    }

    highlight.forEach((el) => {
      const steps = el.ownerDocument === current ? pathOf(el) : undefined
      const copyEl = steps && resolvePath(holder, steps)

      if (copyEl) {
        stateOf(copyEl).highlight = true
      }
    })

    watch.copy = root
    watch.scrolled = scrolled

    const view = current.defaultView

    return {
      root,
      doctype: doctype(current),
      baseUri: current.baseURI,
      scroll: { x: view?.scrollX ?? 0, y: view?.scrollY ?? 0 },
      states,
      adoptedSheets,
      frames,
      copied,
    }
  }

  try {
    return { document: capture(doc), remoteFrames, encoding }
  } catch (err) {
    if (err instanceof StaleCopy && !fresh) {
      return cloneDocument(doc, highlight, hopFrames, true)
    }

    throw err
  }
}

// A copy's markup, which every capture sharing the copy reuses until a new element is marked in it
interface CopyMarkup {
  id: string
  html: string
}

const markups = new WeakMap<Element, CopyMarkup>()
// The page may not be a secure context, which crypto.randomUUID needs. An id only has to be unique
// among the markup one run's server holds.
const MARKUP_PREFIX = Math.random().toString(36).slice(2)
let markupCount = 0

const markupOf = (root: Element, doctypeText: string): CopyMarkup => {
  let markup = markups.get(root)

  if (markup) {
    return markup
  }

  const shadowRoots = shadowRootsOfCopy.get(root) ?? []

  stripPasswordValues(root)
  shadowRoots.forEach(stripPasswordValues)

  markup = { id: `${MARKUP_PREFIX}-${markupCount++}`, html: serializeRoot(root, doctypeText, shadowRoots) }
  markups.set(root, markup)

  return markup
}

// Each element a capture recorded something for is marked in the copy with a number, which the
// runner finds it by in its parse of the markup, wherever the parser put it.
const markerIds = new WeakMap<Element, number>()
const markerCounts = new WeakMap<Element, number>()

const markerOf = (root: Element, copyEl: Element) => {
  let id = markerIds.get(copyEl)

  if (id === undefined) {
    id = markerCounts.get(root) ?? 0
    markerCounts.set(root, id + 1)
    markerIds.set(copyEl, id)
    copyEl.setAttribute(REMOTE_SNAPSHOT_ID_ATTR, String(id))
    markups.delete(root)
  }

  return id
}

const serializeClone = (cloned: ClonedDocument): RemoteSnapshotDocument => {
  const { root } = cloned
  const elements: Record<number, RemoteSnapshotElementState> = {}
  const frames: Record<number, RemoteSnapshotFrame> = {}
  const adoptedSheets: RemoteSnapshotDocument['adoptedSheets'] = []

  cloned.states.forEach((state, copyEl) => {
    elements[markerOf(root, copyEl)] = state
  })

  cloned.adoptedSheets.forEach((css, host) => {
    adoptedSheets.push({ host: host ? markerOf(root, host) : -1, css })
  })

  cloned.frames.forEach((frame, copyEl) => {
    frames[markerOf(root, copyEl)] = frame.kind === 'document' ? { kind: 'document', document: serializeClone(frame.document) } : frame
  })

  // after marking, which changes the markup
  const { id, html } = markupOf(root, cloned.doctype)

  return { html, baseUri: cloned.baseUri, scroll: cloned.scroll, keys: [], elements, adoptedSheets, frames, markup: id }
}

const countCopied = (cloned: ClonedDocument): number => {
  let count = cloned.copied

  cloned.frames.forEach((frame) => {
    if (frame.kind === 'document') {
      count += countCopied(frame.document)
    }
  })

  return count
}

interface KeptCapture {
  remoteFrames: Element[]
  encoding: Promise<string | undefined>[]
  // until serialized
  cloned?: ClonedDocument
  copied: number
  serialized?: RemoteSnapshotDocument
}

// The server hops into a capture's cross-origin iframes by index, and serializes it and collects its
// canvases after the test has moved on, while later captures in this frame may run
const KEPT_CAPTURES = 8
// Copies not yet serialized hold their elements in the page's memory. Past this many, the oldest are
// serialized at once, which the command waits for.
const MAX_UNSERIALIZED_ELEMENTS = 200_000
const CAPTURES_GLOBAL = '__cypressSnapshotCaptures'
const installed = Reflect.get(window, CAPTURES_GLOBAL)
// shared by the snapshot-only script and the agent, which installs beside it in the same world and
// then answers the calls for captures the snapshot-only script took
const captures: Map<string, KeptCapture> = installed instanceof Map ? installed : new Map()

Reflect.set(window, CAPTURES_GLOBAL, captures)

const serializeKept = (kept: KeptCapture) => {
  if (kept.cloned) {
    kept.serialized = serializeClone(kept.cloned)
    kept.cloned = undefined
    kept.copied = 0
  }

  return kept.serialized
}

const keepWithinBudget = (adding: number) => {
  let unserialized = adding

  captures.forEach((kept) => {
    unserialized += kept.copied
  })

  for (const kept of captures.values()) {
    if (unserialized <= MAX_UNSERIALIZED_ELEMENTS) {
      break
    }

    unserialized -= kept.copied
    serializeKept(kept)
  }
}

// A subject in an iframe is marked in that frame's agent, which only the capture of that frame
// sees, so a snapshot with a `mark` captures every iframe through its own hop.
export const captureForServer = (capture: string, highlight: ReadonlySet<Element> = new Set(), mark?: string) => {
  const { document: cloned, remoteFrames, encoding } = cloneDocument(document, highlight, mark !== undefined)
  const copied = countCopied(cloned)

  keepWithinBudget(copied)
  captures.set(capture, { remoteFrames, encoding, cloned, copied })
  Array.from(captures.keys()).slice(0, -KEPT_CAPTURES).forEach((key) => captures.delete(key))

  return { remoteFrames: remoteFrames.length }
}

const IDLE_WAIT_MS = 1000

// so serializing waits for a gap between the commands' own calls into the page
const idle = () => {
  return new Promise<void>((resolve) => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => resolve(), { timeout: IDLE_WAIT_MS })
    } else {
      setTimeout(resolve, 0)
    }
  })
}

// leaves out the markup the server already holds
const withoutKnownMarkup = (doc: RemoteSnapshotDocument, known: ReadonlySet<string>): RemoteSnapshotDocument => {
  const frames: Record<number, RemoteSnapshotFrame> = {}

  Object.entries(doc.frames).forEach(([position, frame]) => {
    frames[Number(position)] = frame.kind === 'document' ? { kind: 'document', document: withoutKnownMarkup(frame.document, known) } : frame
  })

  return doc.markup && known.has(doc.markup) ? { ...doc, html: '', keys: [], frames } : { ...doc, frames }
}

// the capture's document as the runner restores it, once the page is idle
export const serializeCapture = async (capture: string, known: string[] = []): Promise<RemoteSnapshotDocument> => {
  await idle()

  const kept = captures.get(capture)
  const serialized = kept && serializeKept(kept)

  if (!serialized) {
    throw new Error('The page dropped the snapshot before it was read.')
  }

  // the server reads each capture once
  kept.serialized = undefined

  return withoutKnownMarkup(serialized, new Set(known))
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
