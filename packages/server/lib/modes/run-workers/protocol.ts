import type { RunResult } from '../results'
import type { Claim } from './types'

// Workers write this on stdout after each spec so the coordinator can print
// each spec's output as one block instead of interleaving workers line by line.
export const SPEC_END_DELIMITER = '\u0000cypress:worker:spec-end\u0000\n'

export type WorkerMessage =
  | { type: 'awaitRunStart' }
  | { type: 'claim' }
  | { type: 'started', spec: string }
  | { type: 'specResult', results: RunResult }
  | { type: 'bundle', id: number, filePath: string }
  | { type: 'devServerSpecs', id: number }
  | { type: 'finished' }

// the IPC channel's structured clone drops an Error's own properties, which the spec controller reads
type BundleError = { message: string, stack?: string, originalStack?: string, filePath?: string, annotated?: string }

export type CoordinatorMessage =
  | { type: 'runStarted' }
  | { type: 'claimed', claim: Claim }
  | { type: 'bundled', id: number, outputPath: string }
  | { type: 'bundleError', id: number, error: BundleError }
  | { type: 'devServerSpecsUpdated', id: number }

export const toBundleError = (err: any): BundleError => {
  return { message: String(err?.message ?? err), stack: err?.stack, originalStack: err?.originalStack, filePath: err?.filePath, annotated: err?.annotated }
}
