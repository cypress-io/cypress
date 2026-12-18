import { assertLogLength } from '../../../support/utils'
import { byDriver } from '../../../support/driver'

const { _ } = Cypress

describe('src/cy/commands/querying', () => {
  beforeEach(() => {
    cy.visit('/fixtures/dom.html')
  })

  context('#focused', () => {
    it('returns the activeElement', () => {
      byDriver({
        legacy: () => {
          const $button = cy.$$('#button')

          $button.get(0).focus()

          expect(cy.state('document').activeElement).to.eq($button.get(0))

          cy.focused().then(($focused) => {
            expect($focused.get(0)).to.eq($button.get(0))
          })
        },
        experimental: () => {
          cy.get('#button').evaluate(([button]: HTMLElement[]) => button.focus())

          cy.focused().should('have.id', 'button')
        },
      })
    })

    it('returns null if no activeElement', () => {
      byDriver({
        legacy: () => {
          const $button = cy.$$('#button')

          $button.get(0).focus()
          $button.get(0).blur()

          cy.focused().should('not.exist').then(($focused) => {
            expect($focused).to.be.null
          })
        },
        experimental: () => {
          cy.get('#button').evaluate(([button]: HTMLElement[]) => {
            button.focus()
            button.blur()
          })

          cy.focused().should('not.exist')
        },
      })
    })

    // cy.focused() resolves via document.activeElement, but the `:focus` and
    // `:focused` pseudo-selectors are Cypress overrides delegating to our own
    // isFocused logic. Exercise them directly as literal selectors so a broken
    // pseudo registration is caught independently of the activeElement path.
    it('matches the focused element via the :focus / :focused pseudo-selectors', () => {
      byDriver({
        legacy: () => {
          const $button = cy.$$('#button')
          const $input = cy.$$(':text:first')

          $button.get(0).focus()

          expect($button.is(':focus')).to.be.true
          expect($button.is(':focused')).to.be.true
          expect($input.is(':focus')).to.be.false
          expect($input.is(':focused')).to.be.false
        },
        experimental: () => {
          cy.get('#button').evaluate(([button]: HTMLElement[]) => button.focus())

          cy.get('#button').should('match', ':focus').and('match', ':focused')
          cy.get(':text:first').should('not.match', ':focus').and('not.match', ':focused')
        },
      })
    })

    describe('assertion verification', () => {
      beforeEach(function () {
        cy.on('log:added', (attrs, log) => {
          if (log.get('name') === 'assert') {
            this.lastLog = log
          }
        })

        return null
      })

      it('eventually passes the assertion', () => {
        byDriver({
          legacy: () => {
            cy.on('command:retry', _.after(2, () => {
              cy.$$(':text:first').addClass('focused').focus()
            }))

            cy.focused().should('have.class', 'focused').then(function () {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('passed')

              expect(lastLog.get('ended')).to.be.true
            })
          },
          experimental: () => {
            cy.get(':text:first').evaluate(([input]: HTMLInputElement[]) => {
              setTimeout(() => {
                input.classList.add('focused')
                input.focus()
              }, 300)
            })

            cy.focused().should('have.class', 'focused').then(function () {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('passed')

              expect(lastLog.get('ended')).to.be.true
            })
          },
        })
      })

      // https://github.com/cypress-io/cypress/issues/409
      it('retries on an elements value', () => {
        byDriver({
          legacy: () => {
            const $input = cy.$$('input:first')

            cy.on('command:retry', _.after(2, () => {
              $input.val('1234')

              $input.get(0).focus()
            }))

            cy.focused().should('have.value', '1234').then(function () {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('passed')

              expect(lastLog.get('ended')).to.be.true
            })
          },
          experimental: () => {
            cy.get('input:first').evaluate(([input]: HTMLInputElement[]) => {
              setTimeout(() => {
                input.value = '1234'
                input.focus()
              }, 300)
            })

            cy.focused().should('have.value', '1234').then(function () {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('passed')

              expect(lastLog.get('ended')).to.be.true
            })
          },
        })
      })
    })

    describe('.log', () => {
      beforeEach(function () {
        byDriver({
          legacy: () => {
            cy.$$('input:first').get(0).focus()
          },
          experimental: () => {
            cy.get('input:first').evaluate(([input]: HTMLInputElement[]) => input.focus())
          },
        })

        cy.on('log:added', (attrs, log) => {
          if (log.get('name') === 'focused') {
            this.lastLog = log
          }
        })
      })

      it('is a parent command', () => {
        cy.get('body').focused().then(function () {
          const { lastLog } = this

          expect(lastLog.get('type')).not.to.eq('child')
        })
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('body').focused({ log: false })
        .then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog).to.be.undefined
          expect(hiddenLog).to.be.undefined
        })
      })

      it('can send hidden log when protocol is enabled', function () {
        cy.state('isProtocolEnabled', true)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('body').focused({ log: false })
        .then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog).to.be.undefined
          expect(hiddenLog.get('name')).to.eq('focused')
          expect(hiddenLog.get('hidden')).to.be.true
          expect(hiddenLog.get('snapshots')).to.have.length(1)
        })
      })

      it('ends immediately', () => {
        cy.focused().then(function () {
          const { lastLog } = this

          expect(lastLog.get('ended')).to.be.true

          expect(lastLog.get('state')).to.eq('passed')
        })
      })

      it('snapshots immediately', () => {
        cy.focused().then(function () {
          const { lastLog } = this

          expect(lastLog.get('snapshots').length).to.eq(1)

          expect(lastLog.get('snapshots')[0]).to.be.an('object')
        })
      })

      it('passes in $el', () => {
        byDriver({
          legacy: () => {
            cy.get('input:first').focused().then(function ($input) {
              const { lastLog } = this

              expect(lastLog.get('$el')).to.eql($input)
            })
          },
          experimental: () => {
            cy.get('input:first').focused().then(function ($input) {
              const { lastLog } = this

              expect(_.isEqual(lastLog.remoteSubject, $input)).to.be.true
            })
          },
        })
      })

      it('#consoleProps', () => {
        byDriver({
          legacy: () => {
            cy.get('input:first').focused().then(function ($input) {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'focused',
                type: 'command',
                props: {
                  Yielded: $input.get(0),
                  Elements: 1,
                },
              })
            })
          },
          experimental: () => {
            cy.get('input:first').focused().then(function () {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'focused',
                type: 'command',
                props: {
                  Yielded: '<input#input>',
                  Elements: 1,
                },
              })
            })
          },
        })
      })

      it('#consoleProps with null element', () => {
        byDriver({
          legacy: () => {
            const button = cy.$$('#button')

            button.get(0).focus()
            button.get(0).blur()

            cy.focused().should('not.exist').then(function () {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'focused',
                type: 'command',
                props: {
                  Yielded: '--nothing--',
                  Elements: 0,
                },
              })
            })
          },
          experimental: () => {
            cy.get('#button').evaluate(([button]: HTMLElement[]) => {
              button.focus()
              button.blur()
            })

            cy.focused().should('not.exist').then(function () {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'focused',
                type: 'command',
                props: {
                  Yielded: '--nothing--',
                  Elements: 0,
                },
              })
            })
          },
        })
      })
    })

    describe('errors', {
      defaultCommandTimeout: 100,
    }, () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          this.lastLog = log

          this.logs.push(log)
        })

        return null
      })

      it('fails waiting for the element to exist', (done) => {
        byDriver({
          legacy: () => {
            const button = cy.$$('#button')

            button.get(0).focus()
            button.get(0).blur()

            cy.on('fail', (err) => {
              expect(err.message).to.include('Expected to find element: `focused`, but never found it.')

              done()
            })

            cy.focused()
          },
          experimental: () => {
            cy.get('#button', { log: false }).evaluate({ log: false }, ([button]: HTMLElement[]) => {
              button.focus()
              button.blur()
            })

            cy.on('fail', (err) => {
              expect(err.message).to.include('Expected to find element: `focused`, but never found it.')

              done()
            })

            cy.focused()
          },
        })
      })

      it('fails waiting for the focused element not to exist', (done) => {
        byDriver({
          legacy: () => {
            cy.$$('input:first').focus()

            cy.on('fail', (err) => {
              expect(err.message).to.include('Expected <input#input> not to exist in the DOM, but it was continuously found.')

              done()
            })

            cy.focused().should('not.exist')
          },
          experimental: () => {
            cy.get('input:first', { log: false }).evaluate({ log: false }, ([input]: HTMLInputElement[]) => input.focus())

            cy.on('fail', (err) => {
              expect(err.message).to.include('Expected <input#input> not to exist in the DOM, but it was continuously found.')

              done()
            })

            cy.focused().should('not.exist')
          },
        })
      })

      it('eventually fails the assertion', function (done) {
        byDriver({
          legacy: () => {
            cy.$$('input:first').focus()

            cy.on('fail', (err) => {
              const { lastLog } = this

              expect(err.message).to.include(lastLog.get('error').message)
              expect(err.message).not.to.include('undefined')
              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('failed')
              expect(lastLog.get('error')).to.be.an.instanceof(chai.AssertionError)

              done()
            })

            cy.focused().should('have.class', 'focused')
          },
          experimental: () => {
            cy.get('input:first', { log: false }).evaluate({ log: false }, ([input]: HTMLInputElement[]) => input.focus())

            cy.on('fail', (err) => {
              const { lastLog } = this

              expect(err.message).to.include(lastLog.get('error').message)
              expect(err.message).not.to.include('undefined')
              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('failed')
              expect(lastLog.get('error')).to.be.an.instanceof(chai.AssertionError)

              done()
            })

            cy.focused().should('have.class', 'focused')
          },
        })
      })

      it('does not log an additional log on failure', function (done) {
        cy.on('fail', () => {
          assertLogLength(this.logs, 2)

          done()
        })

        cy.focused().should('have.class', 'focused')
      })
    })
  })
})
