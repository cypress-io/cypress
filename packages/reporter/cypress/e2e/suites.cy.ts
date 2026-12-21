import { MobxRunnerStore } from '@packages/app/src/store/mobx-runner-store'
import { EventEmitter } from 'events'
import type { RootRunnable } from '../../src/runnables/runnables-store'

const runnerStore = new MobxRunnerStore()

runnerStore.setSpec({
  name: 'foo.js',
  relative: 'relative/path/to/foo.js',
  absolute: '/absolute/path/to/foo.js',
})

describe('suites', () => {
  let runner: EventEmitter
  let runnables: RootRunnable

  function renderReporter ({ studioEnabled }: { studioEnabled?: boolean } = {}) {
    cy.fixture('runnables').then((_runnables) => {
      runnables = _runnables
    })

    runner = new EventEmitter()

    cy.visit('/').then((win) => {
      win.render({
        runner,
        studioEnabled: studioEnabled || false,
        runnerStore,
      })
    })

    cy.get('.reporter.mounted').then(() => {
      runner.emit('runnables:ready', runnables)
      runner.emit('reporter:start', {})
    })
  }

  beforeEach(() => {
    renderReporter()
  })

  it('includes the class "suite"', () => {
    cy.contains('suite 1')
    .closest('.runnable')
    .should('have.class', 'suite')

    // ensure the page is loaded before taking snapshot
    // close failed commands -- not needed for to this test
    cy.contains('test 2').click()
    cy.contains('failed with retries').click()
    cy.percySnapshot()
  })

  it('includes the state as a class', () => {
    cy.contains('suite 1')
    .closest('.runnable')
    .should('have.class', 'runnable-failed')

    cy.contains('suite 1 > nested suite 1')
    .closest('.runnable')
    .should('have.class', 'runnable-processing')

    cy.contains('suite 2')
    .closest('.runnable')
    .should('have.class', 'runnable-passed')
  })

  describe('expand and collapse', () => {
    it('is expanded by default', () => {
      cy.contains('suite 1')
      .parents('.collapsible').as('suiteWrapper')
      .should('have.class', 'is-open')
      .find('.collapsible-content').eq(0)
      .should('be.visible')
    })

    describe('expand/collapse suite manually', () => {
      beforeEach(() => {
        cy.contains('suite 1')
        .parents('.collapsible').as('suiteWrapper')
        .should('have.class', 'is-open')
        .find('.collapsible-content')
        .should('be.visible')
      })

      it('expands/collapses on click', () => {
        cy.contains('suite 1')
        .click()

        cy.get('@suiteWrapper')
        .should('not.have.class', 'is-open')
        .find('.collapsible-content')
        .should('not.exist')

        cy.contains('suite 1')
        .click()

        cy.get('@suiteWrapper')
        .should('have.class', 'is-open')
        .find('.collapsible-content').eq(0)
        .should('be.visible')
      })

      it('expands/collapses on enter', () => {
        cy.contains('suite 1')
        .parents('.collapsible-header')
        .focus()

        cy.focused().type('{enter}')

        cy.get('@suiteWrapper')
        .should('not.have.class', 'is-open')
        .find('.collapsible-content')
        .should('not.exist')

        cy.contains('suite 1')
        .parents('.collapsible-header')
        .focus()

        cy.focused().type('{enter}')

        cy.get('@suiteWrapper')
        .should('have.class', 'is-open')
        .find('.collapsible-content').eq(0)
        .should('be.visible')
      })

      it('expands/collapses on space', () => {
        cy.contains('suite 1')
        .parents('.collapsible-header')
        .focus()

        cy.focused().type(' ')

        cy.get('@suiteWrapper')
        .should('not.have.class', 'is-open')
        .find('.collapsible-content')
        .should('not.exist')

        cy.contains('suite 1')
        .parents('.collapsible-header')
        .focus()

        cy.focused().type(' ')

        cy.get('@suiteWrapper')
        .should('have.class', 'is-open')
        .find('.collapsible-content').eq(0)
        .should('be.visible')
      })
    })
  })

  describe('header', () => {
    const suiteHeader = (title: string) => cy.contains('.collapsible-header', title)

    it('updates the status icon when a test changes the suite state', () => {
      suiteHeader('suite 2').find('.header-icon')
      .should('have.class', 'icon-dark-secondary-jade-400')

      cy.then(() => {
        runner.emit('test:after:run', {
          id: 'r9',
          state: 'failed',
          final: true,
          err: {
            name: 'AssertionError',
            message: 'expected 3 to equal 4',
            stack: 'AssertionError: expected 3 to equal 4\n    at Context.eval (cypress/e2e/math.cy.ts:12:21)',
          },
        }, false)
      })

      suiteHeader('suite 2').find('.header-icon')
      .should('have.class', 'icon-dark-secondary-red-400')
      .and('not.have.class', 'icon-dark-secondary-jade-400')
    })

    it('flips the arrow when the suite collapses and expands', () => {
      suiteHeader('suite 1').find('.header-collapsible-indicator')
      .invoke('prop', 'innerHTML')
      .then((expandedArrow) => {
        cy.contains('suite 1').click()

        suiteHeader('suite 1').find('.header-collapsible-indicator')
        .should('not.have.prop', 'innerHTML', expandedArrow)

        cy.contains('suite 1').click()

        suiteHeader('suite 1').find('.header-collapsible-indicator')
        .should('have.prop', 'innerHTML', expandedArrow)
      })
    })
  })

  describe('studio button', () => {
    beforeEach(() => {
      renderReporter({ studioEnabled: true })
    })

    it('displays studio icon with half transparency when hovering over test title', () => {
      cy.contains('nested suite 1')
      .closest('.runnable-wrapper')
      .realHover()
      .get('[data-cy="create-new-test-from-suite"]')
      .should('be.visible')
    })

    it('emits studio:init:suite with the suite id when clicked', () => {
      cy.stub(runner, 'emit')

      cy.contains('suite 1').parents('.collapsible-header')
      .realHover().within(() => {
        cy.get('[data-cy="create-new-test-from-suite"]').click()
      })

      cy.wrap(runner.emit).should('be.calledWith', 'studio:init:suite', { suiteId: 'r2', entrySource: 'new-test-suite' })
    })
  })
})
