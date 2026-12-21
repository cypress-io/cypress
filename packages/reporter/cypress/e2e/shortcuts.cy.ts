import { MobxRunnerStore } from '@packages/app/src/store/mobx-runner-store'
import type { SinonStub, SinonSpy } from 'sinon'
import sinon from 'sinon'
import type { EventEmitter } from 'events'

const runnerStore = new MobxRunnerStore()

runnerStore.setSpec({
  name: 'foo.js',
  relative: 'relative/path/to/foo.js',
  absolute: '/absolute/path/to/foo.js',
})

type EventEmitterStub = EventEmitter & Stub

interface Stub {
  on: SinonStub
  emit: SinonSpy
}

const runnerStub = () => {
  return {
    on: sinon.stub(),
    emit: sinon.spy(),
  } as EventEmitterStub
}

describe('shortcuts', function () {
  let runner: EventEmitterStub

  beforeEach(function () {
    runner = runnerStub()

    cy.fixture('runnables').as('runnables')

    cy.visit('/').then((win) => {
      win.render({
        runner,
        runnerStore,
      })
    })

    cy.get('.reporter.mounted').then(() => {
      runner.emit('runnables:ready', this.runnables)
      runner.emit('reporter:start', {})
    })
  })

  describe('shortcuts', () => {
    it('stops tests', () => {
      cy.get('body').then(() => {
        expect(runner.emit).not.to.have.been.calledWith('runner:stop')
      })

      cy.get('body').type('s')
      cy.then(() => {
        expect(runner.emit).to.have.been.calledWith('runner:stop')
      })
    })

    it('does not stop tests when paused', () => {
      cy.get('body').then(() => {
        expect(runner.emit).not.to.have.been.calledWith('runner:stop')
      })

      runner.on.withArgs('paused').callArgWith(1, 'next command')

      cy.get('body').type('s')
      cy.then(() => {
        expect(runner.emit).not.to.have.been.calledWith('runner:stop')
      })
    })

    it('resumes tests', () => {
      cy.get('body').then(() => {
        expect(runner.emit).not.to.have.been.calledWith('runner:restart')
      })

      cy.get('body').type('r')
      cy.then(() => {
        expect(runner.emit).to.have.been.calledWith('runner:restart')
      })
    })

    it('toggles the specs list', () => {
      // 1. save:state should be emitted to preserve the change in state
      // 2. the reporter appSate should be also be updated with the new value,
      // checking the aria-expanded state of the button confirms this

      cy.get('body').then(() => {
        expect(runner.emit).not.to.have.been.calledWith('save:state')
        cy.get('[data-cy=toggle-specs-button]').should('have.attr', 'aria-expanded', 'false')
      })

      cy.get('body').type('f')
      cy.then(() => {
        expect(runner.emit).to.have.been.calledWith('save:state')
        cy.get('[data-cy=toggle-specs-button]').should('have.attr', 'aria-expanded', 'true')
      })

      cy.get('body').type('f')
      cy.then(() => {
        expect(runner.emit).to.have.been.calledWith('save:state')
        cy.get('[data-cy=toggle-specs-button]').should('have.attr', 'aria-expanded', 'false')
      })
    })

    it('continues resuming tests', () => {
      cy.get('body').type('s')
      cy.then(() => {
        expect(runner.emit).to.have.been.calledWith('runner:stop')
      })

      cy.get('body').type('c')
      cy.then(() => {
        expect(runner.emit).to.have.been.calledWith('runner:resume')
      })
    })

    it('go to next test', () => {
      cy.get('body').type('s')
      cy.then(() => {
        expect(runner.emit).to.have.been.calledWith('runner:stop')
      })

      cy.get('body').type('n')
      cy.then(() => {
        expect(runner.emit).to.have.been.calledWith('runner:next')
      })
    })

    it('toggles auto-scrolling', () => {
      cy.get('body').type('a')
      cy.get('[data-cy="runnable-options-button"]').click()
      cy.get('[data-cy="more-options-runnable-popover"]').should('be.visible')
      cy.get('[data-cy=auto-scroll-switch]').invoke('attr', 'aria-checked').should('eq', 'false')
      cy.get('[data-cy=runnable-options-button]').click()
      cy.get('[data-cy="more-options-runnable-popover"]').should('not.exist')

      cy.get('body').type('a')
      cy.get('[data-cy="runnable-options-button"]').click()
      cy.get('[data-cy="more-options-runnable-popover"]').should('be.visible')
      cy.get('[data-cy=auto-scroll-switch]').invoke('attr', 'aria-checked').should('eq', 'true')
    })

    it('does not run shortcut if typed into an input', () => {
      cy.get('body')
      .then(($body) => {
        // this realistically happens with the selector playground, but
        // need to add an input since this environment is isolated
        $body.append('<input id="temp-input" />')
      })
      .get('#temp-input').type('r', { force: true })

      cy.then(() => {
        expect(runner.emit).not.to.have.been.calledWith('runner:restart')
      })
    })

    it('has shortcut in tooltips', () => {
      cy.get('[data-cy=toggle-specs-button]').trigger('mouseover')
      cy.get('.cy-tooltip').should('have.text', 'Expand Specs List F')
      cy.get('[data-cy=toggle-specs-button]').trigger('mouseout')

      cy.get('button.restart').trigger('mouseover')
      cy.get('.cy-tooltip').should('have.text', 'Run All Tests R')

      cy.window().then((win) => win.state.isRunning = true)
      cy.get('button.stop').trigger('mouseover')
      cy.get('.cy-tooltip').should('have.text', 'Stop Running S')
    })

    it('does not run shortcut if modifier keys are pressed', () => {
      ['{ctrl+f}', '{alt+f}', '{shift+f}', '{meta+f}'].forEach((text) => {
        cy.get('body').type(text)
      })

      cy.then(() => {
        expect(runner.emit).not.to.have.been.calledWith('focus:tests')
      })
    })
  })
})
