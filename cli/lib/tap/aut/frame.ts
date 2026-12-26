import Debug from 'debug'
import type CRI from 'chrome-remote-interface'

import { resolveSession } from '../../cypress-sessions'
import { withTapConnection, validateExecResult } from '../tap-connection'
import type { TapConnection } from '../tap-connection'
import { renderOutcome, renderTapFailure } from '../output'
import type { TapCliOptions } from '../types'
import { readRunState } from '../session-results'
import { isAmbiguousResult } from '../render/ambiguous'
import type { TapNativeResults } from '../render'
import { TAP_EXEC_METHOD, TapError, InvalidValueTapError, SpecInProgressTapError } from '@packages/cypress-sessions'

const debug = Debug('cypress:cli:tap')

// The app names the AUT iframe deterministically (packages/app/src/runner/
// aut-iframe.ts): its name is `Your project: '<name>'`. That prefix is how we
// pick it out of the runner page's frame tree — distinct from the snapshot
// double-buffer frames (`AUT Snapshot - N`) and the spec bridge (`Your Spec`).
const AUT_FRAME_NAME_PREFIX = 'Your project:'

// The experimental driver draws a snapshot in this frame over the AUT, which
// keeps the live page underneath, rather than writing it into the AUT frame.
const REMOTE_SNAPSHOT_FRAME_NAME_PREFIX = 'AUT Snapshot - remote:'

// Three readers reject a malformed selector (the match counter, the DOM reader, and
// the single-node lookup), and the app-side `resolve-selector` reports the same
// condition over the wire — they must all say it the same way.
export const invalidSelectorError = (selector: string): TapError => {
  return new InvalidValueTapError('--selector', 'a valid CSS selector', selector)
}

export interface AutFrame {
  /** CDP frameId — scopes `Accessibility.getFullAXTree` and `Page.createIsolatedWorld`. */
  frameId: string
}

interface FrameNode {
  frame: { id: string, name?: string, url?: string }
  childFrames?: FrameNode[]
}

const findFrame = (node: FrameNode, namePrefix: string): { id: string, url: string } | undefined => {
  if ((node.frame.name ?? '').startsWith(namePrefix)) {
    return { id: node.frame.id, url: node.frame.url ?? '' }
  }

  for (const child of node.childFrames ?? []) {
    const found = findFrame(child, namePrefix)

    if (found) {
      return found
    }
  }

  return undefined
}

// The app hides the snapshot frame with `visibility` whenever it isn't showing one
const isFrameVisible = async (client: CRI.Client, sessionId: string, frameId: string): Promise<boolean> => {
  const { backendNodeId } = await client.DOM.getFrameOwner({ frameId }, sessionId)
  const { object } = await client.DOM.resolveNode({ backendNodeId }, sessionId)

  if (!object.objectId) {
    return false
  }

  try {
    const { result } = await client.Runtime.callFunctionOn({
      objectId: object.objectId,
      functionDeclaration: 'function () { return getComputedStyle(this).visibility === \'visible\' }',
      returnByValue: true,
    }, sessionId)

    return result.value === true
  } finally {
    await client.Runtime.releaseObject({ objectId: object.objectId }, sessionId).catch(() => {})
  }
}

/**
 * Locates the frame showing the app under test: the experimental driver's
 * snapshot frame while it shows a snapshot, otherwise the AUT frame. Verified
 * empirically: both are same-process child frames of the runner-page target, so
 * one attached connection reaches them — no separate target attach.
 */
export const resolveAutFrame = async (client: CRI.Client, sessionId: string): Promise<AutFrame> => {
  await client.Page.enable({}, sessionId)

  // getFrameTree takes no params, so its typed signature is (sessionId?); CRI
  // routes the string arg to sessionId by type, not position.
  const { frameTree } = await client.Page.getFrameTree(sessionId)
  const found = findFrame(frameTree, AUT_FRAME_NAME_PREFIX)

  if (!found) {
    throw new TapError('NO_AUT')
  }

  const snapshot = findFrame(frameTree, REMOTE_SNAPSHOT_FRAME_NAME_PREFIX)

  const showsSnapshot = snapshot && await isFrameVisible(client, sessionId, snapshot.id).catch((err) => {
    // the frame can be removed or navigated after the frame tree was read
    debug('could not check the snapshot frame %o: %s', snapshot, err)

    return false
  })

  if (snapshot && showsSnapshot) {
    debug('resolved snapshot frame %o', snapshot)

    return { frameId: snapshot.id }
  }

  debug('resolved AUT frame %o', found)

  return { frameId: found.id }
}

/**
 * Gates the AUT-frame reads on the same run lifecycle `status` reports. The
 * frame is only worth reading once a spec has settled: while a spec is running
 * the app is in flux — commands are still executing, snapshots are swapping,
 * the page may still be navigating — so a read captures a transient page; and
 * short of a verdict, with no run of its own to read, the resolved frame is the
 * runner shell or the run this one displaces. Both are rejected with typed
 * errors a poller can branch on, mirroring the `status` lifecycle contract
 * (wait until `passed`/`failed`).
 */
export const assertFrameReadable = async (connection: TapConnection): Promise<void> => {
  const outcome = validateExecResult(await connection.call(TAP_EXEC_METHOD, ['run-state', {}, {}]))

  if ('error' in outcome) {
    // The session already named the condition; re-raise it as ours so it renders
    // through the one path rather than being reported as a frame read failure.
    throw TapError.fromPayload(outcome.error)
  }

  const { state, spec } = readRunState(outcome.result).runState

  if (state === 'running') {
    throw new SpecInProgressTapError(spec)
  }

  if (state !== 'passed' && state !== 'failed') {
    throw new TapError('SPEC_NOT_STARTED')
  }
}

/**
 * Shared flow for the AUT-frame commands: resolve a running session, open a
 * tap connection, gate on the run lifecycle, locate the AUT frame, run `read`, and
 * render the result. Every failure along the way — the read's own, the run-state
 * gate's, discovery's, transport's — is a `TapError`, so one catch renders them
 * all the way the schema commands render theirs.
 */
export const withResolvedAutFrame = async <C extends 'dom' | 'aria' | 'inspect'>(
  options: TapCliOptions,
  read: (connection: TapConnection, frame: AutFrame) => Promise<TapNativeResults[C]>,
  command: C,
): Promise<number> => {
  try {
    const selection = await resolveSession({ session: options.session, cwd: process.cwd() })

    return await withTapConnection(selection.session, async (connection) => {
      await assertFrameReadable(connection)

      const frame = await resolveAutFrame(connection.client, connection.sessionId)

      const result = await read(connection, frame)

      renderOutcome(command, result, options.json)

      // The ambiguity answer is still a result — it names the matches to
      // choose between, so it prints on stdout like any other. But it is not
      // the read that was asked for, and the exit code has to say so.
      return isAmbiguousResult(result) ? 1 : 0
    }, options.timeout)
  } catch (err: any) {
    return await renderTapFailure(err)
  }
}
