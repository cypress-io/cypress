import type { RunResult } from '../../results'
import type { SpecQueue } from '../spec-queue'
import type { SpecRunHooks } from '../types'
import type { CoordinatorOutput } from './output'

export type LocalWorkerHooks = Required<SpecRunHooks> & {
  /** Resolves with every worker's runs, in spec order, once all workers have exited. */
  collectRuns: (ownRuns: RunResult[]) => Promise<RunResult[]>
  /** Prints the output held for the coordinator's current spec, for when that spec throws and `afterSpecRun` never runs. */
  releaseOutput: () => void
}

/** Worker 0's hooks: the coordinator runs specs too, holding its own output so it prints as one block like every other worker's. */
export function localWorkerHooks ({ cloud, queue, output, announce, waitForWorkers }: {
  cloud: SpecRunHooks
  queue: SpecQueue
  output: CoordinatorOutput
  announce: () => void
  waitForWorkers: () => Promise<RunResult[]>
}): LocalWorkerHooks {
  return {
    async beforeSpecRun () {
      announce()

      const claim = cloud.beforeSpecRun ? await cloud.beforeSpecRun() : queue.claim(0)

      if (claim.spec) {
        if (cloud.beforeSpecRun) queue.start(0, claim.spec)

        output.holdOwn()
      }

      return claim
    },
    async afterSpecRun (spec, results, config) {
      // keeps other workers' blocks out of the artifact upload log Cloud's afterSpecRun prints
      output.pause()

      try {
        output.releaseOwn()
        queue.complete(0, results)
        await cloud.afterSpecRun?.(spec, results, config)
      } finally {
        output.resume()
      }
    },
    async collectRuns () {
      output.releaseOwn()

      return waitForWorkers()
    },
    releaseOutput: output.releaseOwn,
  }
}
