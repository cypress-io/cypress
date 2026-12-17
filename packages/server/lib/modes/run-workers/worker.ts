import type { SpecWithRelativeRoot } from '@packages/types'
import type { SpecsChangedOptions } from '../../plugins/dev-server'
import type { SpecRunHooks } from './types'
import type { CoordinatorMessage, WorkerMessage } from './protocol'
import { SPEC_END_DELIMITER } from './protocol'

/**
 * `beforeSpecRun`/`afterSpecRun` for a spawned worker. Specs come from the coordinator over IPC,
 * or from the given hooks when recording; either way, results go back to the coordinator.
 */
export function workerHooks (cloud: SpecRunHooks = {}, channel: Pick<NodeJS.Process, 'send' | 'on' | 'removeListener'> = process): Required<SpecRunHooks> {
  if (typeof channel.send !== 'function') {
    throw new Error('A Cypress worker must be started by a coordinator with an IPC channel.')
  }

  const send = channel.send.bind(channel)
  // bound before record mode starts teeing stdout, so the delimiter is never uploaded to Cloud
  const rawWrite = process.stdout.write.bind(process.stdout)

  const request = <T extends CoordinatorMessage['type']>(message: WorkerMessage, replyType: T) => {
    return new Promise<Extract<CoordinatorMessage, { type: T }>>((resolve) => {
      const isReply = (reply: CoordinatorMessage): reply is Extract<CoordinatorMessage, { type: T }> => reply?.type === replyType
      const onMessage = (reply: CoordinatorMessage) => {
        if (!isReply(reply)) return

        channel.removeListener('message', onMessage)
        resolve(reply)
      }

      channel.on('message', onMessage)
      send(message)
    })
  }

  let runStarted: Promise<unknown> | undefined

  return {
    async beforeSpecRun () {
      await (runStarted ??= request({ type: 'awaitRunStart' }, 'runStarted'))

      if (!cloud.beforeSpecRun) return (await request({ type: 'claim' }, 'claimed')).claim

      const claim = await cloud.beforeSpecRun()

      if (claim.spec) {
        const started: WorkerMessage = { type: 'started', spec: claim.spec }

        send(started)
      }

      return claim
    },
    async afterSpecRun (spec, results, config) {
      await cloud.afterSpecRun?.(spec, results, config)
      rawWrite(SPEC_END_DELIMITER)
      const message: WorkerMessage = { type: 'specResult', results }

      send(message)
    },
  }
}

/** Tells the coordinator this worker ran its share of the run, so a non-zero exit code from failed tests isn't taken for a crash. */
export function reportWorkerFinished (channel: Pick<NodeJS.Process, 'send'> = process): Promise<void> {
  return new Promise((resolve) => {
    const message: WorkerMessage = { type: 'finished' }

    // the callback runs once the message is sent, so it isn't lost when the worker exits right after
    channel.send?.(message, undefined, undefined, () => resolve()) ?? resolve()
  })
}

/** A bundle source for a spawned worker: the coordinator bundles each file, so the worker's plugins child never does. */
export function bundleFromCoordinator (channel: Pick<NodeJS.Process, 'send' | 'on'> = process): (filePath: string) => Promise<string> {
  if (typeof channel.send !== 'function') {
    throw new Error('A Cypress worker must be started by a coordinator with an IPC channel.')
  }

  const send = channel.send.bind(channel)
  const pending = new Map<number, { resolve: (outputPath: string) => void, reject: (err: Error) => void }>()
  let nextId = 0

  channel.on('message', (message: CoordinatorMessage) => {
    if (message?.type !== 'bundled' && message?.type !== 'bundleError') return

    const request = pending.get(message.id)

    pending.delete(message.id)

    if (message.type === 'bundled') {
      request?.resolve(message.outputPath)
    } else {
      request?.reject(Object.assign(new Error(message.error.message), message.error))
    }
  })

  return (filePath) => {
    return new Promise((resolve, reject) => {
      const id = nextId++
      const request: WorkerMessage = { type: 'bundle', id, filePath }

      pending.set(id, { resolve, reject })
      send(request)
    })
  }
}

/**
 * Spec updates for a spawned worker's dev server, which is the coordinator's: a just-in-time compile
 * request resolves once the coordinator's dev server has compiled every spec in the run.
 */
export function devServerSpecsToCoordinator (channel: Pick<NodeJS.Process, 'send' | 'on'> = process) {
  if (typeof channel.send !== 'function') {
    throw new Error('A Cypress worker must be started by a coordinator with an IPC channel.')
  }

  const send = channel.send.bind(channel)
  const pending = new Map<number, () => void>()
  let nextId = 0

  channel.on('message', (message: CoordinatorMessage) => {
    if (message?.type !== 'devServerSpecsUpdated') return

    pending.get(message.id)?.()
    pending.delete(message.id)
  })

  return (specs: SpecWithRelativeRoot[], options?: SpecsChangedOptions): Promise<void> => {
    if (!options?.neededForJustInTimeCompile) return Promise.resolve()

    return new Promise((resolve) => {
      const id = nextId++
      const request: WorkerMessage = { type: 'devServerSpecs', id }

      pending.set(id, resolve)
      send(request)
    })
  }
}
