import type { SpecWithRelativeRoot } from '@packages/types'
import type { RunResult } from '../results'

export interface Claim {
  spec: string | null
  claimedInstances: number
  totalInstances: number
  estimated: number | null
  instanceId: string | null
}

type BeforeSpecRun = () => Promise<Claim>
type AfterSpecRun = (spec: SpecWithRelativeRoot, results: RunResult, config?: unknown) => Promise<unknown> | unknown

export interface SpecRunHooks {
  beforeSpecRun?: BeforeSpecRun
  afterSpecRun?: AfterSpecRun
}
