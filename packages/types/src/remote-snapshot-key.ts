import type { RemoteSnapshotChange, RemoteSnapshotPath } from './server'

// Marks the elements of a copied snapshot's markup that its `elements`, `frames` and `adoptedSheets`
// name, by their number. The runner removes it once it has found them.
export const REMOTE_SNAPSHOT_ID_ATTR = 'data-cypress-snapshot-id'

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
      if (!hasSetHTMLUnsafe(target)) {
        return false
      }

      target.setHTMLUnsafe(html)
    }

    return true
  })
}
