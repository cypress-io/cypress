import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import zlib from 'zlib'
import type { RemoteSnapshotDocument } from '@packages/types'
import { RemoteSnapshotStore } from '../../../../lib/automation/commands/remote_snapshot'

const doc = (overrides: Partial<RemoteSnapshotDocument> = {}): RemoteSnapshotDocument => {
  return {
    html: '<!DOCTYPE html><html><head></head><body><p id="greeting">Hello, Ada Lovelace</p></body></html>',
    baseUri: 'http://localhost:3500/fixtures/remote-snapshot.html',
    scroll: { x: 0, y: 0 },
    elements: {},
    adoptedSheets: [],
    frames: {},
    ...overrides,
  }
}

const ok = (value: unknown) => ({ ok: true, value })

describe('remote snapshot store', () => {
  let dir: string
  let store: RemoteSnapshotStore

  const read = async (id: string) => {
    const compressed = await store.getCompressed(id)

    return compressed && JSON.parse(String(zlib.gunzipSync(compressed)))
  }

  beforeEach(async () => {
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'remote-snapshot-spec-'))
    store = new RemoteSnapshotStore(dir)
  })

  afterEach(async () => {
    await fs.promises.rm(dir, { recursive: true, force: true })
  })

  it('captures the page and stores it under a random id', async () => {
    const automate = vi.fn().mockResolvedValue(ok(doc()))
    const { id } = await store.capture(automate, { context: {} })

    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    expect(automate).toHaveBeenCalledWith('remote:agent', { method: 'snapshot', context: {}, args: {}, frames: [] })
    expect(await read(id)).toEqual(doc())
  })

  it('passes a subject in the AUT to the capture as steps', async () => {
    const automate = vi.fn().mockResolvedValue(ok(doc()))
    const steps = [{ type: 'get', selector: '#greeting' }]

    await store.capture(automate, { context: {}, highlight: { frames: [], steps } })

    expect(automate).toHaveBeenCalledWith('remote:agent', { method: 'snapshot', context: {}, args: { steps }, frames: [] })
  })

  it('marks a subject in an iframe first and passes the mark to every capture', async () => {
    const frames = [{ steps: [{ type: 'get', selector: '#cross' }], selector: '#cross' }]
    const steps = [{ type: 'get', selector: '#child-check' }]
    const automate = vi.fn((message, { method, frames: hops }) => {
      if (method === 'snapshotMark') {
        return Promise.resolve(ok(null))
      }

      return Promise.resolve(ok(hops.length ? doc() : doc({ frames: { 3: { kind: 'remote', index: 0 } } })))
    })

    await store.capture(automate, { context: {}, highlight: { frames, steps } })

    const [[, mark], [, top], [, child]] = automate.mock.calls

    expect(mark).toMatchObject({ method: 'snapshotMark', args: { steps }, frames })
    expect(top.args).toEqual({ mark: mark.args.mark })
    expect(child.args).toEqual({ mark: mark.args.mark })
  })

  it('captures cross-origin iframes through the frame hop, and notes the ones it could not', async () => {
    const automate = vi.fn((message, { frames }) => {
      if (!frames.length) {
        return Promise.resolve(ok(doc({ frames: { 3: { kind: 'remote', index: 0 }, 5: { kind: 'remote', index: 1 } } })))
      }

      const [{ steps: [{ index }] }] = frames

      return Promise.resolve(index === 0 ? ok(doc({ baseUri: 'http://www.foobar.com:3500/fixtures/remote-snapshot-child.html' })) : { ok: false, error: { message: 'its document is not loaded' } })
    })

    const { id } = await store.capture(automate, { context: {} })
    const stored = await read(id)

    expect(automate).toHaveBeenCalledWith('remote:agent', expect.objectContaining({ frames: [{ steps: [{ type: 'snapshotFrame', index: 0 }], selector: 'iframe' }] }))
    expect(stored.frames[3]).toEqual({ kind: 'document', document: doc({ baseUri: 'http://www.foobar.com:3500/fixtures/remote-snapshot-child.html' }) })
    expect(stored.frames[5]).toEqual({ kind: 'missing', reason: 'its document is not loaded' })
  })

  it('rejects when the page itself could not be captured', async () => {
    const automate = vi.fn().mockResolvedValue({ ok: false, error: { message: 'the page is navigating' } })

    await expect(store.capture(automate, { context: {} })).rejects.toThrow('the page is navigating')
  })

  it('stores an unchanged page once under different ids', async () => {
    const automate = vi.fn().mockResolvedValue(ok(doc()))
    const first = await store.capture(automate, { context: {} })
    const second = await store.capture(automate, { context: {} })

    expect(second.id).not.toEqual(first.id)
    expect(await fs.promises.readdir(dir)).toHaveLength(1)
    expect(await read(second.id)).toEqual(await read(first.id))
  })

  describe('canvases', () => {
    // a 40x20 red PNG, as a page's canvas.toDataURL() gives it
    const RED_PNG = 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAYAAAD/Rn+7AAAAPklEQVR4AezSsQkAAAgDweD+O8chvknxgmVAzlyTLu9lfDyQPkhBBakAzdtBBakAzdtBBakAzdtBBakAzT8AAAD//xZPgoAAAAAGSURBVAMAkO5P2SCwTtoAAAAASUVORK5CYII='
    const withCanvas = (greeting: string, canvas = `data:image/png;base64,${RED_PNG}`) => {
      return doc({
        html: `<!DOCTYPE html><html><head></head><body><p>${greeting}</p><canvas id="chart"></canvas></body></html>`,
        elements: { 4: { tag: 'canvas', canvas } },
      })
    }

    it('stores a canvas\'s image apart from the snapshot, which keeps its id', async () => {
      const { id } = await store.capture(vi.fn().mockResolvedValue(ok(withCanvas('Hello, Ada Lovelace'))), { context: {} })
      const stored = await read(id)

      expect(stored.elements[4]).toEqual({ tag: 'canvas', canvasImage: expect.stringMatching(/^[0-9a-f-]{36}$/) })
      expect(await store.getImage(stored.elements[4].canvasImage)).toEqual(Buffer.from(RED_PNG, 'base64'))
    })

    it('stores the canvases of captured cross-origin iframes the same way', async () => {
      const automate = vi.fn((message, { frames }) => {
        return Promise.resolve(ok(frames.length ? withCanvas('Inside the frame') : doc({ frames: { 3: { kind: 'remote', index: 0 } } })))
      })
      const stored = await read((await store.capture(automate, { context: {} })).id)
      const child = stored.frames[3].document

      expect(child.elements[4].canvas).toBeUndefined()
      expect(await store.getImage(child.elements[4].canvasImage)).toEqual(Buffer.from(RED_PNG, 'base64'))
    })

    it('stores an unchanged canvas once while the page around it changes', async () => {
      const automate = vi.fn()
      .mockResolvedValueOnce(ok(withCanvas('Hello, Ada Lovelace')))
      .mockResolvedValueOnce(ok(withCanvas('Goodbye, Ada Lovelace')))
      const first = await read((await store.capture(automate, { context: {} })).id)
      const second = await read((await store.capture(automate, { context: {} })).id)

      expect(second.elements[4].canvasImage).toEqual(first.elements[4].canvasImage)
      expect((await fs.promises.readdir(dir)).filter((file) => file.endsWith('.png'))).toHaveLength(1)
    })

    it('drops a canvas with no pixels', async () => {
      const stored = await read((await store.capture(vi.fn().mockResolvedValue(ok(withCanvas('Hello, Ada Lovelace', 'data:,'))), { context: {} })).id)

      expect(stored.elements[4]).toEqual({ tag: 'canvas' })
    })

    it('serves an image id only as an image, and a snapshot id only as a snapshot', async () => {
      const { id } = await store.capture(vi.fn().mockResolvedValue(ok(withCanvas('Hello, Ada Lovelace'))), { context: {} })
      const { canvasImage } = (await read(id)).elements[4]

      expect(await store.getImage(id)).toBeUndefined()
      expect(await store.getCompressed(canvasImage)).toBeUndefined()
    })

    it('evicts the snapshots that show an image before the image', async () => {
      store = new RemoteSnapshotStore(dir, 1)

      const automate = vi.fn()
      .mockResolvedValueOnce(ok(withCanvas('Hello, Ada Lovelace')))
      .mockResolvedValueOnce(ok(withCanvas('Goodbye, Ada Lovelace')))
      const first = await store.capture(automate, { context: {} })
      const second = await store.capture(automate, { context: {} })
      const shown = await read(second.id)

      expect(await store.getCompressed(first.id)).toBeUndefined()
      expect(await store.getImage(shown.elements[4].canvasImage)).toEqual(Buffer.from(RED_PNG, 'base64'))
    })
  })

  it('forgets every snapshot when cleared', async () => {
    const { id } = await store.capture(vi.fn().mockResolvedValue(ok(doc())), { context: {} })

    await store.clear()

    expect(await store.getCompressed(id)).toBeUndefined()
    expect(fs.existsSync(dir)).toBe(false)
  })

  it('answers undefined for an id it never gave', async () => {
    expect(await store.getCompressed('6f1f0f4e-1c9b-4b1e-9a43-2d3f5c7e8a90')).toBeUndefined()
  })
})
