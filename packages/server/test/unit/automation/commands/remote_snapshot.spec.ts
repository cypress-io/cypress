import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'child_process'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { promisify } from 'util'
import zlib from 'zlib'
import type { RemoteSnapshotDocument, RemoteSnapshotElementState, RemoteSnapshotFrame } from '@packages/types'
import { RemoteSnapshotStore, removeAbandonedFolders } from '../../../../lib/automation/commands/remote_snapshot'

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

const documentOf = (frame: RemoteSnapshotFrame | undefined): RemoteSnapshotDocument => {
  if (frame?.kind !== 'document') {
    throw new Error(`expected a captured document, got ${JSON.stringify(frame)}`)
  }

  return frame.document
}

const canvasImageOf = (state: RemoteSnapshotElementState | undefined): string => {
  if (typeof state?.canvasImage !== 'string') {
    throw new Error(`expected a stored canvas image, got ${JSON.stringify(state)}`)
  }

  return state.canvasImage
}

// the most cross-origin iframes a document names, in it and in its same-origin frames
const remoteFrameCount = (document: RemoteSnapshotDocument): number => {
  return Math.max(0, ...Object.values(document.frames).map((frame) => {
    if (frame.kind === 'remote') {
      return frame.index + 1
    }

    return frame.kind === 'document' ? remoteFrameCount(frame.document) : 0
  }))
}

type Reply = { ok: boolean, value?: any, error?: { message: string } }

// An agent that answers `snapshot` with what `respond` gives, as the page's copy, and answers
// `snapshotSerialize` for that capture and frame with the copy's document
const agent = (respond: (message: string, request: any) => Reply | Promise<Reply>) => {
  const copies = new Map<string, Reply>()
  const keyOf = (request: any) => `${request.args.capture}|${JSON.stringify(request.frames)}`

  return vi.fn(async (message: string, request: any): Promise<Reply> => {
    if (request.method === 'snapshotSerialize') {
      return copies.get(keyOf(request)) ?? { ok: false, error: { message: 'The page dropped the snapshot before it was read.' } }
    }

    const reply = await respond(message, request)

    if (request.method !== 'snapshot' || !reply?.ok) {
      return reply
    }

    copies.set(keyOf(request), reply)

    return ok({ remoteFrames: remoteFrameCount(reply.value) })
  })
}

// answers each snapshot with the next of `replies`
const inOrder = (...replies: Reply[]) => () => replies.shift() ?? { ok: false, error: { message: 'no more replies' } }

const UUID = /^[0-9a-f-]{36}$/
const capture = expect.stringMatching(UUID)

const gzip = promisify(zlib.gzip)

