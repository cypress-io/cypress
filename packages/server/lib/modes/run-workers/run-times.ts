import _ from 'lodash'

/**
 * When the run started and ended, from its specs' earliest start and latest end. A crashed spec counts
 * as starting and ending when it crashed. Its duration is that span when specs ran side by side on
 * several workers, and otherwise the sum of the spec durations.
 */
export function runTimes (runs: any[], { concurrent }: { concurrent: boolean }) {
  const time = (date) => new Date(date).getTime()
  const startedTestsAt = _.minBy(runs.map((run) => run?.stats?.wallClockStartedAt).filter((date) => date != null), time)
  const endedTestsAt = _.maxBy(runs.map((run) => run?.stats?.wallClockEndedAt).filter((date) => date != null), time)
  const totalDuration = concurrent && startedTestsAt != null && endedTestsAt != null
    ? time(endedTestsAt) - time(startedTestsAt)
    : _.sumBy(runs, (run) => run?.stats?.wallClockDuration ?? 0)

  return { startedTestsAt, endedTestsAt, totalDuration }
}
