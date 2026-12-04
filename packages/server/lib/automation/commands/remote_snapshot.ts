import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { promisify } from 'util'
import zlib from 'zlib'
import Debug from 'debug'
import type { RemoteAgentFrameOwner, RemoteSnapshotDocument, RemoteSnapshotFrame, RemoteSnapshotRequest, RemoteSnapshotResult } from '@packages/types'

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

export class RemoteSnapshotStore {
  // content hash -> file, so identical snapshots share one
  private blobs = new Map<string, { file: string, bytes: number }>()
  // random id -> content hash, so an id says nothing about a page's content
  private ids = new Map<string, string>()
  private storedBytes = 0
  private created = false

  constructor (private dir = path.join(os.tmpdir(), 'cypress-snapshots', `${process.pid}-${crypto.randomUUID()}`)) {}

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

    return { id: await this.put(JSON.stringify(document)) }
  }

  private async put (json: string) {
    const hash = crypto.createHash('sha256').update(json).digest('hex')

    if (!this.blobs.has(hash)) {
      const compressed = await gzip(json)
      const file = path.join(this.dir, `${hash}.json.gz`)

      if (!this.created) {
        this.created = true
        // eslint-disable-next-line no-restricted-syntax -- an exit handler can't wait for async work
        process.once('exit', () => fs.rmSync(this.dir, { recursive: true, force: true }))
      }

      await fs.promises.mkdir(this.dir, { recursive: true })
      await fs.promises.writeFile(file, compressed)
      this.blobs.set(hash, { file, bytes: compressed.length })
      this.storedBytes += compressed.length
      await this.evict(hash)
    }

    const id = crypto.randomUUID()

    this.ids.set(id, hash)

    return id
  }

  // Maps iterate in insertion order, so the first blobs are the oldest
  private async evict (keep: string) {
    for (const [hash, blob] of this.blobs) {
      if (this.storedBytes <= MAX_STORED_BYTES || hash === keep) {
        break
      }

      this.blobs.delete(hash)
      this.storedBytes -= blob.bytes
      await fs.promises.rm(blob.file, { force: true })
    }
  }

  // the gzipped JSON of a snapshot, or undefined when it was never stored or has been evicted
  async getCompressed (id: string): Promise<Buffer | undefined> {
    const hash = this.ids.get(id)
    const blob = hash && this.blobs.get(hash)

    return blob ? fs.promises.readFile(blob.file) : undefined
  }

  async clear () {
    this.ids.clear()
    this.blobs.clear()
    this.storedBytes = 0
    await fs.promises.rm(this.dir, { recursive: true, force: true })
  }
}

export const remoteSnapshots = new RemoteSnapshotStore()
