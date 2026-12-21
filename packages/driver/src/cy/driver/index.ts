import type { ICypress } from '../../cypress'
import type { $Cy } from '../../cypress/cy'
import type { StateFunc } from '../../cypress/state'
import { isExperimentalDriverEnabled } from '../remote'
import { createExperimentalDriver } from '../remote/experimental_driver'
import type { Driver } from './types'

const legacyDriver: Driver = {
  commands: [],
  readsAutDirectly: true,
}

// experimentalDriver can't change during a run, so the driver is chosen once per spec
export const createDriver = (Cypress: ICypress, cy: $Cy, state: StateFunc): Driver => {
  return isExperimentalDriverEnabled(Cypress) ? createExperimentalDriver(Cypress, cy, state) : legacyDriver
}
