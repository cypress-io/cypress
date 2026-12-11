import type { RemoteSnapshotChange, RemoteSnapshotPath } from './server'

// Marks the elements of a snapshot's markup that its `elements`, `frames` and `adoptedSheets` name, by
// their number, when it has no `keys`. The runner removes it once it has found them.
export const REMOTE_SNAPSHOT_ID_ATTR = 'data-cypress-snapshot-id'

interface KeyedElement {
  localName: string
  attributes: ArrayLike<{ name: string, value: string }>
}

// An element's tag and a hash of its attributes, such as `input:1n8x0qd`. The runner matches its parse
// of a snapshot's markup against these, so an element the parser dropped, such as a <form> inside
// another, matches nothing instead of the next element with its tag.
export const remoteSnapshotElementKey = (el: KeyedElement) => {
  // FNV-1a
  let hash = 0x811c9dc5

  const mix = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193)
    }
  }

  Array.from(el.attributes, ({ name, value }) => mix(`${name}\u0000${value}\u0000`))

  return `${el.localName}:${(hash >>> 0).toString(36)}`
}

// the element or shadow root at `path` in `doc`
export const resolveRemoteSnapshotPath = (doc: Document, path: RemoteSnapshotPath): Element | ShadowRoot | undefined => {
  let parent: Document | Element | ShadowRoot = doc
  let found: Element | ShadowRoot | undefined

  for (const step of path) {
    const next: Element | ShadowRoot | null | undefined = step === 'shadow' ? Reflect.get(parent, 'shadowRoot') : parent.children[step]

    if (!next) {
      return undefined
    }

    parent = found = next
  }

  return found
}

interface SetHTMLUnsafe {
  setHTMLUnsafe: (html: string) => void
}

const hasSetHTMLUnsafe = (node: object): node is SetHTMLUnsafe => typeof Reflect.get(node, 'setHTMLUnsafe') === 'function'

// Applies a snapshot's `changes` to its parse; false when one doesn't fit the parse
export const applyRemoteSnapshotChanges = (doc: Document, changes: readonly RemoteSnapshotChange[]) => {
  return changes.every(({ path, attributes, html }) => {
    const target = resolveRemoteSnapshotPath(doc, path)

    if (!target) {
      return false
    }

    if (attributes && 'removeAttribute' in target) {
      Array.from(target.attributes, ({ name }) => name).forEach((name) => target.removeAttribute(name))
      attributes.forEach(([name, value]) => target.setAttribute(name, value))
    }

    if (html !== undefined) {
      // WebKit's setHTMLUnsafe on a template doesn't reach its content
      if ('localName' in target && target.localName === 'template') {
        target.innerHTML = html
      } else if (hasSetHTMLUnsafe(target)) {
        target.setHTMLUnsafe(html)
      } else {
        return false
      }
    }

    return true
  })
}
