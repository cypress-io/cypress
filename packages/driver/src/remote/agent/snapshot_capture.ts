// What a frame gets in place of the agent when the server only needs to snapshot it, which is
// most iframes a test never acts in. It answers snapshot calls and the frame hops between them.
import { SNAPSHOT_GLOBAL, captureCanvases, captureForServer, isSnapshotFrameSteps, snapshotFrameOwner } from './snapshot'

const call = async (method: string, context: unknown, args: { capture?: string, steps?: unknown[], mark?: string } = {}) => {
  const { capture = '' } = args

  if ((method !== 'snapshot' && method !== 'snapshotCanvases') || args.steps?.length) {
    return { ok: false, error: { name: 'Error', message: `The snapshot script can't run '${method}'${args.steps?.length ? ' with steps' : ''}.`, retry: false } }
  }

  try {
    return { ok: true, value: method === 'snapshot' ? captureForServer(capture, undefined, args.mark) : await captureCanvases(capture) }
  } catch (err) {
    return { ok: false, error: { name: 'Error', message: err instanceof Error ? err.message : String(err), retry: false } }
  }
}

const frameOwner = (steps: unknown[]) => {
  return isSnapshotFrameSteps(steps) ? snapshotFrameOwner(steps) : 'the snapshot script only finds iframes a snapshot found'
}

Reflect.set(window, SNAPSHOT_GLOBAL, { call, frameOwner })
