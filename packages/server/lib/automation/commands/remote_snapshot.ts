import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { promisify } from 'util'
import zlib from 'zlib'
import Debug from 'debug'
import type { RemoteAgentFrameOwner, RemoteSnapshotDocument, RemoteSnapshotElementState, RemoteSnapshotFrame, RemoteSnapshotRequest, RemoteSnapshotResult } from '@packages/types'

const debug = Debug('cypress:server:automation:remote_snapshot')

const gzip = promisify(zlib.gzip)

type Automate = (message: 'remote:agent', data: { method: string, context: unknown, args: unknown, frames: RemoteAgentFrameOwner[] }) => PromiseLike<any>

// past this, the oldest snapshots are dropped and show as unavailable in the command log
const MAX_STORED_BYTES = 512 * 1024 * 1024

const callAgent = async (automate: Automate, request: { method: string, context: unknown, args: unknown, frames: RemoteAgentFrameOwner[] }) => {
  const reply = await automate('remote:agent', request)

  if (!reply?.ok) {
    throw new Error(reply?.error?.message ?? `the agent gave no answer to '${request.method}'`)
  }

  return reply.value
}

const snapshotFrameOwner = (index: number): RemoteAgentFrameOwner => ({ steps: [{ type: 'snapshotFrame', index }], selector: 'iframe' })

// Captures a document, then the documents of the iframes it couldn't read itself, hopping into each
// as the agent's frame calls do.
const captureTree = async (automate: Automate, context: unknown, args: { steps?: unknown[], mark?: string }, frames: RemoteAgentFrameOwner[]): Promise<RemoteSnapshotDocument> => {
  const document: RemoteSnapshotDocument = await callAgent(automate, { method: 'snapshot', context, args, frames })

  await Promise.all(Object.entries(document.frames).map(async ([position, frame]) => {
    if (frame.kind !== 'remote') {
      return
    }

    let replacement: RemoteSnapshotFrame

    try {
      replacement = { kind: 'document', document: await captureTree(automate, context, { mark: args.mark }, [...frames, snapshotFrameOwner(frame.index)]) }
    } catch (err) {
      debug('could not capture iframe at position %s: %s', position, err)
      replacement = { kind: 'missing', reason: err instanceof Error ? err.message : String(err) }
    }

    document.frames[Number(position)] = replacement
  }))

  return document
}

const PNG_DATA_URL = /^data:image\/png;base64,/

const forEachElementState = (document: RemoteSnapshotDocument, visit: (state: RemoteSnapshotElementState) => void) => {
  Object.values(document.elements).forEach(visit)
  Object.values(document.frames).forEach((frame) => {
    if (frame.kind === 'document') {
      forEachElementState(frame.document, visit)
    }
  })
}

interface StoredBlob {
  file: string
  bytes: number
  kind: 'snapshot' | 'image'
}

export class RemoteSnapshotStore {
  // content hash -> file, so identical snapshots and canvas images share one
  private blobs = new Map<string, StoredBlob>()
  // random id -> content hash, so an id says nothing about a page's content
  private ids = new Map<string, string>()
  // an image keeps one id, so a page whose canvases didn't change gives the same JSON
  private imageIds = new Map<string, string>()
  private storedBytes = 0
  private created = false

  constructor (private dir = path.join(os.tmpdir(), 'cypress-snapshots', `${process.pid}-${crypto.randomUUID()}`), private maxBytes = MAX_STORED_BYTES) {}

