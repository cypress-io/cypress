import type { TapStatus } from '../types'
import { color, countsLine, layout, startedAtLabel, stateBadge, titleLine } from './format'
import { sessionColumns } from './sessions'
import { pinnedBlock } from './pinned'

// The lifecycle phase's dot and tint: a filled green/red check for a finished
// run, indigo while running, a muted ring for the pre-run "coming up" stages.
const PHASE: Partial<Record<string, { icon: string, tint: (text: string) => string }>> = {
  passed: { icon: stateBadge.passed.icon, tint: color.pass },
  failed: { icon: stateBadge.failed.icon, tint: color.fail },
  error: { icon: color.fail('●'), tint: color.fail },
  running: { icon: color.pending('●'), tint: color.pending },
}

const phaseOf = (status: string) => PHASE[status] ?? { icon: color.muted('●'), tint: color.muted }

// Where the session is: the selected spec led by its phase icon and trailed by
// the run's start time, or — before a spec is selected — the phase on its own.
// The icon carries the phase over a spec, so the line doesn't also spell it out.
// A spec that failed to build never started, so its time is when it failed.
const phaseLine = (status: RunProgress): string => {
  const { icon, tint } = phaseOf(status.status)

  if (!status.spec) {
    return `${icon} ${tint(status.status)}`
  }

  const failedToBuild = !!status.error && !status.results

  return titleLine(icon, status.spec, status.startedAt ? startedAtLabel(status.startedAt, failedToBuild ? 'failed' : 'started') : undefined)
}

type RunProgress = Pick<TapStatus, 'status' | 'spec' | 'startedAt' | 'results' | 'error'>

// The selected spec's phase and, once it has run, its counts. `run --wait` reports
// a finished run with the same block, so the two read the same verdict the same way.
export const runProgressBlock = (progress: RunProgress): string[] => {
  return [phaseLine(progress), ...(progress.results ? [countsLine(progress.results)] : [])]
}

export const renderStatusHuman = (status: TapStatus): string => {
  const { pid, projectRoot } = status

  // Nothing to target — the phase is the whole answer.
  if (pid === undefined || projectRoot === undefined) {
    return phaseLine(status)
  }

  const session = {
    pid,
    projectRoot,
    testingType: status.testingType ?? null,
    browserName: status.browserName ?? null,
    browserAttached: status.browserAttached,
    pluginsError: status.pluginsError,
  }

  const blocks = [sessionColumns([session]), runProgressBlock(status)]

  // A spec that failed to build has no results to show, so the failure is the
  // only thing the run has to say.
  if (status.error) {
    blocks.push([color.fail(status.error)])
  }

  if (status.pluginsError) {
    blocks.push([color.warn(status.pluginsError)])
  }

  if (status.pinned) {
    blocks.push(pinnedBlock(status.pinned))
  }

  return layout(blocks)
}
