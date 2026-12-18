import { EventEmitter } from 'events'
import debug from 'debug'
import * as plugins from '../plugins'
import type { FullConfig, SpecWithRelativeRoot, PluginIpcHandler } from '@packages/types'

const debugFn = debug('cypress:ct:dev-server')

const baseEmitter = new EventEmitter()

export interface SpecsChangedOptions {
  neededForJustInTimeCompile?: boolean
}

type UpdateSpecs = (specs: SpecWithRelativeRoot[], options?: SpecsChangedOptions) => void | Promise<boolean | void>

interface SpecsChangedData {
  id: number
  specs: SpecWithRelativeRoot[]
  options?: SpecsChangedOptions
}

// resolves each spec update once the plugins child has handed it to the dev server
const delivered = new Map<number, (confirmed: boolean) => void>()
let nextSpecsChangedId = 0

// a plugins child that exits before replying leaves the run to the config process exit handling
const DELIVERY_TIMEOUT_MS = 10_000

interface CompileSuccessData {
  specFile?: string
}

const pluginsChildren = new Set<PluginIpcHandler>()

plugins.registerHandler((ipc: PluginIpcHandler) => {
  pluginsChildren.add(ipc)

  ipc.on('dev-server:specs:delivered', ({ id }: { id: number }) => {
    delivered.get(id)?.(true)
  })

  ipc.on('dev-server:compile:success', ({ specFile }: CompileSuccessData = {}) => {
    baseEmitter.emit('dev-server:compile:success', { specFile })
  })
})

/**
 * Tells this process's own dev server, in its plugins child, which specs to compile. Resolves once
 * the dev server has the new list, so a spec loaded afterwards waits for the build that includes it.
 * Resolves with false when no plugins child confirmed the update in time.
 */
export const emitSpecsChanged = (specs: SpecWithRelativeRoot[], options?: SpecsChangedOptions): Promise<boolean> => {
  const id = nextSpecsChangedId++

  return new Promise<boolean>((resolve) => {
    const done = (confirmed: boolean) => {
      clearTimeout(timer)
      delivered.delete(id)
      resolve(confirmed)
    }
    const timer = setTimeout(() => {
      debugFn('the plugins child did not confirm spec update %d', id)
      done(false)
    }, DELIVERY_TIMEOUT_MS).unref()

    delivered.set(id, done)
    const data: SpecsChangedData = { id, specs, options }
    let sent = false

    for (const ipc of pluginsChildren) {
      // a child from an earlier config load that has since exited can't reply
      if (ipc.send('dev-server:specs:changed', data)) {
        sent = true
      } else {
        pluginsChildren.delete(ipc)
      }
    }

    if (!sent) done(false)
  })
}

let specUpdates: UpdateSpecs = emitSpecsChanged

/** With `--workers`, one dev server serves every worker, so the coordinator decides which specs it compiles. */
export const routeSpecUpdates = (route: UpdateSpecs) => {
  specUpdates = route
}

// for simpler stubbing from unit tests
interface DevServerAPI {
  emitter: EventEmitter
  start: (options: { specs: Cypress.Spec[], config: FullConfig }) => Promise<Cypress.ResolvedDevServerConfig>
  updateSpecs: UpdateSpecs
  close: () => void
}

const API: DevServerAPI = {
  emitter: baseEmitter,

  start ({ specs, config }: { specs: Cypress.Spec[], config: FullConfig }) {
    return plugins.execute('dev-server:start', { specs, config })
  },

  updateSpecs (specs: SpecWithRelativeRoot[], options?: SpecsChangedOptions) {
    return specUpdates(specs, options)
  },

  close () {
    debugFn('close dev-server')
    delivered.forEach((done) => done(false))
    pluginsChildren.clear()
    baseEmitter.removeAllListeners()
  },
}

export default API
