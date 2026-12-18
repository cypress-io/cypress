import { assertLogLength, attachListeners, defineWindowStub, spyOnDriverSetTimeout } from '../../../support/utils'
import { byDriver } from '../../../support/driver'

// Stands in for a jQuery `submit` handler that returns false, which keeps the form from submitting
const preventSubmit = (selector: string) => {
  cy.get(selector, { log: false }).evaluate({ log: false }, ([form]: HTMLFormElement[]) => {
    form.addEventListener('submit', (e) => e.preventDefault())
  })
}

// A page that keeps the marker hasn't navigated, which a submitted form would make it do
const markPage = () => {
  cy.evaluate(() => {
    Reflect.set(window, '__notNavigated', true)
  })
}
const { _, $ } = Cypress

describe('src/cy/commands/actions/submit', () => {
  beforeEach(function () {
    cy.visit('/fixtures/dom.html')
  })

  context('#submit', () => {
    it('does not change the subject when default actions is prevented', () => {
      byDriver({
        legacy: () => {
          const form = cy.$$('form:first').on('submit', () => {
            return false
          })

          cy.get('form:first').submit().then(($form) => {
            expect($form.get(0)).to.eq(form.get(0))
          })
        },
        experimental: () => {
          preventSubmit('form:first')

          cy.get('form:first').submit().should('have.id', 'by-id')
        },
      })
    })

    it('works with native event listeners', () => {
      byDriver({
        legacy: () => {
          let submitted = false

          cy.$$('form:first').get(0).addEventListener('submit', () => {
            submitted = true
          })

          cy.get('form:first').submit().then(() => {
            expect(submitted).to.be.true
          })
        },
        experimental: () => {
          attachListeners(['submit'])({ form: 'form:first' })

          cy.get('form:first').submit()
          cy.get('@form:submit').should('be.called')
        },
      })
    })

    it('bubbles up to the window', () => {
      byDriver({
        legacy: () => {
          let onsubmitCalled = false

          cy
          .window().then((win) => {
            win.onsubmit = () => {
              onsubmitCalled = true
            }
          })
          .get('form:first').submit().then(() => {
            expect(onsubmitCalled).to.be.true
          })
        },
        experimental: () => {
          cy.window().then((win) => {
            Reflect.set(win, 'onsubmit', cy.stub().as('onsubmit'))
          })

          cy.get('form:first').submit()
          cy.get('@onsubmit').should('be.called')
        },
      })
    })

    it('does not submit the form action is prevented default', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('form:first').parent().on('submit', (e) => {
            e.preventDefault()
          })

          cy
          .window()
          .then((win) => {
            const $win = $(win)

            // if we reach beforeunload we know the form
            // has been submitted
            $win.on('beforeunload', () => {
              done(new Error('submit event should not submit the form.'))

              return undefined
            })

            cy.get('form:first').submit().then(() => {
              $win.off('beforeunload')

              done()
            })
          })
        },
        experimental: () => {
          cy.get('form:first').parent().evaluate(([parent]: HTMLElement[]) => {
            parent.addEventListener('submit', (e) => e.preventDefault())
          })

          markPage()

          cy.get('form:first').submit()
          cy.evaluate(() => Reflect.get(window, '__notNavigated')).should('be.true')
          cy.then(() => done())
        },
      })
    })

    it('does not submit the form action returned false', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('form:first').parent().on('submit', (e) => {
            return false
          })

          cy
          .window()
          .then((win) => {
            const $win = $(win)

            // if we reach beforeunload we know the form
            // has been submitted
            $win.on('beforeunload', () => {
              done('submit event should not submit the form.')

              return undefined
            })

            cy.get('form:first').submit().then(() => {
              $win.off('beforeunload')

              done()
            })
          })
        },
        experimental: () => {
          cy.get('form:first').parent().evaluate(([parent]: HTMLElement[]) => {
            parent.addEventListener('submit', (e) => {
              e.preventDefault()
              e.stopPropagation()
            })
          })

          markPage()

          cy.get('form:first').submit()
          cy.evaluate(() => Reflect.get(window, '__notNavigated')).should('be.true')
          cy.then(() => done())
        },
      })
    })

    it('actually submits the form.', () => {
      byDriver({
        legacy: () => {
          let beforeunload = false

          cy
          .window().then((win) => {
            // if we reach beforeunload we know the form
            // has been submitted
            $(win).on('beforeunload', () => {
              beforeunload = true

              return undefined
            })
          })
          .get('form:first').submit().then(() => {
            expect(beforeunload).to.be.true
          })
        },
        experimental: () => {
          markPage()

          cy.get('form:first').submit()
          cy.evaluate(() => Reflect.get(window, '__notNavigated')).should('be.undefined')
        },
      })
    })

    // if we removed our submit handler this would fail.
    it('fires \'form:submitted event\'', () => {
      byDriver({
        legacy: () => {
          const $form = cy.$$('form:first')
          // we must rely on isReady already being pending here
          // because the submit method does not trigger beforeunload
          // synchronously.

          let submitted = false

          cy.on('form:submitted', (e) => {
            submitted = true

            expect(e.target).to.eq($form.get(0))
          })

          cy.get('form:first').submit().then(() => {
            expect(submitted).to.be.true
          })
        },
        experimental: () => {
          let submitted = false

          cy.on('form:submitted', () => {
            submitted = true
          })

          cy.get('form:first').submit().then(() => {
            expect(submitted).to.be.true
          })
        },
      })
    })

    it('does not fire \'form:submitted\' if default action is prevented', () => {
      byDriver({
        legacy: () => {
          let submitted = false

          cy.on('form:submitted', (e) => {
            submitted = true
          })

          cy.$$('form:first').on('submit', (e) => {
            e.preventDefault()
          })

          cy
          .get('form:first').submit().then(() => {
            expect(submitted).to.be.false
          })
        },
        experimental: () => {
          let submitted = false

          cy.on('form:submitted', (e) => {
            submitted = true
          })

          preventSubmit('form:first')

          cy
          .get('form:first').submit().then(() => {
            expect(submitted).to.be.false
          })
        },
      })
    })

    it('delays 50ms before resolving', () => {
      byDriver({
        legacy: () => {
          let setTimeout

          cy.$$('form:first').on('submit', (e) => {
            setTimeout = spyOnDriverSetTimeout()
          })

          cy.get('form:first').submit().then(() => {
            expect(setTimeout).to.be.calledWith(Cypress.sinon.match.func, 50)
          })
        },
        experimental: () => {
          // NOTE: the agent submits the form in the AUT, so the driver's own setTimeout has nothing to observe
        },
      })
    })

    it('increases the timeout delta', () => {
      byDriver({
        legacy: () => {
          cy.spy(cy, 'timeout')

          cy.get('form:first').submit().then(() => {
            expect(cy.timeout).to.be.calledWith(50, true)
          })
        },
        experimental: () => {
          // NOTE: the agent submits the form in the AUT, and the driver doesn't add the delay to the timeout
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
            cy.$$('form:first').submit(function () {
              _.delay(() => {
                $(this).addClass('submitted')
              }, 100)

              return false
            })

            cy.get('form:first').submit().should('have.class', 'submitted').then(function () {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('passed')
              expect(lastLog.get('ended')).to.be.true
            })
          },
          experimental: () => {
            cy.get('form:first').evaluate(([form]: HTMLFormElement[]) => {
              form.addEventListener('submit', (e) => {
                e.preventDefault()
                setTimeout(() => {
                  form.classList.add('submitted')
                }, 100)
              })
            })

            cy.get('form:first').submit().should('have.class', 'submitted').then(function () {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('passed')
              expect(lastLog.get('ended')).to.be.true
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

      it('is a child command', (done) => {
        cy.on('fail', () => {
          done()
        })

        cy.submit()
      })

      it('throws when non dom subject', (done) => {
        cy.on('fail', () => {
          done()
        })

        cy.noop({}).submit()
      })

      it('throws when subject isnt a form', function (done) {
        cy.on('fail', (err) => {
          const { lastLog } = this

          assertLogLength(this.logs, 2)
          expect(lastLog.get('error')).to.eq(err)
          expect(err.message).to.include('`cy.submit()` can only be called on a `<form>`. Your subject contains a: `<input id="input">`')
          expect(err.docsUrl).to.eq('https://on.cypress.io/submit')

          done()
        })

        cy.get('input').submit()
      })

      it('throws when subject is not in the document', (done) => {
        byDriver({
          legacy: () => {
            let submitted = 0

            const form = cy.$$('form:first').submit((e) => {
              submitted += 1
              form.remove()

              return false
            })

            cy.on('fail', (err) => {
              expect(submitted).to.eq(1)
              expect(err.message).to.include('`cy.submit()` failed because the page')

              done()
            })

            cy.get('form:first').submit().submit()
          },
          experimental: () => {
            const onSubmit = defineWindowStub('onFormSubmit', 'form:submit')

            // a locator finds its elements again for each command, so after the form is removed,
            // `form:first` would find the next form, and `#by-id` finds nothing
            cy.get('#by-id').evaluate(([form]: HTMLFormElement[]) => {
              form.addEventListener('submit', (e) => {
                e.preventDefault()
                window['onFormSubmit']()
                form.remove()
              })
            })

            cy.on('fail', (err) => {
              expect(onSubmit).to.be.calledOnce
              expect(err.message).to.include('`cy.submit()` failed because it requires a DOM element')

              done()
            })

            cy.get('#by-id').submit().submit()
          },
        })
      })

      it('throws when subject is a collection of elements', (done) => {
        byDriver({
          legacy: () => {
            const forms = cy.$$('form')

            // make sure we have more than 1 form.
            expect(forms.length).to.be.gt(1)

            cy.on('fail', (err) => {
              expect(err.message).to.include(`\`cy.submit()\` can only be called on a single \`form\`. Your subject contained ${forms.length} \`form\` elements.`)
              expect(err.docsUrl).to.eq('https://on.cypress.io/submit')

              done()
            })

            cy.get('form').submit()
          },
          experimental: () => {
            cy.get('form').its('length').should('be.gt', 1).then((num) => {
              cy.on('fail', (err) => {
                expect(err.message).to.include(`\`cy.submit()\` can only be called on a single \`form\`. Your subject contained ${num} \`form\` elements.`)
                expect(err.docsUrl).to.eq('https://on.cypress.io/submit')

                done()
              })

              cy.get('form').submit()
            })
          },
        })
      })

      it('logs once when not dom subject', function (done) {
        cy.on('fail', (err) => {
          const { lastLog } = this

          assertLogLength(this.logs, 1)
          expect(lastLog.get('error')).to.eq(err)

          done()
        })

        cy.submit()
      })

      it('eventually fails the assertion', function (done) {
        byDriver({
          legacy: () => {
            cy.$$('form:first').submit(() => {
              return false
            })

            cy.on('fail', (err) => {
              const { lastLog } = this

              expect(err.message).to.include(lastLog.get('error').message)
              expect(err.message).not.to.include('undefined')
              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('failed')
              expect(lastLog.get('error')).to.be.an.instanceof(chai.AssertionError)

              done()
            })

            cy.get('form:first').submit().should('have.class', 'submitted')
          },
          experimental: () => {
            preventSubmit('form:first')

            cy.on('fail', (err) => {
              const { lastLog } = this

              expect(err.message).to.include(lastLog.get('error').message)
              expect(err.message).not.to.include('undefined')
              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('failed')
              expect(lastLog.get('error')).to.be.an.instanceof(chai.AssertionError)

              done()
            })

            cy.get('form:first').submit().should('have.class', 'submitted')
          },
        })
      })

      it('does not log an additional log on failure', function (done) {
        byDriver({
          legacy: () => {
            cy.$$('form:first').submit(() => {
              return false
            })

            cy.on('fail', () => {
              assertLogLength(this.logs, 3)

              done()
            })

            cy.get('form:first').submit().should('have.class', 'submitted')
          },
          experimental: () => {
            preventSubmit('form:first')

            cy.on('fail', () => {
              assertLogLength(this.logs, 3)

              done()
            })

            cy.get('form:first').submit().should('have.class', 'submitted')
          },
        })
      })
    })

    describe('.log', () => {
      beforeEach(function () {
        cy.on('log:added', (attrs, log) => {
          if (log.get('name') === 'submit') {
            this.lastLog = log
          }
        })

        return null
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('form:first').submit({ log: false })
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

        cy.get('form:first').submit({ log: false })
        .then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog).to.be.undefined

          expect(hiddenLog).to.be.ok
          expect(hiddenLog.get('name'), 'log name').to.eq('submit')
          expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
          expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(2)
        })
      })

      it('logs immediately before resolving', () => {
        byDriver({
          legacy: () => {
            const $form = cy.$$('form:first')

            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'submit') {
                expect(log.get('state')).to.eq('pending')
                expect(log.get('$el').get(0)).to.eq($form.get(0))
              }
            })

            cy.get('form:first').submit()
          },
          experimental: () => {
            let expected = false

            // the log keeps the subject's locator as `remoteSubject` rather than an element in $el
            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'submit') {
                expect(log.get('state')).to.eq('pending')
                expect(log.remoteSubject?.selector).to.eq('form:first')
                expected = true
              }
            })

            cy.get('form:first').submit().then(() => {
              expect(expected).to.be.true
            })
          },
        })
      })

      it('provides $el', () => {
        byDriver({
          legacy: () => {
            cy.$$('form:first').submit(() => {
              return false
            })

            cy.get('form').first().submit().then(function ($form) {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('submit')
              expect(lastLog.get('$el')).to.eq($form)
            })
          },
          experimental: () => {
            preventSubmit('form:first')

            cy.get('form').first().submit().then(function ($form) {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('submit')
              // chai refuses to compare locators, since equal ones can find different elements
              expect(lastLog.remoteSubject === $form).to.be.true
            })
          },
        })
      })

      it('snapshots before submitted', function () {
        byDriver({
          legacy: () => {
            let expected = false

            cy.$$('form:first').submit(() => {
              return false
            })

            cy.$$('form').first().submit(() => {
              const { lastLog } = this

              expected = true

              expect(lastLog.get('snapshots').length).to.eq(1)
              expect(lastLog.get('snapshots')[0].name).to.eq('before')
              expect(lastLog.get('snapshots')[0].body).to.be.an('object')
            })

            cy.get('form').first().submit().then(() => {
              expect(expected).to.be.true
            })
          },
          experimental: () => {
            preventSubmit('form:first')

            // the submit handler runs in the AUT and can't read the log, so this checks the snapshot the
            // log took before the agent submitted. The server keeps the snapshot, and the log its id.
            cy.get('form').first().submit().then(function () {
              const { lastLog } = this

              expect(lastLog.get('snapshots')[0].name).to.eq('before')
              expect(lastLog.get('snapshots')[0].remote).to.be.an('object')
            })
          },
        })
      })

      it('snapshots after submitting', () => {
        byDriver({
          legacy: () => {
            cy.$$('form:first').submit(() => {
              return false
            })

            cy.get('form').first().submit().then(function ($form) {
              const { lastLog } = this

              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[1].name).to.eq('after')
              expect(lastLog.get('snapshots')[1].body).to.be.an('object')
            })
          },
          experimental: () => {
            preventSubmit('form:first')

            cy.get('form').first().submit().then(function () {
              const { lastLog } = this

              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[1].name).to.eq('after')
              expect(lastLog.get('snapshots')[1].remote).to.be.an('object')
            })
          },
        })
      })

      it('#consoleProps', () => {
        byDriver({
          legacy: () => {
            cy.$$('form:first').submit(() => {
              return false
            })

            cy.get('form').first().submit().then(function ($form) {
              const { lastLog } = this

              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'submit',
                type: 'command',
                props: {
                  'Applied To': lastLog.get('$el').get(0),
                  Elements: 1,
                },
              })
            })
          },
          experimental: () => {
            preventSubmit('form:first')

            cy.get('form').first().submit().then(function () {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'submit',
                type: 'command',
                props: {
                  'Applied To': '<form#by-id>',
                  Elements: 1,
                },
              })
            })
          },
        })
      })
    })
  })
})
