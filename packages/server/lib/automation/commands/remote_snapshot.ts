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

const PREVIOUS_CAPTURE_WAIT_MS = 5000

// collecting canvases waits on the page, which an alert can hold up indefinitely
const CANVAS_WAIT_MS = 10000

const callAgent = async (automate: Automate, request: { method: string, context: unknown, args: unknown, frames: RemoteAgentFrameOwner[] }) => {
  const reply = await automate('remote:agent', request)

  if (!reply?.ok) {
    throw new Error(reply?.error?.message ?? `the agent gave no answer to '${request.method}'`)
  }

  return reply.value
}

interface CaptureArgs {
  capture: string
  steps?: unknown[]
  mark?: string
}

// the canvases one agent call captured, and the frames that reach its frame again to collect them
interface CanvasCapture {
  frames: RemoteAgentFrameOwner[]
  states: RemoteSnapshotElementState[]
}

const snapshotFrameOwner = (capture: string, index: number): RemoteAgentFrameOwner => ({ steps: [{ type: 'snapshotFrame', capture, index }], selector: 'iframe' })

// Captures a document, then the documents of the iframes it couldn't read itself, hopping into each
// as the agent's frame calls do.
const captureTree = async (automate: Automate, context: unknown, args: CaptureArgs, frames: RemoteAgentFrameOwner[], canvases: CanvasCapture[]): Promise<RemoteSnapshotDocument> => {
  const document: RemoteSnapshotDocument = await callAgent(automate, { method: 'snapshot', context, args, frames })
  const states: RemoteSnapshotElementState[] = []

  // before the remote frames are filled in, so these are only this call's
  forEachElementState(document, (state) => {
    if (state.canvasEncoding !== undefined) {
      states.push(state)
    }
  })

  if (states.length) {
    canvases.push({ frames, states })
  }

  await captureRemoteFrames(automate, context, args, frames, document, canvases)

  return document
}

// The remote frames of a capture include those inside the same-origin frames it read itself, and
// all of them are hopped to from the frame that took it
const captureRemoteFrames = async (automate: Automate, context: unknown, { capture, mark }: CaptureArgs, frames: RemoteAgentFrameOwner[], document: RemoteSnapshotDocument, canvases: CanvasCapture[]): Promise<void> => {
  await Promise.all(Object.entries(document.frames).map(async ([position, frame]) => {
    if (frame.kind === 'document') {
      return captureRemoteFrames(automate, context, { capture, mark }, frames, frame.document, canvases)
    }

    if (frame.kind !== 'remote') {
      return
    }

    let replacement: RemoteSnapshotFrame

    try {
      replacement = { kind: 'document', document: await captureTree(automate, context, { capture, mark }, [...frames, snapshotFrameOwner(capture, frame.index)], canvases) }
    } catch (err) {
      debug('could not capture iframe at position %s: %s', position, err)
      replacement = { kind: 'missing', reason: err instanceof Error ? err.message : String(err) }
    }

    document.frames[Number(position)] = replacement
  }))
}

// each canvas's PNG data URL, collected from the frames that captured them
const collectCanvases = async (automate: Automate, context: unknown, capture: string, canvases: CanvasCapture[]) => {
  const dataUrls = new Map<RemoteSnapshotElementState, string>()

  await Promise.all(canvases.map(async ({ frames, states }) => {
    let timer: NodeJS.Timeout | undefined
    let encoded: unknown

    try {
      encoded = await Promise.race([
        callAgent(automate, { method: 'snapshotCanvases', context, args: { capture }, frames }),
        new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(new Error(`timed out after ${CANVAS_WAIT_MS}ms`)), CANVAS_WAIT_MS)
        }),
      ])
    } catch (err) {
      // the page navigated or closed since the capture
      debug('could not collect canvases, so they show as broken images: %s', err)
    } finally {
      clearTimeout(timer)
    }

    states.forEach((state) => {
      const dataUrl = Array.isArray(encoded) && state.canvasEncoding !== undefined ? encoded[state.canvasEncoding] : undefined

      delete state.canvasEncoding

      if (typeof dataUrl === 'string') {
        dataUrls.set(state, dataUrl)
      }
    })
  }))

  return dataUrls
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

