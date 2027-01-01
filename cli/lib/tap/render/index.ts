import type { TapCommandName, TapNativeCommandName } from '@packages/cypress-sessions'
import type { TapRunResult } from '../commands/run'
import type { TapSessionSummary } from '../commands/sessions'
import type { TapSpecEntry } from '../commands/specs'
import type { TapStatus } from '../types'
import type { FrameDomResult } from '../commands/dom'
import type { FrameAriaResult } from '../commands/aria'
import type { FrameInspectResult } from '../commands/inspect'
import type { FrameAmbiguousResult } from '../aut/single-match'
import { isCommandResult, isPinResult, isReporterSpecView, isReporterView } from '../session-results'
import { isAmbiguousResult, renderAmbiguousHuman } from './ambiguous'
import { renderReporterHuman, renderReporterSpecHuman } from './reporter'
import { renderRunHuman } from './run'
import { renderSessionsHuman } from './sessions'
import { renderSpecsHuman } from './specs'
import { renderStatusHuman } from './status'
import { renderDomHuman } from './dom'
import { renderAriaHuman } from './aria'
import { renderInspectHuman } from './inspect'
import { renderPinHuman } from './pin'
import { renderCommandHuman } from './command'

/**
 * The CLI-side rendering half of a command the session runs. A command that
 * declares `renderHuman` prints that rendering by default; `--json` bypasses it
 * for the raw result. Commands without one keep printing JSON. The result comes
 * from the session, so a renderer checks its shape first; `options` are the
 * command's invoked options, for a command whose result shape depends on them.
 * Returning undefined declines the rendering, for the invoked options or for a
 * result of another shape, printing the raw JSON as if `--json` had been passed.
 */
export interface TapCommandRendering {
  renderHuman: (result: unknown, options: Record<string, string>) => string | undefined
}

const renderings: Partial<Record<string, TapCommandRendering>> = {
  reporter: {
    renderHuman: (result) => {
      // Only the no-test spec overview carries `stats`; the single-test view never does.
      if (isReporterSpecView(result)) {
        return renderReporterSpecHuman(result)
      }

      return isReporterView(result) ? renderReporterHuman(result) : undefined
    },
  },
  command: {
    renderHuman: (result, options) => {
      return isCommandResult(result) ? renderCommandHuman(result, { depth: options.depth }) : undefined
    },
  },
  pin: { renderHuman: (result) => isPinResult(result) ? renderPinHuman(result) : undefined },
} satisfies Partial<Record<TapCommandName, TapCommandRendering>>

export const renderingFor = (command: string): TapCommandRendering | undefined => renderings[command]

/** What each CLI-native command prints, keyed by its name. */
export interface TapNativeResults {
  sessions: TapSessionSummary[]
  status: TapStatus
  specs: TapSpecEntry[]
  run: TapRunResult
  dom: FrameDomResult | FrameAmbiguousResult
  aria: FrameAriaResult | FrameAmbiguousResult
  inspect: FrameInspectResult | FrameAmbiguousResult
}

// The selector-taking AUT reads answer an ambiguous selector in place of the
// read they were asked for, so each one renders that answer instead of its own.
const orAmbiguous = <T extends object>(render: (result: T) => string) => {
  return (result: T | FrameAmbiguousResult): string => {
    return isAmbiguousResult(result) ? renderAmbiguousHuman(result) : render(result)
  }
}

export const nativeRenderings: { [C in TapNativeCommandName]: (result: TapNativeResults[C]) => string } = {
  sessions: renderSessionsHuman,
  status: renderStatusHuman,
  specs: renderSpecsHuman,
  run: renderRunHuman,
  dom: orAmbiguous(renderDomHuman),
  aria: orAmbiguous(renderAriaHuman),
  inspect: orAmbiguous(renderInspectHuman),
}
