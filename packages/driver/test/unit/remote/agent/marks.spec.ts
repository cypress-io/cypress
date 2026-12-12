import { describe, it, expect, beforeAll } from 'vitest'
import type { RemoteSnapshotDocument } from '@packages/types'
import { REMOTE_SNAPSHOT_ID_ATTR } from '@packages/types/src/remote-snapshot-key'

const EARLIER = 'c2a4e8f1-3b6d-4f9a-8e1c-5d7b9a0f2e43'
const LATER = '9e1f4c7a-2d5b-4a8e-b3f6-0c9d2e7a1b58'

const call = (method: string, args: unknown) => {
  return Reflect.get(window, '__cypressAgent').call(method, {}, args)
}

describe('experimental driver snapshot marks', () => {
  beforeAll(async () => {
    // jsdom has no Element.getHTML
    Reflect.set(Element.prototype, 'getHTML', function (this: Element) {
      return this.innerHTML
    })

    await import('../../../../src/remote/agent/index')
  })

  it('highlights the subject an earlier capture marked after a later capture marks its own', async () => {
    document.body.innerHTML = '<input id="earlier"><textarea id="later"></textarea>'

    await call('snapshotMark', { steps: [{ type: 'get', selector: '#earlier' }], mark: EARLIER })
    await call('snapshotMark', { steps: [{ type: 'get', selector: '#later' }], mark: LATER })

    const capture = 'f3b8a1d6-7c2e-4e9b-a5d0-8b1f6c3e9a27'
    const copied = await call('snapshot', { capture, mark: EARLIER })

    expect(copied.ok, copied.error?.message).toBe(true)

    const res = await call('snapshotSerialize', { capture })

    expect(res.ok, res.error?.message).toBe(true)

    const doc: RemoteSnapshotDocument = res.value
    const parsed = new DOMParser().parseFromString(doc.html, 'text/html')
    const highlighted = Object.entries(doc.elements).filter(([, state]) => state.highlight).map(([id]) => parsed.querySelector(`[${REMOTE_SNAPSHOT_ID_ATTR}="${id}"]`)?.localName)

    expect(highlighted).toEqual(['input'])
  })
})
