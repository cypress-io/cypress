import type { RunResult } from '../results'
import type { Claim } from './types'

// Workers write this on stdout after each spec so the coordinator can print
// each spec's output as one block instead of interleaving workers line by line.
export const SPEC_END_DELIMITER = '\u0000cypress:worker:spec-end\u0000\n'

type NoParams = Record<string, never>

/** What a worker can ask the coordinator for, and what each request resolves with. */
export interface CoordinatorRequests {
  /** Resolves once `before:run` has finished, so no spec starts before it. */
  awaitRunStart: { params: NoParams, result: void }
  claim: { params: NoParams, result: Claim }
  /** Resolves with the path of the bundle the coordinator built. */
  bundle: { params: { filePath: string }, result: string }
  /** Resolves once the shared dev server has compiled every spec in the run. */
  devServerSpecs: { params: NoParams, result: void }
}

export type RequestName = keyof CoordinatorRequests

export type RequestParams<K extends RequestName> = CoordinatorRequests[K]['params']

export type RequestResult<K extends RequestName> = CoordinatorRequests[K]['result']

export type WorkerRequest = { [K in RequestName]: { type: 'request', id: number, name: K, params: RequestParams<K> } }[RequestName]

/** Messages a worker sends without waiting for a reply. */
export type WorkerNotice =
  | { type: 'started', spec: string }
  | { type: 'specResult', results: RunResult }
  | { type: 'finished' }

export type WorkerMessage = WorkerRequest | WorkerNotice

// the IPC channel's structured clone drops an Error's own properties, which the spec controller reads
export type SerializedError = { message: string, stack?: string, originalStack?: string, filePath?: string, annotated?: string }

export type CoordinatorMessage =
  | { type: 'reply', id: number, result: unknown }
  | { type: 'reply', id: number, error: SerializedError }

export const serializeError = (err: any): SerializedError => {
  return { message: String(err?.message ?? err), stack: err?.stack, originalStack: err?.originalStack, filePath: err?.filePath, annotated: err?.annotated }
}

export const deserializeError = (error: SerializedError): Error => Object.assign(new Error(error.message), error)