const FOLDER_PREFIX = 'cypress-snapshots-'

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0)

    return true
  } catch (err) {
    // another user's process
    return err?.code === 'EPERM'
  }
}

// A process killed before its exit handler ran leaves its folder, named for its pid, which a later
// process removes once that pid has exited.
export const removeAbandonedFolders = async (parent = os.tmpdir()) => {
  const entries = await fs.promises.readdir(parent)

  await Promise.all(entries.map(async (entry) => {
    const pid = Number(/^cypress-snapshots-(\d+)-/.exec(entry)?.[1])

    if (!pid || pid === process.pid || isRunning(pid)) {
      return
    }

    await fs.promises.rm(path.join(parent, entry), { recursive: true, force: true }).catch((err) => {
      debug('could not remove abandoned snapshot folder %s: %s', entry, err)
    })
  }))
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
  // a snapshot's content hash -> the content hashes of the canvas images it shows
  private shows = new Map<string, string[]>()
  // writes still running, so two of the same content store it once
  private writing = new Map<string, Promise<void>>()
  // snapshots read from the page but not yet stored
  private pending = new Map<string, Promise<void>>()
  // blobs a capture still storing uses, by how many such captures use each
  private held = new Map<string, number>()
  private cleared = 0
  private written = 0
  private storedBytes = 0
  private folder: Promise<string> | undefined
  // a capture's mark is held in the frame until its capture takes it, so captures don't read the
  // page at once
  private capturing: Promise<unknown> = Promise.resolve()

  constructor (private dir?: string, private maxBytes = MAX_STORED_BYTES) {}

  // readable only by this user, since a snapshot holds what the page showed
  private getFolder () {
    this.folder ??= this.createFolder().catch((err) => {
      this.folder = undefined
      throw err
    })

    return this.folder
  }

  private async createFolder () {
    let folder = this.dir

    if (folder) {
      await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 })
    } else {
      folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), `${FOLDER_PREFIX}${process.pid}-`))
      removeAbandonedFolders().catch((err) => debug('could not look for abandoned snapshot folders: %s', err))
    }

    const created = folder

    process.once('exit', () => {
      // a throw here would skip every later exit listener; the next run removes what is left
      try {
        // eslint-disable-next-line no-restricted-syntax -- an exit handler can't wait for async work
        fs.rmSync(created, { recursive: true, force: true })
      } catch (err) {
        debug('could not remove %s: %s', created, err)
      }
    })

    return folder
  }

  // each clear writes into a new folder, so removing the old one never removes a newer snapshot
  private async getGeneration (cleared: number) {
    return path.join(await this.getFolder(), String(cleared))
  }

  capture (automate: Automate, request: RemoteSnapshotRequest): Promise<RemoteSnapshotResult> {
    // agent calls have no timeout, so one stuck behind a page's alert would hold up every later capture
    let timer: NodeJS.Timeout | undefined
    const previous = Promise.race([this.capturing, new Promise((resolve) => {
      timer = setTimeout(resolve, PREVIOUS_CAPTURE_WAIT_MS)
    })]).finally(() => clearTimeout(timer))
    const captured = previous.then(() => this.captureNow(automate, request))

    this.capturing = captured.catch(() => {})

    return captured
  }

  // Answers once the page is read, so the test goes on while the canvases are encoded and the
  // snapshot is stored. Reading the snapshot waits for that.
  private async captureNow (automate: Automate, { context, highlight }: RemoteSnapshotRequest): Promise<RemoteSnapshotResult> {
    const capture = crypto.randomUUID()
    let args: CaptureArgs = { capture }

    if (highlight?.frames.length) {
      // the subject is in an iframe, which the tree reaches by a different path than the test did
      const mark = crypto.randomUUID()

      try {
        await callAgent(automate, { method: 'snapshotMark', context, args: { steps: highlight.steps, mark }, frames: highlight.frames })
        args = { capture, mark }
      } catch (err) {
        debug('could not mark the subject, so the snapshot has no highlight: %s', err)
      }
    } else if (highlight) {
      args = { capture, steps: highlight.steps }
    }

    const canvases: CanvasCapture[] = []
    const document = await captureTree(automate, context, args, [], canvases)
    const id = crypto.randomUUID()
    const cleared = this.cleared
    const holds: string[] = []
    const stored = this.store(automate, context, capture, document, canvases, holds).then((hash) => {
      if (hash && cleared === this.cleared) {
        this.ids.set(id, hash)
      }
    })
    .catch((err) => debug('could not store snapshot %s: %s', id, err))
    .finally(() => {
      this.pending.delete(id)
      holds.forEach((hash) => this.release(hash))
    })

    this.pending.set(id, stored)

    return { id }
  }

  private async store (automate: Automate, context: unknown, capture: string, document: RemoteSnapshotDocument, canvases: CanvasCapture[], holds: string[]) {
    const cleared = this.cleared
    const dataUrls = await collectCanvases(automate, context, capture, canvases)

    if (cleared !== this.cleared) {
      return undefined
    }

    const images = await this.storeCanvases(dataUrls, cleared, holds)

    if (cleared !== this.cleared) {
      return undefined
    }

    const hash = await this.write(JSON.stringify(document), 'snapshot', 'json.gz', cleared, holds, (json) => gzip(json))

    if (cleared !== this.cleared) {
      return undefined
    }

    // an image stays newer than every snapshot that shows it, so eviction drops those snapshots first
    images.forEach((imageHash) => this.touch(imageHash))
    this.shows.set(hash, images)

    await this.evict(hash)

    return hash
  }

  // stores each canvas's PNG apart from the snapshot, which keeps only its id in `canvasImage`
  private async storeCanvases (dataUrls: Map<RemoteSnapshotElementState, string>, cleared: number, holds: string[]) {
    const hashes = await Promise.all([...dataUrls].map(async ([state, dataUrl]) => {
      // a canvas with no pixels gives `data:,`
      if (!PNG_DATA_URL.test(dataUrl)) {
        return undefined
      }

      const png = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
      const hash = await this.write(png, 'image', 'png', cleared, holds, async (bytes) => bytes)

      if (cleared !== this.cleared) {
        return undefined
      }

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

  private async write<T extends string | Buffer> (content: T, kind: StoredBlob['kind'], extension: string, cleared: number, holds: string[], encode: (content: T) => Promise<Buffer>) {
    const hash = crypto.createHash('sha256').update(content).digest('hex')

    holds.push(hash)
    this.held.set(hash, (this.held.get(hash) ?? 0) + 1)

    if (this.blobs.has(hash)) {
      this.touch(hash)
    } else {
      let writing = this.writing.get(hash)

      if (!writing) {
        const started: Promise<void> = this.storeBlob(hash, kind, `${hash}.${extension}`, cleared, () => encode(content)).finally(() => {
          // a clear may have let a newer write of the same content start
          if (this.writing.get(hash) === started) {
            this.writing.delete(hash)
          }
        })

        writing = started
        this.writing.set(hash, writing)
      }

      await writing
    }

    return hash
  }

  private async storeBlob (hash: string, kind: StoredBlob['kind'], name: string, cleared: number, encode: () => Promise<Buffer>) {
    const encoded = await encode()
    // unique, so removing a stale or evicted file never removes a newer write of the same content
    const generation = await this.getGeneration(cleared)
    const file = path.join(generation, `${this.written++}-${name}`)

    await fs.promises.mkdir(generation, { recursive: true, mode: 0o700 })
    await fs.promises.writeFile(file, encoded, { mode: 0o600 })

    // a snapshot of an earlier spec that finished storing after the store was cleared
    if (cleared !== this.cleared) {
      await fs.promises.rm(generation, { recursive: true, force: true })

      return
    }

    this.blobs.set(hash, { file, bytes: encoded.length, kind })
    this.storedBytes += encoded.length
  }

  private release (hash: string) {
    const count = this.held.get(hash) ?? 0

    if (count > 1) {
      this.held.set(hash, count - 1)
    } else {
      this.held.delete(hash)
    }
  }

  // makes a blob the newest, since Maps iterate in insertion order
  private touch (hash: string) {
    const blob = this.blobs.get(hash)

    if (blob) {
      this.blobs.delete(hash)
      this.blobs.set(hash, blob)
    }
  }

  private newId (hash: string) {
    const id = crypto.randomUUID()

    this.ids.set(id, hash)

    return id
  }

  // the first blobs are the oldest, and the snapshot to keep is newer than all but its images
  private async evict (keep: string) {
    for (const [hash, blob] of this.blobs) {
      if (this.storedBytes <= this.maxBytes || hash === keep) {
        break
      }

      if (this.held.has(hash)) {
        continue
      }

      this.blobs.delete(hash)
      this.imageIds.delete(hash)
      this.shows.delete(hash)
      this.storedBytes -= blob.bytes
      await fs.promises.rm(blob.file, { force: true })
    }
  }

  // Forgets snapshots the runner can no longer show, and removes their files and canvas images
  // unless another snapshot uses them.
  async delete (ids: string[]) {
    // a snapshot still storing gets its id only once stored; any other capture storing holds the
    // files it uses, and nothing awaits from here to the maps' last change
    await Promise.all(ids.map((id) => this.pending.get(id)))

    const deleted = new Set(ids.flatMap((id) => {
      const hash = this.ids.get(id)

      this.ids.delete(id)

      return hash ? [hash] : []
    }))
    const kept = new Set([...this.ids.values()].filter((hash) => this.blobs.get(hash)?.kind === 'snapshot').concat([...this.held.keys()]))
    const shown = new Set([...kept].flatMap((hash) => [hash, ...this.shows.get(hash) ?? []]))
    const unused = [...deleted].filter((hash) => !kept.has(hash))
    const images = unused.flatMap((hash) => this.shows.get(hash) ?? []).filter((hash) => !shown.has(hash))
    const files = [...new Set([...unused, ...images])].flatMap((hash) => {
      const blob = this.blobs.get(hash)

      if (!blob) {
        return []
      }

      this.blobs.delete(hash)
      this.shows.delete(hash)
      this.storedBytes -= blob.bytes

      const imageId = this.imageIds.get(hash)

      if (imageId) {
        this.imageIds.delete(hash)
        this.ids.delete(imageId)
      }

      return [blob.file]
    })

    await Promise.all(files.map((file) => fs.promises.rm(file, { force: true })))
  }

  private async read (id: string, kind: StoredBlob['kind']) {
    const hash = this.ids.get(id)
    const blob = hash && this.blobs.get(hash)

    if (!blob || blob.kind !== kind) {
      return undefined
    }

    try {
      return await fs.promises.readFile(blob.file)
    } catch (err) {
      // evicted or cleared while being read
      if (err?.code === 'ENOENT') {
        return undefined
      }

      throw err
    }
  }

  // waits until a snapshot read from the page has been stored, or has failed to be
  async settle (id: string) {
    await this.pending.get(id)
  }

  // the gzipped JSON of a snapshot, or undefined when it was never stored or has been evicted
  async getCompressed (id: string): Promise<Buffer | undefined> {
    await this.settle(id)

    return this.read(id, 'snapshot')
  }

  // the PNG of a snapshot's canvas, by its `canvasImage` id
  getImage (id: string): Promise<Buffer | undefined> {
    return this.read(id, 'image')
  }

  async clear () {
    const cleared = this.cleared

    this.cleared++
    this.pending.clear()
    this.writing.clear()
    this.ids.clear()
    this.blobs.clear()
    this.imageIds.clear()
    this.shows.clear()
    this.storedBytes = 0

    if (this.folder) {
      await fs.promises.rm(await this.getGeneration(cleared), { recursive: true, force: true })
    }
  }
}

export const remoteSnapshots = new RemoteSnapshotStore()
