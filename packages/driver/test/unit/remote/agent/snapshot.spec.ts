import { describe, it, expect, vi, beforeEach } from 'vitest'

const CAPTURE = '7d1e4b9a-2c6f-4a3e-8b5d-0f9c1e2a3b47'

// the snapshot-only script and the agent are separate bundles, each with its own copy of the module
const loadScript = async () => {
  vi.resetModules()

  return import('../../../../src/remote/agent/snapshot')
}

describe('experimental driver snapshot captures', () => {
  beforeEach(() => {
    document.body.innerHTML = '<p>Ada Lovelace</p><iframe id="child"></iframe>'
    // jsdom has no Element.getHTML
    Reflect.set(Element.prototype, 'getHTML', function (this: Element) {
      return this.innerHTML
    })
  })

  it('lets the agent reach the iframes of a capture the snapshot-only script took', async () => {
    const snapshotScript = await loadScript()

    snapshotScript.captureForServer(CAPTURE, undefined, 'b7c3e1f0-9a2d-4e6b-8c5f-1d0a3e7b9c24')

    const agent = await loadScript()

    expect(agent.snapshotFrameOwner([{ type: 'snapshotFrame', capture: CAPTURE, index: 0 }])).toBe(document.getElementById('child'))
  })

  it('keeps a capture the server has not read while later captures are taken', async () => {
    const agent = await loadScript()
    const later = Array.from({ length: 20 }, (_, index) => `c1a2b3d4-0000-4000-8000-${String(index).padStart(12, '0')}`)

    agent.captureForServer(CAPTURE)
    later.forEach((capture) => agent.captureForServer(capture))

    expect((await agent.serializeCapture(CAPTURE)).html).toContain('Ada Lovelace')
  })
})
