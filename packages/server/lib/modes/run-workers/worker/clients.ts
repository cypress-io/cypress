import type { SpecWithRelativeRoot } from '@packages/types'
import type { SpecsChangedOptions } from '../../../plugins/dev-server'
import type { SpecRunHooks } from '../types'
import { SPEC_END_DELIMITER } from '../protocol'
import type { CoordinatorChannel } from './channel'

/**
 * `beforeSpecRun`/`afterSpecRun` for a spawned worker. Specs come from the coordinator,
 * or from the given hooks when recording; either way, results go back to the coordinator.
 */
export function workerHooks (
  cloud: SpecRunHooks,
  coordinator: CoordinatorChannel,
  // bound before record mode starts teeing stdout, so the delimiter is never uploaded to Cloud
  writeRaw: (s: string) => void = process.stdout.write.bind(process.stdout),
): Required<SpecRunHooks> {
  let runStarted: Promise<void> | undefined

  return {
    async beforeSpecRun () {
      await (runStarted ??= coordinator.request('awaitRunStart', {}))

      if (!cloud.beforeSpecRun) return coordinator.request('claim', {})

      const claim = await cloud.beforeSpecRun()

      if (claim.spec) void coordinator.notify({ type: 'started', spec: claim.spec })

      return claim
    },
    async afterSpecRun (spec, results, config) {
      await cloud.afterSpecRun?.(spec, results, config)
      writeRaw(SPEC_END_DELIMITER)
      void coordinator.notify({ type: 'specResult', results })
    },
  }
}

/** Tells the coordinator this worker ran its share of the run, so a non-zero exit code from failed tests isn't taken for a crash. */
export const reportWorkerFinished = (coordinator: CoordinatorChannel) => coordinator.notify({ type: 'finished' })

/** A bundle source for a spawned worker: the coordinator bundles each file, so the worker's plugins child never does. */
export const bundleFromCoordinator = (coordinator: CoordinatorChannel) => {
  return (filePath: string) => coordinator.request('bundle', { filePath })
}

/**
 * Spec updates for a spawned worker's dev server, which is the coordinator's: a just-in-time compile
 * request resolves once the coordinator's dev server has compiled every spec in the run.
 */
export const devServerSpecsToCoordinator = (coordinator: CoordinatorChannel) => {
  return async (specs: SpecWithRelativeRoot[], options?: SpecsChangedOptions): Promise<void> => {
    if (options?.neededForJustInTimeCompile) await coordinator.request('devServerSpecs', {})
  }
}
