import { REMOTE_FIELD_SET_EVENT, REMOTE_SHADOW_ATTACHED_EVENT } from '@packages/types/src/injection'
import type { RemoteSnapshotChange, RemoteSnapshotDocument, RemoteSnapshotElementState, RemoteSnapshotFrame, RemoteSnapshotPath } from '@packages/types'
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

const isTemplate = (root: ParentNode): root is HTMLTemplateElement => {
  return root.nodeType === Node.ELEMENT_NODE && Reflect.get(root, 'localName') === 'template' && Reflect.get(root, 'namespaceURI') === 'http://www.w3.org/1999/xhtml'
}

// a <template>'s children are in its content, which querySelectorAll on the element doesn't reach
const searchedIn = (root: ParentNode): ParentNode => (isTemplate(root) ? root.content : root)

const hasPasswordValue = (root: ParentNode): boolean => {
  const searched = searchedIn(root)

  return Array.from(searched.querySelectorAll('input[value]')).some(isPassword) ||
    Array.from(searched.querySelectorAll('template')).some((template) => isTag(template, 'template') && hasPasswordValue(template.content))
}

// A password's `value` attribute, which a framework such as React keeps in step with what was typed,
// is removed from the copy, a <template>'s content included
const stripPasswordValues = (target: ParentNode) => {
  const root = searchedIn(target)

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
  // what changed since the markup the page last sent whole, while its snapshots send changes
  delta?: DeltaState
  // set once the page's markup doesn't parse back to the same page, after which its snapshots copy it
  copyOnly?: boolean
  // whether a snapshot has read every element's scroll position yet
  scrollsRead?: boolean
}

interface DeltaState {
  id: string
  html: string
  // the elements and shadow roots whose children changed, and the elements whose attributes did
  children: Set<Element | ShadowRoot>
  attributes: Set<Element>
  // nodes added to or removed from each parent's child list; a parent whose added nodes were all
  // removed again, as a library's feature check does, has the children its markup has
  childLists: Map<Element | ShadowRoot, { added: Set<Node>, removedFromMarkup: boolean }>
  // the form fields whose state may differ from their markup
  fields: Set<Element>
}

const isElement = (target: unknown): target is Element => typeof target === 'object' && target !== null && Reflect.get(target, 'nodeType') === Node.ELEMENT_NODE

const OBSERVED = { subtree: true, childList: true, attributes: true, characterData: true }

// by string tag, since a same-origin iframe's shadow roots belong to its realm
const isShadowRoot = (node: Node): node is ShadowRoot => Object.prototype.toString.call(node) === '[object ShadowRoot]'

const isDocumentOrShadowRoot = (node: Node): node is Document | ShadowRoot => node.nodeType === Node.DOCUMENT_NODE || isShadowRoot(node)

// the node whose children a mutation record changed, as the markup holds it; a template's content
// is compared by each capture instead
const changedParent = (node: Node | null): Element | ShadowRoot | 'document' | undefined => {
  if (!node) {
    return undefined
  }

  if (node.nodeType === Node.DOCUMENT_NODE) {
    return 'document'
  }

  return isElement(node) || isShadowRoot(node) ? node : undefined
}

// The fields whose state a change to `el` can change: checking a radio unchecks the others in its
// group, and selecting an option deselects the others
const fieldsTouchedBy = (el: Element): Element[] => {
  if (isTag(el, 'form')) {
    return Array.from(el.querySelectorAll('input, textarea, option'))
  }

  if (isTag(el, 'select')) {
    return Array.from(el.querySelectorAll('option'))
  }

  if (isTag(el, 'option')) {
    const select = el.closest('select')

    return select ? Array.from(select.querySelectorAll('option')) : [el]
  }

  if (isTag(el, 'input') && el.type === 'radio' && el.name) {
    const root = el.getRootNode()
    const group = isDocumentOrShadowRoot(root) ? root.querySelectorAll('input') : []

    return Array.from(group).filter((input) => input.type === 'radio' && input.name === el.name)
  }

  return isTag(el, 'input') || isTag(el, 'textarea') ? [el] : []
}

