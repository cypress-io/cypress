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