  async capture (automate: Automate, { context, highlight }: RemoteSnapshotRequest): Promise<RemoteSnapshotResult> {
    let args: { steps?: unknown[], mark?: string } = {}

    if (highlight?.frames.length) {
      // the subject is in an iframe, which the tree reaches by a different path than the test did
      args = { mark: crypto.randomUUID() }
      await callAgent(automate, { method: 'snapshotMark', context, args: { steps: highlight.steps, mark: args.mark }, frames: highlight.frames })
    } else if (highlight) {
      args = { steps: highlight.steps }
    }

    const document = await captureTree(automate, context, args, [])
    const images = await this.storeCanvases(document)
    const hash = await this.write(JSON.stringify(document), 'snapshot', 'json.gz', (json) => gzip(json))

    // an image stays newer than every snapshot that shows it, so eviction drops those snapshots first
    images.forEach((imageHash) => {
      const blob = this.blobs.get(imageHash)

      if (blob) {
        this.blobs.delete(imageHash)
        this.blobs.set(imageHash, blob)
      }
    })

    await this.evict(hash)

    return { id: this.newId(hash) }
  }

  // stores each canvas's PNG apart from the snapshot, which keeps only its id in `canvasImage`
  private async storeCanvases (document: RemoteSnapshotDocument) {
    const states: RemoteSnapshotElementState[] = []

    forEachElementState(document, (state) => {
      if (state.canvas !== undefined) {
        states.push(state)
      }
    })

    const hashes = await Promise.all(states.map(async (state) => {
      const dataUrl = state.canvas ?? ''

      delete state.canvas

      // a canvas with no pixels gives `data:,`
      if (!PNG_DATA_URL.test(dataUrl)) {
        return undefined
      }

      const png = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
      const hash = await this.write(png, 'image', 'png', async (bytes) => bytes)
      let id = this.imageIds.get(hash)

      if (!id) {
        id = this.newId(hash)
        this.imageIds.set(hash, id)
      }

      state.canvasImage = id

      return hash
    }))

    return hashes.filter((hash): hash is string => hash !== undefined)
  }

  private async write<T extends string | Buffer> (content: T, kind: StoredBlob['kind'], extension: string, encode: (content: T) => Promise<Buffer>) {
    const hash = crypto.createHash('sha256').update(content).digest('hex')

    if (!this.blobs.has(hash)) {
      const encoded = await encode(content)
      const file = path.join(this.dir, `${hash}.${extension}`)

      if (!this.created) {
        this.created = true
        // eslint-disable-next-line no-restricted-syntax -- an exit handler can't wait for async work
        process.once('exit', () => fs.rmSync(this.dir, { recursive: true, force: true }))
      }

      await fs.promises.mkdir(this.dir, { recursive: true })
      await fs.promises.writeFile(file, encoded)
      this.blobs.set(hash, { file, bytes: encoded.length, kind })
      this.storedBytes += encoded.length
    }

    return hash
  }

  private newId (hash: string) {
    const id = crypto.randomUUID()

    this.ids.set(id, hash)

    return id
  }

  // Maps iterate in insertion order, so the first blobs are the oldest
  private async evict (keep: string) {
    for (const [hash, blob] of this.blobs) {
      if (this.storedBytes <= this.maxBytes || hash === keep) {
        break
      }

      this.blobs.delete(hash)
      this.imageIds.delete(hash)
      this.storedBytes -= blob.bytes
      await fs.promises.rm(blob.file, { force: true })
    }
  }

  private async read (id: string, kind: StoredBlob['kind']) {
    const hash = this.ids.get(id)
    const blob = hash && this.blobs.get(hash)

    return blob && blob.kind === kind ? fs.promises.readFile(blob.file) : undefined
  }

  // the gzipped JSON of a snapshot, or undefined when it was never stored or has been evicted
  getCompressed (id: string): Promise<Buffer | undefined> {
    return this.read(id, 'snapshot')
  }

  // the PNG of a snapshot's canvas, by its `canvasImage` id
  getImage (id: string): Promise<Buffer | undefined> {
    return this.read(id, 'image')
  }

  async clear () {
    this.ids.clear()
    this.blobs.clear()
    this.imageIds.clear()
    this.storedBytes = 0
    await fs.promises.rm(this.dir, { recursive: true, force: true })
  }
}

export const remoteSnapshots = new RemoteSnapshotStore()
