import type { SpecWithRelativeRoot } from '@packages/types'
import type { SpecsChangedOptions } from '../../../plugins/dev-server'

export interface SharedDevServer {
  port: number
  updateSpecs: (specs: SpecWithRelativeRoot[], options?: SpecsChangedOptions) => Promise<boolean>
}

/**
 * Has the shared dev server compile every spec in the run, once. webpack names chunks after the specs
 * it compiles, so rebuilding for each worker's next spec would rename chunks other workers' pages are still loading.
 */
export function createSharedDevServerCompile (specs: SpecWithRelativeRoot[], devServer: SharedDevServer | undefined) {
  let compiling: Promise<void> | undefined

  return () => {
    if (!devServer) return

    return compiling ??= devServer.updateSpecs(specs, { neededForJustInTimeCompile: true }).then((confirmed) => {
      // an update the plugins child never confirmed may not have reached the dev server, so the next request sends it again
      if (!confirmed) compiling = undefined
    })
  }
}