describe('remote snapshot store', () => {
  let dir: string
  let store: RemoteSnapshotStore

  const storedFiles = async () => (await fs.promises.readdir(dir, { recursive: true }).catch(() => [])).filter((file) => /\.(?:json\.gz|png)$/.test(file))

  const unzip = (compressed: Buffer) => JSON.parse(String(zlib.gunzipSync(compressed)))

  // a snapshot with its markups filled in, as the runner reads it
  const read = async (id: string): Promise<RemoteSnapshotDocument | undefined> => {
    const compressed = await store.getCompressed(id)

    if (!compressed) {
      return undefined
    }

    const snapshot: RemoteSnapshotDocument = unzip(compressed)
    const documents = (document: RemoteSnapshotDocument): RemoteSnapshotDocument[] => {
      return [document, ...Object.values(document.frames).flatMap((frame) => (frame.kind === 'document' ? documents(frame.document) : []))]
    }

    for (const document of documents(snapshot)) {
      if (document.markup) {
        const markup = await store.getMarkup(document.markup)

        if (!markup) {
          return undefined
        }

        document.html = unzip(markup).html
        delete document.markup
      }
    }

    return snapshot
  }

  const readStored = async (id: string): Promise<RemoteSnapshotDocument> => {
    const snapshot = await read(id)

    if (!snapshot) {
      throw new Error(`snapshot ${id} is not served`)
    }

    return snapshot
  }

  beforeEach(async () => {
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'remote-snapshot-spec-'))
    store = new RemoteSnapshotStore(dir)
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.promises.rm(dir, { recursive: true, force: true })
  })

  it('captures the page and stores it under a random id', async () => {
    const automate = agent(() => ok(doc()))
    const { id } = await store.capture(automate, { context: {} })

    expect(id).toMatch(UUID)
    expect(automate).toHaveBeenCalledWith('remote:agent', { method: 'snapshot', context: {}, args: { capture }, frames: [] })
    expect(await read(id)).toEqual(doc())
  })

  it('passes a subject in the AUT to the capture as steps', async () => {
    const automate = agent(() => ok(doc()))
    const steps = [{ type: 'get', selector: '#greeting' }]

    await store.capture(automate, { context: {}, highlight: { frames: [], steps } })

    expect(automate).toHaveBeenCalledWith('remote:agent', { method: 'snapshot', context: {}, args: { capture, steps }, frames: [] })
  })

  it('marks a subject in an iframe first and passes the mark to every capture', async () => {
    const frames = [{ steps: [{ type: 'get', selector: '#cross' }], selector: '#cross' }]
    const steps = [{ type: 'get', selector: '#child-check' }]
    const automate = agent((message, { method, frames: hops }) => {
      if (method === 'snapshotMark') {
        return Promise.resolve(ok(null))
      }

      return Promise.resolve(ok(hops.length ? doc() : doc({ frames: { 3: { kind: 'remote', index: 0 } } })))
    })

    await store.capture(automate, { context: {}, highlight: { frames, steps } })

    const [[, mark], [, top], [, child]] = automate.mock.calls

    expect(mark).toMatchObject({ method: 'snapshotMark', args: { steps }, frames })
    expect(top.args).toEqual({ capture, mark: mark.args.mark })
    expect(child.args).toEqual({ capture: top.args.capture, mark: mark.args.mark })
  })

  it('captures cross-origin iframes through the frame hop, and notes the ones it could not', async () => {
    const automate = agent((message, { frames }) => {
      if (!frames.length) {
        return Promise.resolve(ok(doc({ frames: { 3: { kind: 'remote', index: 0 }, 5: { kind: 'remote', index: 1 } } })))
      }

      const [{ steps: [{ index }] }] = frames

      return Promise.resolve(index === 0 ? ok(doc({ baseUri: 'http://www.foobar.com:3500/fixtures/remote-snapshot-child.html' })) : { ok: false, error: { message: 'its document is not loaded' } })
    })

    const { id } = await store.capture(automate, { context: {} })
    const stored = await readStored(id)
    const [[, top]] = automate.mock.calls

    // by the capture, since a later capture in the frame may find other iframes
    expect(automate).toHaveBeenCalledWith('remote:agent', expect.objectContaining({ frames: [{ steps: [{ type: 'snapshotFrame', capture: top.args.capture, index: 0 }], selector: 'iframe' }] }))
    expect(stored.frames[3]).toEqual({ kind: 'document', document: doc({ baseUri: 'http://www.foobar.com:3500/fixtures/remote-snapshot-child.html' }) })
    expect(stored.frames[5]).toEqual({ kind: 'missing', reason: 'its document is not loaded' })
  })

  it('captures the cross-origin iframes inside a same-origin iframe', async () => {
    const automate = agent((message, { frames }) => {
      if (!frames.length) {
        return Promise.resolve(ok(doc({ frames: { 3: { kind: 'document', document: doc({ frames: { 4: { kind: 'remote', index: 0 } } }) } } })))
      }

      return Promise.resolve(ok(doc({ baseUri: 'http://www.foobar.com:3500/fixtures/remote-snapshot-child.html' })))
    })

    const stored = await readStored((await store.capture(automate, { context: {} })).id)

    expect(automate).toHaveBeenCalledWith('remote:agent', expect.objectContaining({ frames: [{ steps: [{ type: 'snapshotFrame', capture, index: 0 }], selector: 'iframe' }] }))
    expect(documentOf(stored.frames[3]).frames[4]).toEqual({ kind: 'document', document: doc({ baseUri: 'http://www.foobar.com:3500/fixtures/remote-snapshot-child.html' }) })
  })

  it('captures the page without a highlight when the subject in an iframe is gone', async () => {
    const frames = [{ steps: [{ type: 'get', selector: '#cross' }], selector: '#cross' }]
    const automate = agent((message, { method }) => {
      return Promise.resolve(method === 'snapshotMark' ? { ok: false, error: { message: 'Could not find `#cross`: it was removed from the page' } } : ok(doc()))
    })

    const { id } = await store.capture(automate, { context: {}, highlight: { frames, steps: [{ type: 'get', selector: '#child-check' }] } })

    expect(await read(id)).toEqual(doc())
    expect(automate).toHaveBeenCalledWith('remote:agent', { method: 'snapshot', context: {}, args: { capture }, frames: [] })
  })

  it('reads the page for one capture at a time', async () => {
    const calls: string[] = []
    let release!: () => void
    const firstHop = new Promise<void>((resolve) => {
      release = resolve
    })
    const automate = agent(async (message, { frames, args }) => {
      const name = args.steps?.[0]?.selector ?? 'none'

      calls.push(`${frames.length ? 'hop' : 'snapshot'} ${name}`)

      if (!frames.length) {
        return ok(doc({ frames: { 3: { kind: 'remote', index: 0 } } }))
      }

      await firstHop

      return ok(doc())
    })

    const first = store.capture(automate, { context: {}, highlight: { frames: [], steps: [{ type: 'get', selector: '#text' }] } })
    const second = store.capture(automate, { context: {}, highlight: { frames: [], steps: [{ type: 'get', selector: '#check' }] } })

    await new Promise((resolve) => setTimeout(resolve, 20))
    release()
    await Promise.all([first, second])

    expect(calls).toEqual(['snapshot #text', 'hop none', 'snapshot #check', 'hop none'])
  })

  it('rejects when the page itself could not be captured', async () => {
    const automate = agent(() => ({ ok: false, error: { message: 'the page is navigating' } }))

    await expect(store.capture(automate, { context: {} })).rejects.toThrow('the page is navigating')
  })

  it('asks for markup it already holds by name only, and fills it in when the snapshot is read', async () => {
    const markup = 'k3v9q2x7w1-0'
    const full = doc({ markup })
    const named = doc({ markup, html: '', scroll: { x: 0, y: 240 } })
    const automate = agent(inOrder(ok(full), ok(named)))

    const first = await store.capture(automate, { context: {} })

    await store.settle(first.id)

    const second = await store.capture(automate, { context: {} })
    const serializeCalls = automate.mock.calls.filter(([, request]) => request.method === 'snapshotSerialize')

    expect(serializeCalls[0][1].args.known).toEqual([])
    expect(serializeCalls[1][1].args.known).toEqual([markup])
    expect(await read(first.id)).toEqual(doc())
    expect(await read(second.id)).toEqual(doc({ scroll: { x: 0, y: 240 } }))
  })

  it('does not store a snapshot that names markup the server no longer holds', async () => {
    const { id } = await store.capture(agent(() => ok(doc({ markup: 'k3v9q2x7w1-4', html: '' }))), { context: {} })

    expect(await store.getCompressed(id)).toBeUndefined()
  })

  it('keeps markup it told the page it holds while that page\'s snapshot is read', async () => {
    const markup = 'k3v9q2x7w1-0'
    const reads = agent(inOrder(ok(doc({ markup })), ok(doc({ markup, html: '', scroll: { x: 0, y: 240 } }))))
    let answer!: () => void
    const answered = new Promise<void>((resolve) => {
      answer = resolve
    })
    let serializing!: () => void
    const askedToSerialize = new Promise<void>((resolve) => {
      serializing = resolve
    })
    const automate = vi.fn(async (message: string, request: any) => {
      if (request.method === 'snapshotSerialize' && request.args.known.length) {
        serializing()
        await answered
      }

      return reads(message, request)
    })

    const first = await store.capture(automate, { context: {} })

    await store.settle(first.id)

    const second = await store.capture(automate, { context: {} })

    await askedToSerialize
    await store.delete([first.id])
    answer()

    expect(await read(second.id)).toEqual(doc({ scroll: { x: 0, y: 240 } }))
  })

  it('serves a markup apart from the snapshots that share it, by an id that names only the markup', async () => {
    const markup = 'k3v9q2x7w1-0'
    const automate = agent(inOrder(ok(doc({ markup })), ok(doc({ markup, html: '', scroll: { x: 0, y: 240 } }))))
    const first = await store.capture(automate, { context: {} })

    await store.settle(first.id)

    const second = await store.capture(automate, { context: {} })
    const [stored, again] = [unzip((await store.getCompressed(first.id))!), unzip((await store.getCompressed(second.id))!)]

    expect(stored.html).toEqual('')
    expect(stored.markup).toMatch(UUID)
    expect(again.markup).toEqual(stored.markup)
    expect(unzip((await store.getMarkup(stored.markup))!)).toEqual({ html: doc().html })
    expect(await store.getMarkup(first.id)).toBeUndefined()
    expect(await store.getCompressed(stored.markup)).toBeUndefined()
  })

  it('removes a markup once no snapshot shows it, and stops telling the page it holds it', async () => {
    const markup = 'k3v9q2x7w1-0'
    const automate = agent(inOrder(ok(doc({ markup })), ok(doc({ markup, html: '' })), ok(doc({ markup: 'k3v9q2x7w1-1' }))))
    const first = await store.capture(automate, { context: {} })

    await store.settle(first.id)

    const second = await store.capture(automate, { context: {} })

    await store.settle(second.id)

    const markupId = unzip((await store.getCompressed(second.id))!).markup

    await store.delete([first.id])
    expect(await store.getMarkup(markupId)).toBeDefined()

    await store.delete([second.id])
    expect(await store.getMarkup(markupId)).toBeUndefined()
    expect(await storedFiles()).toEqual([])

    await store.settle((await store.capture(automate, { context: {} })).id)

    const serializeCalls = automate.mock.calls.filter(([, request]) => request.method === 'snapshotSerialize')

    expect(serializeCalls[2][1].args.known).toEqual([])
  })

  it('stores an unchanged page once under different ids', async () => {
    const automate = agent(() => ok(doc()))
    const first = await store.capture(automate, { context: {} })
    const second = await store.capture(automate, { context: {} })

    await store.settle(second.id)

    expect(second.id).not.toEqual(first.id)
    expect(await storedFiles()).toHaveLength(1)
    expect(await read(second.id)).toEqual(await read(first.id))
  })

  describe('canvases', () => {
    // a 40x20 red PNG, as a page's canvas.toDataURL() gives it
    const RED_PNG = 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAYAAAD/Rn+7AAAAPklEQVR4AezSsQkAAAgDweD+O8chvknxgmVAzlyTLu9lfDyQPkhBBakAzdtBBakAzdtBBakAzdtBBakAzT8AAAD//xZPgoAAAAAGSURBVAMAkO5P2SCwTtoAAAAASUVORK5CYII='
    const RED_DATA_URL = `data:image/png;base64,${RED_PNG}`
    const withCanvas = (greeting: string) => {
      return doc({
        html: `<!DOCTYPE html><html><head></head><body><p>${greeting}</p><canvas id="chart"></canvas></body></html>`,
        elements: { 4: { canvasEncoding: 0 } },
      })
    }

    // answers each snapshot call with the next page, and every canvas call with `encoded`
    const pages = (documents: RemoteSnapshotDocument[], encoded: () => Promise<Reply> = () => Promise.resolve(ok([RED_DATA_URL]))) => {
      const queue = [...documents]

      return agent((message, { method }) => (method === 'snapshotCanvases' ? encoded() : Promise.resolve(ok(queue.length > 1 ? queue.shift() : queue[0]))))
    }

    it('stores a canvas\'s image apart from the snapshot, which keeps its id', async () => {
      const automate = pages([withCanvas('Hello, Ada Lovelace')])
      const { id } = await store.capture(automate, { context: {} })
      const stored = await readStored(id)

      expect(automate).toHaveBeenCalledWith('remote:agent', { method: 'snapshotCanvases', context: {}, args: { capture }, frames: [] })
      expect(stored.elements[4]).toEqual({ canvasImage: expect.stringMatching(UUID) })
      expect(await store.getImage(canvasImageOf(stored.elements[4]))).toEqual(Buffer.from(RED_PNG, 'base64'))
    })

    it('stores the canvases of captured cross-origin iframes the same way', async () => {
      const automate = agent((message, { method, frames }) => {
        if (method === 'snapshotCanvases') {
          return Promise.resolve(ok(frames.length ? [RED_DATA_URL] : []))
        }

        return Promise.resolve(ok(frames.length ? withCanvas('Inside the frame') : doc({ frames: { 3: { kind: 'remote', index: 0 } } })))
      })
      const stored = await readStored((await store.capture(automate, { context: {} })).id)
      const child = documentOf(stored.frames[3])

      expect(automate).toHaveBeenCalledWith('remote:agent', expect.objectContaining({ method: 'snapshotCanvases', frames: [{ steps: [{ type: 'snapshotFrame', capture, index: 0 }], selector: 'iframe' }] }))
      expect(child.elements[4].canvasEncoding).toBeUndefined()
      expect(await store.getImage(canvasImageOf(child.elements[4]))).toEqual(Buffer.from(RED_PNG, 'base64'))
    })

    it('stores an unchanged canvas once while the page around it changes', async () => {
      const automate = pages([withCanvas('Hello, Ada Lovelace'), withCanvas('Goodbye, Ada Lovelace')])
      const first = await readStored((await store.capture(automate, { context: {} })).id)
      const second = await readStored((await store.capture(automate, { context: {} })).id)

      expect(second.elements[4].canvasImage).toEqual(first.elements[4].canvasImage)
      expect((await storedFiles()).filter((file) => file.endsWith('.png'))).toHaveLength(1)
    })

    it('drops a canvas with no pixels', async () => {
      const stored = await readStored((await store.capture(pages([withCanvas('Hello, Ada Lovelace')], () => Promise.resolve(ok(['data:,']))), { context: {} })).id)

      expect(stored.elements[4]).toEqual({})
    })

    it('answers once the page is read, and serves the snapshot once its canvases are stored', async () => {
      let encode!: () => void
      const encoded = new Promise<Reply>((resolve) => {
        encode = () => resolve(ok([RED_DATA_URL]))
      })
      const { id } = await store.capture(pages([withCanvas('Hello, Ada Lovelace')], () => encoded), { context: {} })
      const settled = vi.fn()
      const served = readStored(id)

      store.settle(id).then(settled)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(settled).not.toHaveBeenCalled()

      encode()

      expect((await served).elements[4]).toEqual({ canvasImage: expect.stringMatching(UUID) })
      expect(settled).toHaveBeenCalled()
    })

    it('stores the snapshot without a canvas the page navigated away from before it was collected', async () => {
      const stored = await readStored((await store.capture(pages([withCanvas('Hello, Ada Lovelace')], () => Promise.reject(new Error('Execution context was destroyed.'))), { context: {} })).id)

      expect(stored.html).toContain('Hello, Ada Lovelace')
      expect(stored.elements[4]).toEqual({})
    })

    it('does not store a snapshot whose canvases were still being collected when the store was cleared', async () => {
      let encode!: () => void
      const encoded = new Promise<Reply>((resolve) => {
        encode = () => resolve(ok([RED_DATA_URL]))
      })
      const { id } = await store.capture(pages([withCanvas('Hello, Ada Lovelace')], () => encoded), { context: {} })

      await store.clear()
      encode()
      await new Promise((resolve) => setTimeout(resolve, 20))

      expect(await store.getCompressed(id)).toBeUndefined()
      expect(await storedFiles()).toEqual([])
    })

    it('stores a snapshot after a clear while the same content from before it is still being written', async () => {
      const automate = agent(() => ok(doc()))
      const writeFile = fs.promises.writeFile
      let finishWriting!: () => void
      const written = new Promise<void>((resolve) => {
        finishWriting = resolve
      })

      vi.spyOn(fs.promises, 'writeFile').mockImplementationOnce((...args: Parameters<typeof writeFile>) => written.then(() => writeFile(...args)))

      const before = await store.capture(automate, { context: {} })

      await vi.waitFor(() => expect(fs.promises.writeFile).toHaveBeenCalled())
      await store.clear()

      const { id } = await store.capture(automate, { context: {} })

      finishWriting()
      await store.settle(before.id)

      expect((await read(id))?.html).toEqual(doc().html)
    })

    it('does not store a snapshot whose canvas images were still being written when the store was cleared', async () => {
      const writeFile = fs.promises.writeFile
      let finishWriting!: () => void
      const written = new Promise<void>((resolve) => {
        finishWriting = resolve
      })

      // the write lands after the clear removed its folder
      vi.spyOn(fs.promises, 'writeFile').mockImplementationOnce((...args: Parameters<typeof writeFile>) => written.then(() => fs.promises.mkdir(path.dirname(String(args[0])), { recursive: true })).then(() => writeFile(...args)))

      const { id } = await store.capture(pages([withCanvas('Hello, Ada Lovelace')]), { context: {} })

      await vi.waitFor(() => expect(fs.promises.writeFile).toHaveBeenCalled())
      await store.clear()
      finishWriting()
      await new Promise((resolve) => setTimeout(resolve, 20))

      expect(await store.getCompressed(id)).toBeUndefined()
      expect(await storedFiles()).toEqual([])
    })

    it('serves an image id only as an image, and a snapshot id only as a snapshot', async () => {
      const { id } = await store.capture(pages([withCanvas('Hello, Ada Lovelace')]), { context: {} })
      const canvasImage = canvasImageOf((await readStored(id)).elements[4])

      expect(await store.getImage(id)).toBeUndefined()
      expect(await store.getCompressed(canvasImage)).toBeUndefined()
    })

    it('evicts the snapshots that show an image before the image', async () => {
      store = new RemoteSnapshotStore(dir, 1)

      const automate = pages([withCanvas('Hello, Ada Lovelace'), withCanvas('Goodbye, Ada Lovelace')])
      const first = await store.capture(automate, { context: {} })

      await store.settle(first.id)
      const second = await store.capture(automate, { context: {} })
      const shown = await readStored(second.id)

      expect(await store.getCompressed(first.id)).toBeUndefined()
      expect(await store.getImage(canvasImageOf(shown.elements[4]))).toEqual(Buffer.from(RED_PNG, 'base64'))
    })

    describe('deleting', () => {
      it('removes a snapshot\'s file and its canvas image', async () => {
        const { id } = await store.capture(pages([withCanvas('Hello, Ada Lovelace')]), { context: {} })
        const canvasImage = canvasImageOf((await readStored(id)).elements[4])

        await store.delete([id])

        expect(await store.getCompressed(id)).toBeUndefined()
        expect(await store.getImage(canvasImage)).toBeUndefined()
        expect(await storedFiles()).toEqual([])
      })

      it('keeps a file another snapshot of the same page uses', async () => {
        const automate = pages([withCanvas('Hello, Ada Lovelace')])
        const first = await store.capture(automate, { context: {} })
        const second = await store.capture(automate, { context: {} })

        await Promise.all([store.settle(first.id), store.settle(second.id)])
        await store.delete([first.id])

        expect(await store.getCompressed(first.id)).toBeUndefined()
        expect((await readStored(second.id)).html).toContain('Hello, Ada Lovelace')
      })

      it('keeps a canvas image another snapshot shows', async () => {
        const automate = pages([withCanvas('Hello, Ada Lovelace'), withCanvas('Goodbye, Ada Lovelace')])
        const first = await store.capture(automate, { context: {} })

        await store.settle(first.id)
        const second = await store.capture(automate, { context: {} })
        const canvasImage = canvasImageOf((await readStored(second.id)).elements[4])

        await store.delete([first.id])

        expect(await store.getImage(canvasImage)).toEqual(Buffer.from(RED_PNG, 'base64'))
      })

      it('deletes a snapshot that was still being stored', async () => {
        let encode!: () => void
        const encoded = new Promise<Reply>((resolve) => {
          encode = () => resolve(ok([RED_DATA_URL]))
        })
        const { id } = await store.capture(pages([withCanvas('Hello, Ada Lovelace')], () => encoded), { context: {} })
        const deleted = store.delete([id])

        encode()
        await deleted

        expect(await store.getCompressed(id)).toBeUndefined()
        expect(await storedFiles()).toEqual([])
      })

      it('deletes without waiting for snapshots taken since', async () => {
        const released = await store.capture(pages([withCanvas('Hello, Ada Lovelace')]), { context: {} })

        await store.settle(released.id)
        await store.capture(pages([withCanvas('Goodbye, Ada Lovelace')], () => new Promise(() => {})), { context: {} })
        await store.delete([released.id])

        expect(await store.getCompressed(released.id)).toBeUndefined()
      })

      it('keeps a canvas image a snapshot still being stored shows when the store is full', async () => {
        const large = doc({ html: `<!DOCTYPE html><html><body>${crypto.randomBytes(3000).toString('base64')}</body></html>` })

        store = new RemoteSnapshotStore(dir, (await gzip(JSON.stringify(large))).length + 10)

        const writeFile = fs.promises.writeFile
        let written!: () => void
        const snapshotWritten = new Promise<void>((resolve) => {
          written = resolve
        })
        let imageStored!: () => void
        const held = new Promise<void>((resolve) => {
          imageStored = resolve
        })

        vi.spyOn(fs.promises, 'writeFile').mockImplementationOnce(async (...args: Parameters<typeof writeFile>) => writeFile(...args)).mockImplementationOnce(async (...args: Parameters<typeof writeFile>) => {
          imageStored()
          await snapshotWritten

          return writeFile(...args)
        })

        const shown = await store.capture(pages([withCanvas('Hello, Ada Lovelace')]), { context: {} })

        await held
        await store.settle((await store.capture(agent(() => ok(large)), { context: {} })).id)
        written()

        const canvasImage = canvasImageOf((await readStored(shown.id)).elements[4])

        expect(await store.getImage(canvasImage)).toEqual(Buffer.from(RED_PNG, 'base64'))
      })

      it('keeps a canvas image a snapshot still being stored shows', async () => {
        const first = await store.capture(pages([withCanvas('Hello, Ada Lovelace')]), { context: {} })

        await store.settle(first.id)

        const writeFile = fs.promises.writeFile
        let written!: () => void
        const snapshotWritten = new Promise<void>((resolve) => {
          written = resolve
        })
        let imageStored!: () => void
        const held = new Promise<void>((resolve) => {
          imageStored = resolve
        })

        vi.spyOn(fs.promises, 'writeFile').mockImplementation(async (...args: Parameters<typeof writeFile>) => {
          if (String(args[0]).endsWith('.json.gz')) {
            imageStored()
            await snapshotWritten
          }

          return writeFile(...args)
        })

        const second = await store.capture(pages([withCanvas('Goodbye, Ada Lovelace')]), { context: {} })

        await held
        await store.delete([first.id])
        written()

        const canvasImage = canvasImageOf((await readStored(second.id)).elements[4])

        expect(await store.getImage(canvasImage)).toEqual(Buffer.from(RED_PNG, 'base64'))
      })
    })
  })

  describe('eviction', () => {
    // incompressible, so each snapshot's stored size is close to its length
    const sized = (seed: string) => doc({ html: `<!DOCTYPE html><html><body>${seed}${crypto.randomBytes(1500).toString('base64')}</body></html>` })
    const storedSize = async (document: RemoteSnapshotDocument) => (await gzip(JSON.stringify(document))).length

    it('keeps a snapshot that a new capture shows again', async () => {
      const [ada, grace, alan] = [sized('Ada'), sized('Grace'), sized('Alan')]

      store = new RemoteSnapshotStore(dir, (await storedSize(ada)) + (await storedSize(alan)) + 10)

      const automate = agent(inOrder(ok(ada), ok(grace), ok(ada), ok(alan)))

      const captureStored = async () => {
        const result = await store.capture(automate, { context: {} })

        await store.settle(result.id)

        return result
      }

      await captureStored()
      const second = await captureStored()
      const again = await captureStored()

      await captureStored()

      expect(await read(again.id)).toEqual(ada)
      expect(await store.getCompressed(second.id)).toBeUndefined()
    })

    it('keeps a snapshot stored again while its evicted copy is being removed', async () => {
      const [ada, grace] = [sized('Ada'), sized('Grace')]

      store = new RemoteSnapshotStore(dir, (await storedSize(ada)) + 10)

      const rm = fs.promises.rm
      let finishRemoving!: () => void
      const removed = new Promise<void>((resolve) => {
        finishRemoving = resolve
      })

      vi.spyOn(fs.promises, 'rm').mockImplementationOnce((...args: Parameters<typeof rm>) => removed.then(() => rm(...args)))

      const automate = agent(inOrder(ok(ada), ok(grace), ok(ada)))

      await store.settle((await store.capture(automate, { context: {} })).id)
      const evicting = await store.capture(automate, { context: {} })

      await vi.waitFor(() => expect(fs.promises.rm).toHaveBeenCalled())

      const again = await store.capture(automate, { context: {} })

      await store.settle(again.id)
      finishRemoving()
      await store.settle(evicting.id)

      expect(await read(again.id)).toEqual(ada)
    })

    it('leaves the new spec\'s snapshots alone when an earlier spec\'s snapshot finishes storing', async () => {
      const [ada, grace] = [sized('Ada'), sized('Grace')]

      store = new RemoteSnapshotStore(dir, (await storedSize(grace)) - 10)

      const mkdir = fs.promises.mkdir
      let written!: () => void
      const earlierWritten = new Promise<void>((resolve) => {
        written = resolve
      })

      // holds the earlier snapshot's write until after the clear, which it then still completes
      const firstGeneration = expect.stringMatching(/[/\\]0$/)

      vi.spyOn(fs.promises, 'mkdir').mockImplementation(async (...args: Parameters<typeof mkdir>) => {
        if (firstGeneration.asymmetricMatch(String(args[0]))) {
          await earlierWritten
        }

        return mkdir(...args)
      })

      await store.capture(agent(() => ok(ada)), { context: {} })

      await vi.waitFor(() => expect(fs.promises.mkdir).toHaveBeenCalledWith(firstGeneration, expect.anything()))
      await store.clear()

      const current = await store.capture(agent(() => ok(grace)), { context: {} })

      await store.settle(current.id)

      const rm = vi.spyOn(fs.promises, 'rm')

      written()
      // the clear forgot the earlier capture, so settle can't wait for it
      await vi.waitFor(() => expect(rm).toHaveBeenCalledWith(firstGeneration, expect.anything()))
      await new Promise((resolve) => setTimeout(resolve, 50))

      expect(await read(current.id)).toEqual(grace)
    })

    it('counts an image shown by two canvases once', async () => {
      const png = `data:image/png;base64,${crypto.randomBytes(3000).toString('base64')}`
      const twoCanvases = doc({
        html: '<!DOCTYPE html><html><head></head><body><canvas></canvas><canvas></canvas></body></html>',
        elements: { 3: { canvasEncoding: 0 }, 4: { canvasEncoding: 1 } },
      })
      const later = sized('Grace')
      const agentFor = (documents: RemoteSnapshotDocument[]) => {
        const queue = [...documents]

        return agent((message, { method }) => Promise.resolve(ok(method === 'snapshotCanvases' ? [png, png] : queue.shift())))
      }
      const probe = new RemoteSnapshotStore(path.join(dir, 'probe'))
      const probeId = (await probe.capture(agentFor([structuredClone(twoCanvases)]), { context: {} })).id
      const snapshotBytes = (await probe.getCompressed(probeId))!.length
      const imageBytes = Buffer.from(png.slice(png.indexOf(',') + 1), 'base64').length

      await probe.clear()
      store = new RemoteSnapshotStore(dir, snapshotBytes + imageBytes + (await storedSize(later)) + 10)

      const automate = agentFor([twoCanvases, later])
      const first = await store.capture(automate, { context: {} })

      await store.settle(first.id)
      await store.settle((await store.capture(automate, { context: {} })).id)

      expect(await store.getCompressed(first.id)).toBeDefined()
    })
  })

  it('forgets every snapshot when cleared', async () => {
    const { id } = await store.capture(agent(() => ok(doc())), { context: {} })

    await store.settle(id)
    await store.clear()

    expect(await store.getCompressed(id)).toBeUndefined()
    expect(await storedFiles()).toEqual([])
  })

  it('keeps a snapshot taken while an earlier clear is still removing files', async () => {
    const rm = fs.promises.rm
    let finishRemoving!: () => void
    const removing = new Promise<void>((resolve) => {
      finishRemoving = resolve
    })

    await store.settle((await store.capture(agent(() => ok(doc())), { context: {} })).id)
    vi.spyOn(fs.promises, 'rm').mockImplementationOnce((...args: Parameters<typeof rm>) => removing.then(() => rm(...args)))

    const cleared = store.clear()
    const { id } = await store.capture(agent(() => ok(doc({ html: '<!DOCTYPE html><html><head></head><body><p>Hello, Grace Hopper</p></body></html>' }))), { context: {} })

    await store.settle(id)
    finishRemoving()
    await cleared

    expect((await read(id))?.html).toContain('Grace Hopper')
  })

  it.skipIf(process.platform === 'win32')('stores snapshots where only this user can read them', async () => {
    vi.spyOn(os, 'tmpdir').mockReturnValue(dir)
    store = new RemoteSnapshotStore()

    await store.settle((await store.capture(agent(() => ok(doc())), { context: {} })).id)

    const [folder] = await fs.promises.readdir(dir)
    const [file] = (await fs.promises.readdir(path.join(dir, folder), { recursive: true })).filter((name) => name.endsWith('.json.gz'))
    const mode = (file: string) => (fs.statSync(file).mode & 0o777).toString(8)

    expect(folder).toMatch(new RegExp(`^cypress-snapshots-${process.pid}-`))
    expect(mode(path.join(dir, folder))).toEqual('700')
    expect(mode(path.join(dir, folder, file))).toEqual('600')
    await store.clear()
  })

  it('lets the other exit listeners run when it cannot remove its folder at exit', async () => {
    const once = vi.spyOn(process, 'once').mockReturnValue(process)
    const { id } = await store.capture(agent(() => ok(doc())), { context: {} })

    await store.settle(id)
    vi.spyOn(fs, 'rmSync').mockImplementation(() => {
      throw Object.assign(new Error('EBUSY: resource busy or locked, rmdir'), { code: 'EBUSY' })
    })

    const [, onExit] = once.mock.calls.find(([event]) => event === 'exit') ?? []

    expect(onExit).toBeTypeOf('function')
    expect(() => onExit?.()).not.toThrow()
  })

  it('removes the folders of processes that have exited', async () => {
    const exited = spawnSync(process.execPath, ['-e', '']).pid
    const folders = [`cypress-snapshots-${exited}-Ab12Cd`, `cypress-snapshots-${process.pid}-Ef34Gh`, `cypress-snapshots-${process.ppid}-Ij56Kl`, 'cypress-snapshots-unrelated']

    await Promise.all(folders.map((folder) => fs.promises.mkdir(path.join(dir, folder))))
    await removeAbandonedFolders(dir)

    expect((await fs.promises.readdir(dir)).sort()).toEqual(folders.slice(1).sort())
  })

  it('answers undefined for a snapshot whose file was removed while it was being read', async () => {
    const { id } = await store.capture(agent(() => ok(doc())), { context: {} })

    await store.settle(id)
    await Promise.all((await storedFiles()).map((file) => fs.promises.rm(path.join(dir, file))))

    expect(await store.getCompressed(id)).toBeUndefined()
  })

  it('answers undefined for an id it never gave', async () => {
    expect(await store.getCompressed('6f1f0f4e-1c9b-4b1e-9a43-2d3f5c7e8a90')).toBeUndefined()
  })
})
