import Promise from 'bluebird'

import { callAgent } from '.'
import type { ICypress } from '../../cypress'
import { logDomError } from '../commands/screenshot'
import type { ScreenshotPage } from '../commands/screenshot'
import type { RemoteLocator } from './remote_element'

export const createRemotePage = (Cypress: ICypress, subject?: RemoteLocator): ScreenshotPage => {
  const steps = subject?.steps ?? []

  // like the legacy driver, a capture goes ahead when the AUT's document can't be changed
  const quietly = (call: PromiseLike<unknown>) => Promise.resolve(call).catch(logDomError)

  return {
    prepare: (blackout, disableAnimations) => quietly(callAgent(Cypress, 'screenshotPrepare', { steps, index: 0, element: !!subject, blackout, disableAnimations })),
    cleanup: (disableAnimations) => quietly(callAgent(Cypress, 'screenshotCleanup', { steps: [], disableAnimations })),
    overrideScroll: () => Promise.resolve(callAgent(Cypress, 'screenshotOverrideScroll', { steps: [] })),
    resetScroll: () => quietly(callAgent(Cypress, 'screenshotResetScroll', { steps: [] })),
    scrollTo: (y) => Promise.resolve(callAgent(Cypress, 'screenshotScrollTo', { steps: [], y })),
    elementPosition: () => Promise.resolve(callAgent(Cypress, 'screenshotElementPosition', { steps, index: 0 })),
  }
}
