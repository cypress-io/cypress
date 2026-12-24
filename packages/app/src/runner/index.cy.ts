import type { SpecFile } from '@packages/types'
import { getAutIframeModel, getEventManager, UnifiedRunnerAPI } from '.'
import { getMobxRunnerStore, MobxRunnerStore } from '../store'
import { StubWebsocket } from '../../cypress/component/support/ctSupport'
import { AutIframe } from './aut-iframe'
import { EventManager } from './event-manager'
import { dfd } from './injectBundle'
import { UnifiedReporterAPI } from './reporter'
import { useEventManager } from './useEventManager'

const spec: SpecFile = {
  absolute: '/projects/store/cypress/e2e/checkout.cy.ts',
  baseName: 'checkout.cy.ts',
  fileExtension: '.ts',
  fileName: 'checkout',
  name: 'cypress/e2e/checkout.cy.ts',
  relative: 'cypress/e2e/checkout.cy.ts',
  specFileExtension: '.cy.ts',
}

const rejectionMessage = (promise: Promise<unknown>) => {
  return promise.then(() => 'resolved', (err: Error) => err.message)
}

describe('runner/index', () => {
  beforeEach(() => {
    cy.stub(EventManager.prototype, 'addGlobalListeners')
    cy.stub(EventManager.prototype, 'start')
    cy.stub(EventManager.prototype, 'stop')
    cy.stub(EventManager.prototype, 'setup').resolves()
    cy.stub(EventManager.prototype, 'teardown').resolves()
    cy.stub(EventManager.prototype, 'resetReporter').resolves()
    cy.stub(UnifiedReporterAPI, 'setupReporter')

    Object.assign(window, {
      UnifiedRunner: {
        CypressDriver: {},
        CypressJQuery: Cypress.$,
        MobX: { runInAction: (fn: () => void) => fn() },
      },
    })

    dfd.resolve()
  })

  afterEach(() => {
    Reflect.deleteProperty(window, 'UnifiedRunner')
    Reflect.deleteProperty(window, 'ws')
  })

  // Module state only ever goes from unset to set for these, so this has to run first
  it('throws when the runner is used before it is initialized', () => {
    expect(() => getEventManager()).to.throw('eventManager is undefined. Make sure you call initializeEventManager before attempting to access it.')
    expect(() => getAutIframeModel()).to.throw('Must create a new instance of AutIframe before accessing')
    expect(() => getMobxRunnerStore()).to.throw('mobxRunnerStore is undefined! Need to call initializeMobxStore')
  })

  it('rejects when there is no websocket', () => {
    cy.then(() => rejectionMessage(UnifiedRunnerAPI.initialize()))
    .should('eq', 'Need window.ws to exist before initializing event manager')
  })

  context('once initialized', () => {
    beforeEach(() => {
      window.ws = StubWebsocket

      cy.then(() => UnifiedRunnerAPI.initialize())
    })

    afterEach(() => {
      cy.then(() => UnifiedRunnerAPI.teardown())
    })

    it('exposes the event manager and stores until it is torn down', () => {
      cy.then(async () => {
        expect(getEventManager() instanceof EventManager).to.be.true
        expect(getAutIframeModel() instanceof AutIframe).to.be.true
        expect(getMobxRunnerStore() instanceof MobxRunnerStore).to.be.true

        await UnifiedRunnerAPI.teardown()

        expect(() => getEventManager()).to.throw('eventManager is undefined')
      })
    })

    it('rejects a spec for an unknown testing type', () => {
      Reflect.deleteProperty(window, '__CYPRESS_TESTING_TYPE__')

      cy.then(() => rejectionMessage(UnifiedRunnerAPI.executeSpec(spec)))
      .should('eq', 'Unknown or undefined testingType on window.__CYPRESS_TESTING_TYPE__')
    })

    it('rejects running without an active spec', () => {
      cy.then(() => rejectionMessage(useEventManager().runSpec()))
      .should('eq', 'Cannot run spec when specStore.active spec is null or undefined!')
    })
  })
})
