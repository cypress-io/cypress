export const AUT_FRAME_NAME_IDENTIFIER = 'Your project:'

// window.name of the runner's own iframes. The automation layer looks for the AUT among top's
// child frames, so every frame the runner owns other than the AUT has to be identifiable.
export const REPORTER_FRAME_NAME = 'Cypress Reporter'

export const AUT_SNAPSHOT_FRAME_NAME_IDENTIFIER = 'AUT Snapshot'

export const SPEC_FRAME_NAME_IDENTIFIER = 'Your Spec'

export const SPEC_BRIDGE_FRAME_NAME_IDENTIFIER = 'Spec Bridge'

export const RUNNER_FRAME_NAME_IDENTIFIERS = [
  REPORTER_FRAME_NAME,
  AUT_SNAPSHOT_FRAME_NAME_IDENTIFIER,
  SPEC_FRAME_NAME_IDENTIFIER,
  SPEC_BRIDGE_FRAME_NAME_IDENTIFIER,
]

/**
 * Whether a frame name belongs to one of the runner's own iframes, excluding the AUT. An
 * unnamed frame is not treated as the runner's — the AUT is the one frame whose name is out
 * of our control, so it can show up unnamed.
 */
export const isRunnerFrameName = (name?: string) => {
  return !!name && RUNNER_FRAME_NAME_IDENTIFIERS.some((identifier) => name.startsWith(identifier))
}

// the experimental driver's main-world AUT script exposes its controls here, for the driver to call over the automation protocol
export const REMOTE_AUT_API = '__cypressRemoteAut'

// what the experimental driver's AUT script dispatches on an element in the page when it gets an open
// shadow root, which no mutation reports, for the agent's snapshots
export const REMOTE_SHADOW_ATTACHED_EVENT = '__cypressShadowAttached'

// what it dispatches on a form field in the page when a script sets its value, checked state or
// selection, which fires no `input` event
export const REMOTE_FIELD_SET_EVENT = '__cypressFieldSet'

// the name of the error a serialized callback throws when it reaches for `cy`, which doesn't exist in the AUT
export const CY_IN_AUT_ERROR_NAME = 'CypressCyInAutError'

export interface RemoteAutScriptConfig {
  // the origin the proxy treats as top: an AUT on any other origin gets simulated top-level cookies
  primaryOrigin: string
  namespace: string
}

export interface RemoteAutScriptSettings extends RemoteAutScriptConfig {
  // set for a browser whose protocol can't report the AUT's uncaught errors faithfully
  reportErrors: boolean
}
