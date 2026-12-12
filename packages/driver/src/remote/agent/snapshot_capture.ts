// What a frame gets in place of the agent when the server only needs to snapshot it, which is
// most iframes a test never acts in. It answers snapshot calls and the frame hops between them.
import { SNAPSHOT_GLOBAL, captureCanvases, captureForServer, isSnapshotFrameSteps, serializeCapture, snapshotFrameOwner } from './snapshot'

const SNAPSHOT_METHODS = ['snapshot', 'snapshotSerialize', 'snapshotCanvases']

const answer = (method: string, capture: string, mark?: string, known?: string[]) => {
  if (method === 'snapshot') {
    return captureForServer(capture, undefined, mark)
  }

  return method === 'snapshotSerialize' ? serializeCapture(capture, known) : captureCanvases(capture)
}

const call = async (method: string, context: unknown, args: { capture?: string, steps?: unknown[], mark?: string, known?: string[] } = {}) => {
  const { capture = '' } = args

  if (!SNAPSHOT_METHODS.includes(method) || args.steps?.length) {
    return { ok: false, error: { name: 'Error', message: `The snapshot script can't run '${method}'${args.steps?.length ? ' with steps' : ''}.`, retry: false } }
  }

  try {
    return { ok: true, value: await answer(method, capture, args.mark, args.known) }
  } catch (err) {
    return { ok: false, error: { name: 'Error', message: err instanceof Error ? err.message : String(err), retry: false } }
  }
}

const frameOwner = (steps: unknown[]) => {
  return isSnapshotFrameSteps(steps) ? snapshotFrameOwner(steps) : 'the snapshot script only finds iframes a snapshot found'
}

Reflect.set(window, SNAPSHOT_GLOBAL, { call, frameOwner })