const noteChildList = (delta: DeltaState, parent: Element | ShadowRoot, record: MutationRecord) => {
  let change = delta.childLists.get(parent)

  if (!change) {
    change = { added: new Set(), removedFromMarkup: false }
    delta.childLists.set(parent, change)
  }

  for (const node of record.removedNodes) {
    if (!change.added.delete(node)) {
      change.removedFromMarkup = true
    }
  }

  record.addedNodes.forEach((node) => change.added.add(node))
}

const childrenChanged = (delta: DeltaState): Set<Element | ShadowRoot> => {
  const changed = new Set(delta.children)

  delta.childLists.forEach(({ added, removedFromMarkup }, parent) => {
    if (removedFromMarkup || added.size) {
      changed.add(parent)
    }
  })

  return changed
}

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

        // the markup's parse has no shadow root to change, so the host is sent again with its parent
        const parent = watch.delta && changedParent(el.parentNode)

        if (parent && parent !== 'document') {
          watch.delta?.children.add(parent)
        }
      }
    })
  }

  const note = (records: MutationRecord[]) => {
    records.forEach((record) => {
      changed = true

      if (record.type === 'childList') {
        generations.set(record.target, (generations.get(record.target) ?? 0) + 1)
      }

      // document.open() removes every listener on the document and its window along with its children
      if (record.type === 'childList' && record.target === doc) {
        listen()
      }

      if (watch.delta) {
        if (record.type === 'attributes' && isElement(record.target)) {
          watch.delta.attributes.add(record.target)
        } else {
          const parent = changedParent(record.type === 'characterData' ? record.target.parentNode : record.target)

          if (parent === 'document') {
            watch.delta = undefined
          } else if (parent && record.type === 'childList') {
            noteChildList(watch.delta, parent, record)
          } else if (parent) {
            watch.delta.children.add(parent)
          }
        }
      }

      record.addedNodes.forEach((node) => {
        if (isElement(node)) {
          findHosts(node)
        }
      })
    })
  }

  const observer = new MutationObserver(note)

  const noteScroll = (event: Event) => {
    const [target] = event.composedPath()

    if (isElement(target)) {
      watch.scrolled.add(target)
    }
  }

  const noteField = (event: Event) => {
    const [target] = event.composedPath()

    if (watch.delta && isElement(target)) {
      fieldsTouchedBy(target).forEach((field) => watch.delta?.fields.add(field))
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

  const listen = () => {
    doc.addEventListener('scroll', noteScroll, { capture: true, passive: true })
    doc.defaultView?.addEventListener(REMOTE_SHADOW_ATTACHED_EVENT, noteShadowRoot, { capture: true })
    doc.defaultView?.addEventListener(AGENT_SCROLLED_EVENT, noteScroll, { capture: true, passive: true })

    for (const type of ['input', 'change', 'reset', REMOTE_FIELD_SET_EVENT]) {
      doc.defaultView?.addEventListener(type, noteField, { capture: true, passive: true })
    }
  }

  watch.observe(doc)
  listen()

  if (doc.documentElement) {
    findHosts(doc.documentElement)
  }

  return watch
}

const watches = new WeakMap<Document, DocumentWatch>()
const AGENT_SCROLLED_EVENT = '__cypressAgentScrolled'

const watchOf = (doc: Document) => {
  let watch = watches.get(doc)

  if (!watch) {
    watch = watchDocument(doc)
    watches.set(doc, watch)
  }

  return watch
}

// for a scroll the agent makes, since the next snapshot can come before its `scroll` event. An event,
// so a parent frame's agent that captures this document in its own world sees it too.
const noteScrolledHere = (el: Element) => {
  watchOf(el.ownerDocument)
  el.dispatchEvent(new CustomEvent(AGENT_SCROLLED_EVENT, { bubbles: true, composed: true }))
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

// how many times each node's children have changed, which an element's cached index is good for
const generations = new WeakMap<Node, number>()
const indexes = new WeakMap<Element, { parent: ParentNode, generation: number, index: number }>()

// An element's index among its parent's element children. A capture takes the page's mutation
// records first, so a parent whose children changed has a new generation, unless they changed while
// it was out of the page, where the observer doesn't reach.
const indexOf = (el: Element) => {
  const parent = el.parentNode
  const generation = parent ? generations.get(parent) ?? 0 : 0
  const cached = indexes.get(el)

  if (cached && cached.parent === parent && cached.generation === generation && parent.children[cached.index] === el) {
    return cached.index
  }

  let index = 0

  for (let sibling = el.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
    index++
  }

  if (parent) {
    indexes.set(el, { parent, generation, index })
  }

  return index
}

// from the document, or from `from` when given
const pathOf = (el: Element, from?: Node): PathStep[] | undefined => {
  const steps: PathStep[] = []

  for (let node: Element = el; ;) {
    steps.push(indexOf(node))

    const parent = node.parentNode

    if (!parent) {
      return undefined
    }

    if (parent === from || (!from && parent.nodeType === Node.DOCUMENT_NODE)) {
      return steps.reverse()
    }

    if (parent.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
      if (!isShadowRoot(parent)) {
        return undefined
      }

      steps.push('shadow')
      node = parent.host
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

interface LiveHost {
  host: Element
  shadowRoot: ShadowRoot
  steps: PathStep[]
}

// the hosts still in `current`, outer ones first, so each one is reached through its host's
const liveHosts = (watch: DocumentWatch, current: Document): LiveHost[] => {
  return Array.from(watch.hosts).flatMap((host) => {
    const shadowRoot = host.shadowRoot
    const steps = shadowRoot && host.ownerDocument === current && host.isConnected ? pathOf(host) : undefined

    if (!shadowRoot || !steps) {
      watch.hosts.delete(host)

      return []
    }

    return [{ host, shadowRoot, steps }]
  }).sort((a, b) => shadowDepth(a.steps) - shadowDepth(b.steps))
}

// what a capture collects across its documents
interface CaptureContext {
  highlight: ReadonlySet<Element>
  subjectPath: ReadonlySet<Element>
  hopFrames: boolean
  // the cross-origin iframes the snapshot names by index, for the server's frame hops
  remoteFrames: Element[]
  // the canvases' PNG data URLs, by each canvas's `canvasEncoding`
  encoding: Promise<string | undefined>[]
}

// Copies a document without changing it, and without visiting each of its elements: the copy is
// made with importNode, and what it doesn't keep is read from elements found by selector or by path.
// Cross-origin iframes, and every iframe when `hopFrames` is set, are left for the server, which
// copies each through the frame hop.
// A document's last copy is reused while a MutationObserver reports no change. Scroll positions are
// read from every element on a document's first capture only, then from the elements in its watch's
// `scrolled` and the highlighted subjects' ancestors.
const cloneDocument = (doc: Document, context: CaptureContext, fresh = false): ClonedDocument => {
  const { highlight, subjectPath, hopFrames, remoteFrames, encoding } = context
  const framesBefore = remoteFrames.length
  const encodingBefore = encoding.length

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

    const hosts = liveHosts(watch, current)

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
    return capture(doc)
  } catch (err) {
    if (err instanceof StaleCopy && !fresh) {
      remoteFrames.length = framesBefore
      encoding.length = encodingBefore

      return cloneDocument(doc, context, true)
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

const nextMarkupId = () => `${MARKUP_PREFIX}-${markupCount++}`

const markupOf = (root: Element, doctypeText: string): CopyMarkup => {
  let markup = markups.get(root)

  if (markup) {
    return markup
  }

  const shadowRoots = shadowRootsOfCopy.get(root) ?? []

  stripPasswordValues(root)
  shadowRoots.forEach(stripPasswordValues)

  markup = { id: nextMarkupId(), html: serializeRoot(root, doctypeText, shadowRoots) }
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

  return { html, baseUri: cloned.baseUri, scroll: cloned.scroll, elements, adoptedSheets, frames, markup: id }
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

interface ParseHTMLUnsafe {
  parseHTMLUnsafe: (html: string) => Document
}

// Document.parseHTMLUnsafe and setHTMLUnsafe are newer than this TypeScript's DOM types
const hasParseHTMLUnsafe = (ctor: unknown): ctor is ParseHTMLUnsafe => typeof Reflect.get(Object(ctor), 'parseHTMLUnsafe') === 'function'

interface SetHTMLUnsafe {
  setHTMLUnsafe: (html: string) => void
}

const hasSetHTMLUnsafe = (node: object): node is SetHTMLUnsafe => typeof Reflect.get(node, 'setHTMLUnsafe') === 'function'

const htmlOf = (node: Element | ShadowRoot, shadowRoots: ShadowRoot[]): string => {
  const getHTML = Reflect.get(node, 'getHTML')

  if (typeof getHTML !== 'function') {
    throw new Error('This browser can\'t serialize a document with its shadow roots.')
  }

  return String(getHTML.call(node, { serializableShadowRoots: false, shadowRoots }))
}

// whether `node` is in `container`'s children, at any depth, shadow roots included; an element's
// own shadow root isn't among its children
const isWithin = (node: Node, container: Node) => {
  for (let current: Node | null = node; current; current = isShadowRoot(current) ? current.host : current.parentNode) {
    if (current === container) {
      return true
    }

    if (isShadowRoot(current) && current.host === container) {
      return false
    }
  }

  return false
}

// whether a change to an ancestor's children already holds `node`
const isCoveredBy = (node: Element | ShadowRoot, children: ReadonlySet<Node>) => {
  for (let current = isShadowRoot(node) ? node.host : node; ;) {
    const parent = current.parentNode

    if (!parent) {
      return false
    }

    if (children.has(parent)) {
      return true
    }

    if (isShadowRoot(parent)) {
      current = parent.host
    } else if (isElement(parent)) {
      current = parent
    } else {
      return false
    }
  }
}

// a password's `value` attribute taken out of a parse, which a framework such as React keeps in step
// with what was typed
const withoutPasswordValues = (roots: readonly ParentNode[], serialize: () => string): string | undefined => {
  if (!roots.some(hasPasswordValue)) {
    return undefined
  }

  roots.forEach(stripPasswordValues)

  return serialize()
}

// `node`'s children as the runner is sent them, if its parse of `html` is the page's: the parser moves
// or adds elements in markup a script built, such as a <tr> straight in a <table>, which a path then misses
const sendableHtml = (node: Element | ShadowRoot, html: string, inner: readonly LiveHost[]): string | undefined => {
  try {
    const like = isShadowRoot(node) ? node.host : node
    const context = inertDocument.createElementNS(like.namespaceURI, like.localName)
    const target: Element | ShadowRoot = isShadowRoot(node) ? context.attachShadow({ mode: 'open' }) : context

    if (!hasSetHTMLUnsafe(target)) {
      return undefined
    }

    target.setHTMLUnsafe(html)

    const parsedRoots: ShadowRoot[] = []

    for (const { host } of inner) {
      const steps = pathOf(host, node)
      const shadowRoot = steps && resolvePath(target, steps)?.shadowRoot

      if (!shadowRoot) {
        return undefined
      }

      parsedRoots.push(shadowRoot)
    }

    if (htmlOf(target, parsedRoots) !== html) {
      return undefined
    }

    return withoutPasswordValues([target, ...parsedRoots], () => htmlOf(target, parsedRoots)) ?? html
  } catch (err) {
    return undefined
  }
}

const fieldState = (el: Element): RemoteSnapshotElementState | undefined => {
  if (isTag(el, 'input')) {
    // the markup leaves out a password's `value` attribute, so any value differs from it
    if (el.type === 'password') {
      return el.value ? { value: '*'.repeat(el.value.length), checked: el.checked } : undefined
    }

    if (el.value === el.defaultValue && el.checked === el.defaultChecked) {
      return undefined
    }

    // a file input's value is a placeholder path, which the runner can't set
    return el.type === 'file' ? { checked: el.checked } : { value: el.value, checked: el.checked }
  }

  if (isTag(el, 'textarea')) {
    return el.value === el.defaultValue ? undefined : { value: el.value }
  }

  if (isTag(el, 'option')) {
    return el.selected === el.defaultSelected ? undefined : { selected: el.selected }
  }

  return undefined
}

// the fields under `root` whose state differs from their markup
const changedFields = (root: ParentNode) => Array.from(root.querySelectorAll('input, textarea, option')).filter((el) => fieldState(el) !== undefined)

// the page's markup, if the runner's parse of it is the page
const fullMarkup = (current: Document, hosts: readonly LiveHost[]): DeltaState | undefined => {
  const root = current.documentElement
  const shadowRoots = hosts.map(({ shadowRoot }) => shadowRoot)

  if (!root || !hasParseHTMLUnsafe(Document)) {
    return undefined
  }

  const page = serializeRoot(root, doctype(current), shadowRoots)
  const parsed = Document.parseHTMLUnsafe(page)
  const parsedRoots: ShadowRoot[] = []

  for (const { steps } of hosts) {
    const shadowRoot = resolvePath(parsed, steps)?.shadowRoot

    if (!shadowRoot) {
      return undefined
    }

    parsedRoots.push(shadowRoot)
  }

  const parsedRoot = parsed.documentElement

  if (!parsedRoot || serializeRoot(parsedRoot, doctype(parsed), parsedRoots) !== page) {
    return undefined
  }

  const html = withoutPasswordValues([parsed, ...parsedRoots], () => serializeRoot(parsedRoot, doctype(parsed), parsedRoots)) ?? page

  return { id: nextMarkupId(), html, children: new Set(), attributes: new Set(), childLists: new Map(), fields: new Set([current, ...shadowRoots].flatMap(changedFields)) }
}

// past this share of the markup's size, a snapshot sends the markup again instead of what changed
const MAX_CHANGED_SHARE = 0.1

// Each element or shadow root whose attributes or children changed since the markup, as they are
// now, leaving out what a changed ancestor's children hold. Nothing outside these changed, so each
// one's path in the page leads to it in the markup's parse too. Undefined when the markup should be
// sent again.
const changesSince = (current: Document, delta: DeltaState, hosts: readonly LiveHost[]): RemoteSnapshotChange[] | undefined => {
  const changes: RemoteSnapshotChange[] = []
  let size = 0

  const children = childrenChanged(delta)

  for (const node of new Set<Element | ShadowRoot>([...children, ...delta.attributes])) {
    const el = isShadowRoot(node) ? node.host : node

    // a node out of the page is sent again by the change that puts it back
    if (!el.isConnected || el.ownerDocument !== current) {
      delta.attributes.delete(el)
      delta.children.delete(node)
      delta.childLists.delete(node)
      continue
    }

    if (isCoveredBy(node, children)) {
      continue
    }

    const steps = pathOf(el)

    if (!steps) {
      return undefined
    }

    const change: RemoteSnapshotChange = { path: isShadowRoot(node) ? [...steps, 'shadow'] : steps }

    if (isElement(node) && delta.attributes.has(node)) {
      const password = isPassword(node)

      // a password's `value` attribute is left out, so its value is read instead
      if (password) {
        delta.fields.add(node)
      }

      change.attributes = Array.from(node.attributes, ({ name, value }): [string, string] => [name, value]).filter(([name]) => !password || name !== 'value')
      size += change.attributes.reduce((total, [name, value]) => total + name.length + value.length, 0)
    }

    if (children.has(node)) {
      const inner = hosts.filter(({ host }) => host !== node && isWithin(host, node))
      const innerRoots = inner.map(({ shadowRoot }) => shadowRoot)
      const html = sendableHtml(node, htmlOf(node, innerRoots), inner)

      if (html === undefined) {
        return undefined
      }

      ;[node, ...innerRoots].flatMap(changedFields).forEach((field) => delta.fields.add(field))
      change.html = html
      size += html.length
    }

    changes.push(change)
  }

  return size > delta.html.length * MAX_CHANGED_SHARE ? undefined : changes
}

type CapturedFrame =
  | { kind: 'document', document: CapturedDocument }
  | Exclude<RemoteSnapshotFrame, { kind: 'document' }>

type DeltaDocument = Omit<RemoteSnapshotDocument, 'frames'> & { frames: Record<number, CapturedFrame> }

// A document as one capture saw it: what changed since its markup, which is ready to send, or a copy
// to serialize after the command
type CapturedDocument = { kind: 'delta', document: DeltaDocument } | { kind: 'copy', cloned: ClonedDocument }

const capturedFrame = (el: HTMLIFrameElement | HTMLFrameElement, context: CaptureContext): CapturedFrame => {
  let child: Document | null = null

  try {
    child = el.contentDocument
  } catch (err) {
    // cross-origin
  }

  if (child?.documentElement && !context.hopFrames) {
    return { kind: 'document', document: captureDocument(child, context) }
  }

  if (el.contentWindow) {
    return { kind: 'remote', index: context.remoteFrames.push(el) - 1 }
  }

  return { kind: 'missing', reason: 'its document is not loaded' }
}

// each template's content as the last capture saw it
const sentTemplates = new WeakMap<Element, string>()

// A template's content is a fragment apart from the page, which this path doesn't observe, so each
// capture compares it with the last capture's
const changedTemplates = (roots: readonly (Document | ShadowRoot)[]) => {
  const changed: Element[] = []

  roots.forEach((root) => {
    root.querySelectorAll('template').forEach((template) => {
      const html = template.innerHTML
      const sent = sentTemplates.get(template)

      if (sent !== undefined && sent !== html) {
        changed.push(template)
      }

      sentTemplates.set(template, html)
    })
  })

  return changed
}

// Reads a document without changing it. The markup is sent once and then what changed since, so a
// snapshot reads only what its watch saw change, and the elements it records state for.
const captureDelta = (current: Document, watch: DocumentWatch, context: CaptureContext): DeltaDocument | undefined => {
  watch.takeChanged()

  const hosts = liveHosts(watch, current)
  const liveRoots: (Document | ShadowRoot)[] = [current, ...hosts.map(({ shadowRoot }) => shadowRoot)]

  changedTemplates(liveRoots).forEach((template) => watch.delta?.children.add(template))

  let delta = watch.delta
  let changes = delta && changesSince(current, delta, hosts)

  if (!delta || !changes) {
    delta = watch.delta = fullMarkup(current, hosts)
    changes = []

    if (!delta) {
      return undefined
    }
  }

  const fields = delta.fields
  const states = new Map<Element, RemoteSnapshotElementState>()
  const frames = new Map<Element, CapturedFrame>()
  const scrolled = new Set<Element>()

  const stateOf = (el: Element) => {
    let state = states.get(el)

    if (!state) {
      state = {}
      states.set(el, state)
    }

    return state
  }

  fields.forEach((field) => {
    if (!field.isConnected || field.ownerDocument !== current) {
      // one added back is found in what changed
      fields.delete(field)

      return
    }

    const state = fieldState(field)

    if (state) {
      Object.assign(stateOf(field), state)
    }
  })

  liveRoots.forEach((root) => {
    root.querySelectorAll('style, link, canvas, iframe, frame').forEach((el) => {
      if (hasSheet(el)) {
        stateOf(el).css = sheetText(el.sheet)
      } else if (isTag(el, 'canvas')) {
        stateOf(el).canvasEncoding = context.encoding.push(encodeCanvas(el)) - 1
      } else if (isFrame(el)) {
        frames.set(el, capturedFrame(el, context))
      }
    })
  })

  const noteScroll = (el: Element) => {
    if (el.scrollTop || el.scrollLeft) {
      stateOf(el).scroll = [el.scrollLeft, el.scrollTop]
      scrolled.add(el)
    }
  }

  if (watch.scrollsRead) {
    new Set([...watch.scrolled, ...context.subjectPath]).forEach((el) => {
      if (el.ownerDocument === current && el.isConnected) {
        noteScroll(el)
      }
    })
  } else {
    liveRoots.forEach((root) => root.querySelectorAll('*').forEach(noteScroll))
    watch.scrollsRead = true
  }

  watch.scrolled = scrolled

  context.highlight.forEach((el) => {
    if (el.ownerDocument === current && el.isConnected) {
      stateOf(el).highlight = true
    }
  })

  const locate: RemoteSnapshotPath[] = []
  const numbers = new Map<Element, number>()

  const numberOf = (el: Element) => {
    let number = numbers.get(el)

    if (number === undefined) {
      const steps = pathOf(el)

      if (!steps) {
        return undefined
      }

      number = locate.push(steps) - 1
      numbers.set(el, number)
    }

    return number
  }

  const elements: Record<number, RemoteSnapshotElementState> = {}

  states.forEach((state, el) => {
    const number = numberOf(el)

    if (number !== undefined) {
      elements[number] = state
    }
  })

  const adoptedSheets: RemoteSnapshotDocument['adoptedSheets'] = []
  const documentSheets = adoptedCss(current)

  if (documentSheets.length) {
    adoptedSheets.push({ host: -1, css: documentSheets })
  }

  hosts.forEach(({ host, shadowRoot }) => {
    const css = adoptedCss(shadowRoot)
    const number = css.length ? numberOf(host) : undefined

    if (number !== undefined) {
      adoptedSheets.push({ host: number, css })
    }
  })

  const capturedFrames: Record<number, CapturedFrame> = {}

  frames.forEach((frame, el) => {
    const number = numberOf(el)

    if (number !== undefined) {
      capturedFrames[number] = frame
    }
  })

  const view = current.defaultView

  return {
    html: delta.html,
    markup: delta.id,
    baseUri: current.baseURI,
    scroll: { x: view?.scrollX ?? 0, y: view?.scrollY ?? 0 },
    elements,
    adoptedSheets,
    frames: capturedFrames,
    changes,
    locate,
  }
}

const captureDocument = (current: Document, context: CaptureContext): CapturedDocument => {
  const watch = watchOf(current)

  if (!watch.copyOnly) {
    const delta = captureDelta(current, watch, context)

    if (delta) {
      return { kind: 'delta', document: delta }
    }

    watch.copyOnly = true
    watch.delta = undefined
  }

  return { kind: 'copy', cloned: cloneDocument(current, context) }
}

const serializeCaptured = (captured: CapturedDocument): RemoteSnapshotDocument => {
  if (captured.kind === 'copy') {
    return serializeClone(captured.cloned)
  }

  const frames: Record<number, RemoteSnapshotFrame> = {}

  Object.entries(captured.document.frames).forEach(([number, frame]) => {
    frames[Number(number)] = frame.kind === 'document' ? { kind: 'document', document: serializeCaptured(frame.document) } : frame
  })

  return { ...captured.document, frames }
}

const copiedIn = (captured: CapturedDocument): number => {
  if (captured.kind === 'copy') {
    return countCopied(captured.cloned)
  }

  return Object.values(captured.document.frames).reduce((count, frame) => count + (frame.kind === 'document' ? copiedIn(frame.document) : 0), 0)
}

interface KeptCapture {
  read?: boolean
  remoteFrames: Element[]
  encoding: Promise<string | undefined>[]
  // until serialized
  captured?: CapturedDocument
  copied: number
  serialized?: RemoteSnapshotDocument
}

// The server hops into a capture's cross-origin iframes by index, and serializes it and collects its
// canvases after the test has moved on, while later captures in this frame may run
const KEPT_CAPTURES = 8
// captures the server hasn't read yet are kept past KEPT_CAPTURES, up to this many, since one whose
// frame's hop failed is never read
const MAX_UNREAD_CAPTURES = 64
// Copies not yet serialized hold their elements in the page's memory. Past this many, the oldest are
// serialized at once, which the command waits for.
const MAX_UNSERIALIZED_ELEMENTS = 200_000
const captures = new Map<string, KeptCapture>()

const serializeKept = (kept: KeptCapture) => {
  if (kept.captured) {
    kept.serialized = serializeCaptured(kept.captured)
    kept.captured = undefined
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
const captureForServerHere = (capture: string, highlight: ReadonlySet<Element> = new Set(), mark?: string) => {
  const context: CaptureContext = { highlight, subjectPath: withAncestors(highlight), hopFrames: mark !== undefined, remoteFrames: [], encoding: [] }
  const captured = captureDocument(document, context)
  const copied = copiedIn(captured)
  const { remoteFrames, encoding } = context

  keepWithinBudget(copied)
  captures.set(capture, { remoteFrames, encoding, captured, copied })

  const keys = Array.from(captures.keys())

  keys.filter((key) => captures.get(key)?.read).slice(0, -KEPT_CAPTURES).forEach((key) => captures.delete(key))
  keys.filter((key) => !captures.get(key)?.read).slice(0, -MAX_UNREAD_CAPTURES).forEach((key) => captures.delete(key))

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

  return doc.markup && known.has(doc.markup) ? { ...doc, html: '', frames } : { ...doc, frames }
}

// the capture's document as the runner restores it, once the page is idle when it holds a copy
const serializeCaptureHere = async (capture: string, known: string[] = []): Promise<RemoteSnapshotDocument> => {
  if (captures.get(capture)?.copied) {
    await idle()
  }

  const kept = captures.get(capture)
  const serialized = kept && serializeKept(kept)

  if (!serialized) {
    throw new Error('The page dropped the snapshot before it was read.')
  }

  // the server reads each capture once
  kept.serialized = undefined
  kept.read = true

  return withoutKnownMarkup(serialized, new Set(known))
}

// each canvas's PNG data URL by its `canvasEncoding`, or undefined when it can't be read
const captureCanvasesHere = async (capture: string) => {
  const kept = captures.get(capture)

  if (!kept) {
    return []
  }

  const { encoding } = kept

  kept.encoding = []

  return Promise.all(encoding)
}

const snapshotFrameOwnerHere = ([{ capture, index }]: [SnapshotFrameStep]): Element | string => {
  const el = captures.get(capture)?.remoteFrames[index]

  if (!el) {
    return 'found no element'
  }

  return el.isConnected ? el : 'it was removed from the page after the snapshot'
}

const here = {
  noteScrolled: noteScrolledHere,
  captureForServer: captureForServerHere,
  serializeCapture: serializeCaptureHere,
  captureCanvases: captureCanvasesHere,
  snapshotFrameOwner: snapshotFrameOwnerHere,
}

type SnapshotModule = typeof here

const isSnapshotModule = (value: unknown): value is SnapshotModule => {
  return typeof value === 'object' && value !== null && Object.keys(here).every((name) => typeof Reflect.get(value, name) === 'function')
}

// The snapshot-only script and the agent both bundle this module and can run in the same world. The
// first to load keeps the watches and captures, so each sees the other's captures and page state.
const MODULE_GLOBAL = '__cypressSnapshotModule'
const installedModule: unknown = Reflect.get(window, MODULE_GLOBAL)
const snapshotModule = isSnapshotModule(installedModule) ? installedModule : here

Reflect.set(window, MODULE_GLOBAL, snapshotModule)

export const noteScrolled: SnapshotModule['noteScrolled'] = (el) => snapshotModule.noteScrolled(el)

export const captureForServer: SnapshotModule['captureForServer'] = (...args) => snapshotModule.captureForServer(...args)

export const serializeCapture: SnapshotModule['serializeCapture'] = (...args) => snapshotModule.serializeCapture(...args)

export const captureCanvases: SnapshotModule['captureCanvases'] = (capture) => snapshotModule.captureCanvases(capture)

export const snapshotFrameOwner: SnapshotModule['snapshotFrameOwner'] = (steps) => snapshotModule.snapshotFrameOwner(steps)
