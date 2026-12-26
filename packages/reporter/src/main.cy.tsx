import { MobxRunnerStore } from '@packages/app/src/store/mobx-runner-store'
import { EventEmitter } from 'events'
import React from 'react'
import { AppState } from './lib/app-state'
import events from './lib/events'
import runnablesStore from './runnables/runnables-store'
import scroller from './lib/scroller'
import { StatsStore } from './header/stats-store'
import { Reporter } from './main'

describe('<Reporter /> without a spec', () => {
  const MISSING_SPEC = 'Expected runnerStore.spec not to be null.'

  let errors: string[]
  let runnerStore: MobxRunnerStore

  beforeEach(() => {
    errors = []
    runnerStore = new MobxRunnerStore()

    cy.on('uncaught:exception', (err) => {
      errors.push(err.message)

      return !err.message.includes(MISSING_SPEC)
    })
  })

  const mountReporter = () => {
    cy.mount(
      <Reporter
        appState={new AppState()}
        events={events}
        renderReporterHeader={() => <header />}
        runnablesStore={runnablesStore}
        runner={new EventEmitter()}
        runnerStore={runnerStore}
        scroller={scroller}
        statsStore={new StatsStore()}
        studioEnabled={false}
      />,
    )
  }

  const shouldThrowMissingSpec = () => {
    cy.wrap(null).should(() => {
      expect(errors.join()).to.contain(MISSING_SPEC)
    })
  }

  it('throws when it mounts', () => {
    mountReporter()
    shouldThrowMissingSpec()
  })

  it('throws when the spec is removed after it mounts', () => {
    runnerStore.setSpec({
      name: 'checkout.cy.ts',
      relative: 'cypress/e2e/checkout.cy.ts',
      absolute: '/projects/store/cypress/e2e/checkout.cy.ts',
    })

    mountReporter()

    cy.get('.reporter.mounted').then(() => {
      expect(errors).to.deep.eq([])
      runnerStore.setSpec(undefined)
    })

    shouldThrowMissingSpec()
  })
})
