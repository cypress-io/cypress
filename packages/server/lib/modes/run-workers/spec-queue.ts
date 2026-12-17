import type { SpecWithRelativeRoot } from '@packages/types'
import { defaultStats } from '../../util/graceful_crash_handling'
import type { RunResult } from '../results'
import type { Claim } from './types'

export class SpecQueue {
  private pending: string[]
  private claimedCount = 0
  private inFlight = new Map<number, string>()
  private results = new Map<string, RunResult>()
  private finished = new Set<number>()

  constructor (private specs: SpecWithRelativeRoot[]) {
    this.pending = specs.map((spec) => spec.relative)
  }

  claim (workerIndex: number): Claim {
    const spec = this.pending.shift() ?? null

    if (spec) {
      this.claimedCount++
      this.inFlight.set(workerIndex, spec)
    }

    return {
      spec,
      claimedInstances: this.claimedCount,
      totalInstances: this.specs.length,
      estimated: null,
      instanceId: String(workerIndex),
    }
  }

  /** Records a spec that a worker got from somewhere other than this queue, such as Cypress Cloud. */
  start (workerIndex: number, relative: string) {
    this.inFlight.set(workerIndex, relative)
  }

  complete (workerIndex: number, results: RunResult) {
    this.inFlight.delete(workerIndex)
    this.results.set(results.spec.relative, results)
  }

  abandon (workerIndex: number, error: Error): string | undefined {
    const relative = this.inFlight.get(workerIndex)

    if (!relative) {
      return undefined
    }

    this.inFlight.delete(workerIndex)

    const spec = this.specs.find((s) => s.relative === relative)

    if (spec) {
      this.results.set(relative, crashedSpecResult(spec, error))
    }

    return relative
  }

  /** Records that a worker ran its share of the run, so a non-zero exit code from failed tests isn't taken for a crash. */
  finish (workerIndex: number) {
    this.finished.add(workerIndex)
  }

  hasFinished (workerIndex: number) {
    return this.finished.has(workerIndex)
  }

  runsInSpecOrder (): RunResult[] {
    return this.specs.flatMap((spec) => this.results.get(spec.relative) ?? [])
  }
}

export const crashedSpecResult = (spec: SpecWithRelativeRoot, error: Error): RunResult => {
  const { error: message, stats } = defaultStats(error)

  return {
    error: message,
    hooks: [],
    reporter: '',
    reporterStats: {},
    screenshots: [],
    skippedSpec: false,
    spec,
    stats: { ...stats, duration: 0 },
    tests: [],
    video: null,
  } as RunResult
}
