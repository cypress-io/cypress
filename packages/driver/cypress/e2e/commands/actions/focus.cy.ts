import { assertLogLength, attachFocusListeners, attachListeners, defineWindowStub } from '../../../support/utils'
import { byDriver } from '../../../support/driver'

const { _, $ } = Cypress

const getActiveElement = () => {
  return cy.state('document').activeElement
}

describe('src/cy/commands/actions/focus', () => {
  beforeEach(() => {
    cy.visit('/fixtures/dom.html')
  })

  context('#focus', () => {
    it('sends a focus event', () => {
      byDriver({
        legacy: () => {
          let focus = false

          cy.$$('#focus input').focus(() => {
            focus = true
          })

          cy.get('#focus input').focus().then(($input) => {
            expect(focus).to.be.true
            expect(getActiveElement()).to.eq($input.get(0))
          })
        },
        experimental: () => {
          attachFocusListeners({ input: '#focus input' })

          cy.get('#focus input').focus().should('have.focus')
          cy.get('@input:focus').should('be.called')
        },
      })
    })

    it('bubbles focusin event', () => {
      byDriver({
        legacy: () => {
          let focusin = false

          cy.$$('#focus').focusin(() => {
            focusin = true
          })

          cy.get('#focus input').focus().then(() => {
            expect(focusin).to.be.true
          })
        },
        experimental: () => {
          attachListeners(['focusin'])({ form: '#focus' })

          cy.get('#focus input').focus()
          cy.get('@form:focusin').should('be.called')
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/15294
    it('proxies focus event options', () => {
      byDriver({
        legacy: () => {
          // The browser will try to read the preventScroll option if present
          const optionGetter = cy.stub()
          const fakeOptions = Object.defineProperty({}, 'preventScroll', {
            get: optionGetter,
          })

          cy.get('#focus input').then(($input) => {
            $input[0].focus(fakeOptions)
            expect(optionGetter).to.be.calledOnce
          })
        },
        experimental: () => {
          cy.get('#focus input').evaluate(([input]: HTMLInputElement[]) => {
            let reads = 0

            input.focus(Object.defineProperty({}, 'preventScroll', {
              get: () => {
                reads += 1
              },
            }))

            return reads
          }).should('eq', 1)
        },
      })
    })

    it('manually blurs focused subject as a fallback', () => {
      byDriver({
        legacy: () => {
          let blurred = false

          cy.$$('input:first').blur(() => {
            blurred = true
          })

          cy
          .get('input:first').focus()
          .get('#focus input').focus()
          .then(() => {
            expect(blurred).to.be.true
          })
        },
        experimental: () => {
          attachListeners(['blur'])({ input: 'input:first' })

          cy
          .get('input:first').focus()
          .get('#focus input').focus()

          cy.get('@input:blur').should('be.called')
        },
      })
    })

    it('matches cy.focused()', () => {
      byDriver({
        legacy: () => {
          const button = cy.$$('#button')

          cy
          .get('#button').focus().focused()
          .then(($focused) => {
            expect($focused.get(0)).to.eq(button.get(0))
          })
        },
        experimental: () => {
          cy
          .get('#button').focus().focused()
          .should('have.id', 'button')
        },
      })
    })

    it('returns the original subject', () => {
      byDriver({
        legacy: () => {
          const button = cy.$$('#button')

          cy.get('#button').focus().then(($button) => {
            expect($button.get(0)).to.eq(button.get(0))
          })
        },
        experimental: () => {
          cy.get('#button').focus().should('have.id', 'button')
        },
      })
    })

    it('causes first focused element to receive blur', () => {
      byDriver({
        legacy: () => {
          let blurred = false

          cy.$$('input:first').blur(() => {
            blurred = true
          })

          cy
          .get('input:first').focus()
          .get('input:last').focus()
          .then(() => {
            expect(blurred).to.be.true
          })
        },
        experimental: () => {
          attachListeners(['blur'])({ input: 'input:first' })

          cy
          .get('input:first').focus()
          .get('input:last').focus()

          cy.get('@input:blur').should('be.called')
        },
      })
    })

    // https://allyjs.io/data-tables/focusable.html#footnote-3
    // body is focusable, but it will not steal focus away
    // from another activeElement or cause any focus or blur events
    // to fire
    it('can focus the body but does not fire focus or blur events', () => {
      byDriver({
        legacy: () => {
          let doc
          const { body } = (doc = cy.state('document'))

          let focused = false
          let blurred = false

          const onFocus = () => {
            focused = true
          }

          const onBlur = () => {
            blurred = true
          }

          cy
          .get('input:first').focus().then(($input) => {
            expect(doc.activeElement).to.eq($input.get(0))

            $input.get(0).addEventListener('blur', onBlur)
            body.addEventListener('focus', onFocus)

            cy.get('body').focus().then(() => {
              // should not have changed actual activeElement
              expect(doc.activeElement).to.eq($input.get(0))

              $input.get(0).removeEventListener('blur', onBlur)
              body.removeEventListener('focus', onFocus)

              expect(focused).to.be.false
              expect(blurred).to.be.false
            })
          })
        },
        experimental: () => {
          attachListeners(['blur'])({ input: 'input:first' })
          attachListeners(['focus'])({ body: 'body' })

          cy.get('input:first').focus().should('have.focus')
          cy.get('body').focus()
          cy.get('input:first').should('have.focus')

          cy.get('@body:focus').should('not.be.called')
          cy.get('@input:blur').should('not.be.called')
        },
      })
    })

    it('can focus the window but does not change activeElement or fire blur events', () => {
      byDriver({
        legacy: () => {
          const win = cy.state('window')
          const doc = cy.state('document')

          let focused = false
          let blurred = false

          const onFocus = () => {
            focused = true
          }

          const onBlur = () => {
            blurred = true
          }

          cy
          .get('input:first').focus().then(($input) => {
            expect(doc.activeElement).to.eq($input.get(0))

            $input.get(0).addEventListener('blur', onBlur)
            win.addEventListener('focus', onFocus)

            cy.window().focus().then(() => {
              // should not have changed actual activeElement
              expect(doc.activeElement).to.eq($input.get(0))

              $input.get(0).removeEventListener('blur', onBlur)
              win.removeEventListener('focus', onFocus)

              expect(focused).to.be.true
              expect(blurred).to.be.false
            })
          })
        },
        experimental: () => {
          attachListeners(['blur'])({ input: 'input:first' })
          defineWindowStub('onWindowFocus', 'window:focus')
          cy.window().evaluate((win: Window) => {
            win.addEventListener('focus', () => win['onWindowFocus']())
          })

          cy.get('input:first').focus().should('have.focus')
          cy.window().focus()
          cy.get('input:first').should('have.focus')

          cy.get('@window:focus').should('be.called')
          cy.get('@input:blur').should('not.be.called')
        },
      })
    })

    it('can focus [contenteditable]', () => {
      byDriver({
        legacy: () => {
          const ce = cy.$$('[contenteditable]:first')

          cy
          .get('[contenteditable]:first').focus()
          .focused().then(($ce) => {
            expect($ce.get(0)).to.eq(ce.get(0))
          })
        },
        experimental: () => {
          cy.get('[contenteditable]:first').focus()
          cy.get('[contenteditable]:first').should('have.focus')
        },
      })
    })

    it('can focus svg elements', () => {
      byDriver({
        legacy: () => {
          const onFocus = cy.stub()

          cy.$$('[data-cy=rect]').focus(onFocus)

          cy.get('[data-cy=rect]').focus().then(() => {
            expect(onFocus).to.be.calledOnce
          })
        },
        experimental: () => {
          attachListeners(['focus'])({ rect: '[data-cy=rect]' })

          cy.get('[data-cy=rect]').focus()
          cy.get('@rect:focus').should('be.calledOnce')
        },
      })
    })

    it('can focus on readonly inputs', () => {
      byDriver({
        legacy: () => {
          const onFocus = cy.stub()

          cy.$$('#readonly-attr').focus(onFocus)

          cy.get('#readonly-attr').focus().then(() => {
            expect(onFocus).to.be.calledOnce
          })
        },
        experimental: () => {
          attachListeners(['focus'])({ input: '#readonly-attr' })

          cy.get('#readonly-attr').focus()
          cy.get('@input:focus').should('be.calledOnce')
        },
      })
    })

    it('can focus element in nested shadow dom', () => {
      byDriver({
        legacy: () => {
          const onFocus = cy.stub()

          cy.visit('/fixtures/shadow-dom.html')
          cy.get('.shadow-5 + input', { includeShadowDom: true }).as('shadow-input').then(($el) => {
            $el.on('focus', onFocus)
          })

          cy.get('@shadow-input').focus().then(() => {
            expect(onFocus).to.be.calledOnce
          })
        },
        experimental: () => {
          cy.visit('/fixtures/shadow-dom.html')
          defineWindowStub('onShadowInputFocus', 'shadow-input:focus')
          cy.get('.shadow-5 + input', { includeShadowDom: true }).as('shadow-input').evaluate(([input]: HTMLInputElement[]) => {
            input.addEventListener('focus', () => window['onShadowInputFocus']())
          })

          cy.get('@shadow-input').focus()
          cy.get('@shadow-input:focus').should('be.calledOnce')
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
            cy.$$(':text:first').focus(function () {
              _.delay(() => {
                $(this).addClass('focused')
              }, 100)
            })
          },
          experimental: () => {
            cy.get(':text:first').evaluate(([input]: HTMLInputElement[]) => {
              input.addEventListener('focus', () => {
                setTimeout(() => {
                  input.classList.add('focused')
                }, 100)
              })
            })
          },
        })

        cy.get(':text:first').focus().should('have.class', 'focused').then(function () {
          const { lastLog } = this

          expect(lastLog.get('name')).to.eq('assert')
          expect(lastLog.get('state')).to.eq('passed')
          expect(lastLog.get('ended')).to.be.true
        })
      })
    })

    describe('.log', () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          if (attrs.name === 'focus') {
            this.lastLog = log
            this.logs.push(log)
          }
        })
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('input:first').focus({ log: false })

        cy.then(function () {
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

        cy.get('input:first').focus({ log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog).to.be.undefined

          expect(hiddenLog.get('name'), 'log name').to.eq('focus')
          expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
          expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(1)
        })
      })

      it('logs immediately before resolving', () => {
        byDriver({
          legacy: () => {
            const $input = cy.$$(':text:first')

            let expected = false

            // we can't end early here because our focus()
            // command will still be in flight and the promise
            // chain will get canceled before it gets attached
            // (besides the code will continue to run and create
            // side effects)
            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'focus') {
                expect(log.get('state')).to.eq('pending')
                expect(log.get('$el').get(0)).to.eq($input.get(0))
                expected = true
              }
            })

            cy.get(':text:first').focus().then(() => {
              expect(expected).to.be.true
            })
          },
          experimental: () => {
            let expected = false

            // the log keeps the subject's locator as `remoteSubject` rather than an element in $el
            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'focus') {
                expect(log.get('state')).to.eq('pending')
                expect(log.remoteSubject?.selector).to.eq(':text:first')
                expected = true
              }
            })

            cy.get(':text:first').focus().then(() => {
              expect(expected).to.be.true
            })
          },
        })
      })

      it('snapshots after clicking', () => {
        cy.get(':text:first').focus().then(function () {
          const { lastLog } = this

          expect(lastLog.get('snapshots').length).to.eq(1)
          expect(lastLog.get('snapshots')[0]).to.be.an('object')
        })
      })

      it('passes in $el', () => {
        byDriver({
          legacy: () => {
            cy.get('input:first').focus().then(function ($input) {
              const { lastLog } = this

              expect(lastLog.get('$el')).to.eq($input)
            })
          },
          experimental: () => {
            cy.get('input:first').focus().then(function ($input) {
              const { lastLog } = this

              // chai refuses to compare locators, since equal ones can find different elements
              expect(lastLog.remoteSubject === $input).to.be.true
            })
          },
        })
      })

      it('logs 2 focus event', () => {
        cy
        .get('input:first').focus()
        .get('button:first').focus().then(function () {
          assertLogLength(this.logs, 2)
        })
      })

      it('#consoleProps', () => {
        byDriver({
          legacy: () => {
            cy.get('input:first').focus().then(function ($input) {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'focus',
                type: 'command',
                props: {
                  'Applied To': $input.get(0),
                },
              })
            })
          },
          experimental: () => {
            cy.get('input:first').focus().then(function () {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'focus',
                type: 'command',
                props: {
                  'Applied To': '<input#input>',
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

      it('throws when not a dom subject', (done) => {
        cy.on('fail', () => {
          done()
        })

        cy.noop({}).focus()
      })

      it('throws when subject is not in the document', (done) => {
        byDriver({
          legacy: () => {
            let focused = 0

            const $input = cy.$$('input:first').focus((e) => {
              focused += 1
              $input.remove()

              return false
            })

            cy.on('fail', (err) => {
              expect(focused).to.eq(1)
              expect(err.message).to.include('`cy.focus()` failed because the page updated')

              done()
            })

            cy.get('input:first').focus().focus()
          },
          experimental: () => {
            const onFocus = defineWindowStub('onInputFocus', 'input:focus')

            // a locator finds its elements again for each command, so after the input is removed,
            // `input:first` would find the next input, and `#input` finds nothing
            cy.get('#input').evaluate(([input]: HTMLInputElement[]) => {
              input.addEventListener('focus', () => {
                window['onInputFocus']()
                input.remove()
              })
            })

            cy.on('fail', (err) => {
              expect(onFocus).to.be.calledOnce
              expect(err.message).to.include('`cy.focus()` failed because it requires a DOM element')

              done()
            })

            cy.get('#input').focus().focus()
          },
        })
      })

      it('throws when not a[href],link[href],button,input,select,textarea,[tabindex]', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include('`cy.focus()` can only be called on a valid focusable element. Your subject is a: `<form id="by-id">...</form>`')
          expect(err.docsUrl).to.eq('https://on.cypress.io/focus')

          done()
        })

        cy.get('form').focus()
      })

      it('throws when subject is a collection of elements', function (done) {
        byDriver({
          legacy: () => {
            cy
            .get('textarea,:text').then(function ($inputs) {
              this.num = $inputs.length

              return $inputs
            }).focus()

            cy.on('fail', (err) => {
              expect(err.message).to.include(`\`cy.focus()\` can only be called on a single element. Your subject contained ${this.num} elements.`)
              expect(err.docsUrl).to.eq('https://on.cypress.io/focus')

              done()
            })
          },
          experimental: () => {
            cy.get('textarea,:text').its('length').then((num) => {
              cy.on('fail', (err) => {
                expect(err.message).to.include(`\`cy.focus()\` can only be called on a single element. Your subject contained ${num} elements.`)
                expect(err.docsUrl).to.eq('https://on.cypress.io/focus')

                done()
              })

              cy.get('textarea,:text').focus()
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

        cy.focus()
      })

      // TODO: dont skip this
      it.skip('slurps up failed promises', (done) => {
        cy.timeout(1000)

        // we only want to test when the document
        // isnt in focus
        if (cy.state('document').hasFocus()) {
          done()

          return
        }

        // Preserved for later use.
        //
        // now = cy.now
        //
        // nowFn = (cmd) ->
        //   ## we stub cy.now so that when we're about to blur
        //   ## we cause isInDom to return false when its given
        //   ## the last input element
        //   if cmd is "blur"
        //     cy.stub(cy, "isInDom").returns(false)
        //
        //   now.apply(@, arguments)
        //
        // cy.stub(cy, "now").callsFake(nowFn)

        const $first = cy.$$('input:first')
        // Preserved for later use.
        // const $last = cy.$$('input:last')

        $first.on('focus', function () {
          return $(this).remove()
        })

        cy.on('fail', (err) => {
          expect(err.message).to.include('`cy.blur()` failed because this element')

          done()
        })

        // we remove the first element and then
        // focus on the 2nd.  the 2nd focus causes
        // a blur on the 1st element, which should
        // cause an error because its no longer in the DOM
        cy
        .get('input:first').focus()
        .get('input:last').focus()
        .then(() => {
          // sometimes hasFocus() returns false
          // even though its really in focus
          // in those cases, just pass
          // i cant come up with another way
          // to test this accurately
          done()
        })
      })

      it('eventually fails the assertion', function (done) {
        cy.on('fail', (err) => {
          const { lastLog } = this

          expect(err.message).to.include(lastLog.get('error').message)
          expect(err.message).not.to.include('undefined')
          expect(lastLog.get('name')).to.eq('assert')
          expect(lastLog.get('state')).to.eq('failed')
          expect(lastLog.get('error')).to.be.an.instanceof(chai.AssertionError)

          done()
        })

        cy.get(':text:first').focus().should('have.class', 'focused')
      })

      it('does not log an additional log on failure', function (done) {
        cy.on('fail', () => {
          assertLogLength(this.logs, 3)

          done()
        })

        cy.get(':text:first').focus().should('have.class', 'focused')
      })
    })
  })

  context('#blur', () => {
    it('should blur the originally focused element', () => {
      byDriver({
        legacy: () => {
          let blurred = false

          cy.$$('#focus input').blur(() => {
            blurred = true
          })

          cy.get('#focus').within(() => {
            cy
            .get('input').focus()
            .then(($input) => {
              expect(getActiveElement()).to.eq($input.get(0))
            }).get('button').focus()
            .then(($btn) => {
              expect(blurred).to.be.true
              expect(getActiveElement()).to.eq($btn.get(0))
            })
          })
        },
        experimental: () => {
          attachListeners(['blur'])({ input: '#focus input' })

          cy.get('#focus').within(() => {
            cy.get('input').focus().should('have.focus')
            cy.get('button').focus().should('have.focus')
          })

          cy.get('@input:blur').should('be.called')
        },
      })
    })

    it('sends a focusout event', () => {
      byDriver({
        legacy: () => {
          let focusout = false

          cy.$$('#focus').focusout(() => {
            focusout = true
          })

          cy.get('#focus input').focus().blur().then(() => {
            expect(focusout).to.be.true
          })
        },
        experimental: () => {
          attachListeners(['focusout'])({ form: '#focus' })

          cy.get('#focus input').focus().blur()
          cy.get('@form:focusout').should('be.called')
        },
      })
    })

    it('sends a blur event', () => {
      byDriver({
        legacy: () => {
          let blurred = false

          cy.$$('input:first').blur(() => {
            blurred = true
          })

          cy.get('input:first').focus().blur().then(() => {
            expect(blurred).to.be.true
          })
        },
        experimental: () => {
          attachListeners(['blur'])({ input: 'input:first' })

          cy.get('input:first').focus().blur()
          cy.get('@input:blur').should('be.called')
        },
      })
    })

    it('returns the original subject', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$('input:first')

          cy.get('input:first').focus().blur().then(($input) => {
            expect($input.get(0)).to.eq(input.get(0))
          })
        },
        experimental: () => {
          cy.get('input:first').focus().blur().should('have.id', 'input')
        },
      })
    })

    it('can blur the body but does not change activeElement or fire blur events', () => {
      byDriver({
        legacy: () => {
          const doc = cy.state('document')
          const { body } = doc

          let blurred = false

          const onBlur = () => {
            blurred = true
          }

          body.addEventListener('blur', onBlur)

          cy
          .get('body').blur().then(() => {
            expect(blurred).to.be.false
          }).get('input:first').focus().then(($input) => {
            cy
            .get('body').blur({ force: true })
            .then(() => {
              expect(doc.activeElement).to.eq($input.get(0))
              body.removeEventListener('blur', onBlur)

              expect(blurred).to.be.false
            })
          })
        },
        experimental: () => {
          attachListeners(['blur'])({ body: 'body' })

          cy.get('body').blur()
          cy.get('@body:blur').should('not.be.called')

          cy.get('input:first').focus()
          cy.get('body').blur({ force: true })
          cy.get('input:first').should('have.focus')
          cy.get('@body:blur').should('not.be.called')
        },
      })
    })

    it('can blur the window but does not change activeElement', () => {
      byDriver({
        legacy: () => {
          const win = cy.state('window')
          const doc = cy.state('document')

          let blurred = false

          const onBlur = () => {
            blurred = true
          }

          win.addEventListener('blur', onBlur)

          cy
          .window().blur().then(() => {
            expect(blurred).to.be.true
          }).get('input:first').focus().then(($input) => {
            cy
            .window().blur({ force: true })
            .then(() => {
              expect(doc.activeElement).to.eq($input.get(0))
              win.removeEventListener('blur', onBlur)
            })
          })
        },
        experimental: () => {
          defineWindowStub('onWindowBlur', 'window:blur')
          cy.window().evaluate((win: Window) => {
            win.addEventListener('blur', () => win['onWindowBlur']())
          })

          cy.window().blur()
          cy.get('@window:blur').should('be.called')

          cy.get('input:first').focus()
          cy.window().blur({ force: true })
          cy.get('input:first').should('have.focus')
        },
      })
    })

    it('can blur [contenteditable]', () => {
      byDriver({
        legacy: () => {
          const ce = cy.$$('[contenteditable]:first')

          cy
          .get('[contenteditable]:first').focus().blur().then(($ce) => {
            expect($ce.get(0)).to.eq(ce.get(0))
          })
        },
        experimental: () => {
          // the fixture's first [contenteditable] has no id, and its second is #contenteditable
          cy.get('[contenteditable]:first').focus().blur().should('match', '[contenteditable]:not(#contenteditable)')
        },
      })
    })

    it('can blur input[type=time]', () => {
      byDriver({
        legacy: () => {
          let blurred = false

          cy.$$('#time-without-value').blur(() => {
            blurred = true
          })

          cy
          .get('#time-without-value').focus().invoke('val', '03:15:00').blur()
          .then(() => {
            expect(blurred).to.be.true
          })
        },
        experimental: () => {
          attachListeners(['blur'])({ input: '#time-without-value' })

          cy.get('#time-without-value').focus().evaluate(([input]: HTMLInputElement[]) => {
            input.value = '03:15:00'
          })

          cy.get('#time-without-value').blur()
          cy.get('@input:blur').should('be.called')
        },
      })
    })

    it('can blur tabindex', () => {
      byDriver({
        legacy: () => {
          let blurred = false

          cy
          .$$('#comments').blur(() => {
            blurred = true
          }).get(0).focus()

          cy.get('#comments').blur().then(() => {
            expect(blurred).to.be.true
          })
        },
        experimental: () => {
          attachListeners(['blur'])({ comments: '#comments' })

          cy.get('#comments').evaluate(([comments]: HTMLTextAreaElement[]) => {
            comments.focus()
          })

          cy.get('#comments').blur()
          cy.get('@comments:blur').should('be.called')
        },
      })
    })

    it('can force blurring on a non-focused element', () => {
      byDriver({
        legacy: () => {
          let blurred = false

          cy.$$('input:first').blur(() => {
            blurred = true
          })

          cy
          .get('input:last').focus()
          .get('input:first').blur({ force: true })
          .then(() => {
            expect(blurred).to.be.true
          })
        },
        experimental: () => {
          attachListeners(['blur'])({ input: 'input:first' })

          cy
          .get('input:last').focus()
          .get('input:first').blur({ force: true })

          cy.get('@input:blur').should('be.called')
        },
      })
    })

    it('can force blurring when there is no focused element', () => {
      byDriver({
        legacy: () => {
          let blurred = false

          cy.$$('input:first').blur(() => {
            blurred = true
          })

          cy
          .focused().should('not.exist')
          .get('input:first').blur({ force: true })
          .then(() => {
            expect(blurred).to.be.true
          })
        },
        experimental: () => {
          attachListeners(['blur'])({ input: 'input:first' })

          cy
          .focused().should('not.exist')
          .get('input:first').blur({ force: true })

          cy.get('@input:blur').should('be.called')
        },
      })
    })

    it('can blur svg elements', () => {
      byDriver({
        legacy: () => {
          const onBlur = cy.stub()

          cy.$$('[data-cy=rect]').blur(onBlur)

          cy.get('[data-cy=rect]').focus().blur().then(() => {
            expect(onBlur).to.be.calledOnce
          })
        },
        experimental: () => {
          attachListeners(['blur'])({ rect: '[data-cy=rect]' })

          cy.get('[data-cy=rect]').focus().blur()
          cy.get('@rect:blur').should('be.calledOnce')
        },
      })
    })

    it('can blur element in nested shadow dom', () => {
      byDriver({
        legacy: () => {
          const onBlur = cy.stub()

          cy.visit('/fixtures/shadow-dom.html')
          cy.get('.shadow-5 + input', { includeShadowDom: true }).as('shadow-input').then(($el) => {
            $el.on('blur', onBlur).get(0).focus()
          })

          cy.get('@shadow-input').blur().then(() => {
            expect(onBlur).to.be.calledOnce
          })
        },
        experimental: () => {
          cy.visit('/fixtures/shadow-dom.html')
          defineWindowStub('onShadowInputBlur', 'shadow-input:blur')
          cy.get('.shadow-5 + input', { includeShadowDom: true }).as('shadow-input').evaluate(([input]: HTMLInputElement[]) => {
            input.addEventListener('blur', () => window['onShadowInputBlur']())
            input.focus()
          })

          cy.get('@shadow-input').blur()
          cy.get('@shadow-input:blur').should('be.calledOnce')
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
            cy.$$(':text:first').blur(function () {
              _.delay(() => {
                $(this).addClass('blured')
              }, 100)
            })
          },
          experimental: () => {
            cy.get(':text:first').evaluate(([input]: HTMLInputElement[]) => {
              input.addEventListener('blur', () => {
                setTimeout(() => {
                  input.classList.add('blured')
                }, 100)
              })
            })
          },
        })

        cy.get(':text:first').focus().blur().should('have.class', 'blured').then(function () {
          const { lastLog } = this

          expect(lastLog.get('name')).to.eq('assert')
          expect(lastLog.get('state')).to.eq('passed')
          expect(lastLog.get('ended')).to.be.true
        })
      })
    })

    describe('.log', () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          if (attrs.name === 'blur') {
            this.lastLog = log

            return this.logs.push(log)
          }
        })
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('input:first').focus().blur({ log: false })

        cy.then(function () {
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

        cy.get('input:first').focus().blur({ log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog).to.be.undefined

          expect(hiddenLog.get('name'), 'log name').to.eq('blur')
          expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
          expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(1)
        })
      })

      it('logs immediately before resolving', () => {
        byDriver({
          legacy: () => {
            const input = cy.$$(':text:first')

            let expected = false

            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'blur') {
                expect(log.get('state')).to.eq('pending')
                expect(log.get('$el').get(0)).to.eq(input.get(0))
                expected = true
              }
            })

            cy.get(':text:first').focus().blur().then(() => {
              expect(expected).to.be.true
            })
          },
          experimental: () => {
            let expected = false

            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'blur') {
                expect(log.get('state')).to.eq('pending')
                expect(log.remoteSubject?.selector).to.eq(':text:first')
                expected = true
              }
            })

            cy.get(':text:first').focus().blur().then(() => {
              expect(expected).to.be.true
            })
          },
        })
      })

      it('snapshots after clicking', () => {
        cy.get(':text:first').focus().blur().then(function () {
          const { lastLog } = this

          expect(lastLog.get('snapshots').length).to.eq(1)
          expect(lastLog.get('snapshots')[0]).to.be.an('object')
        })
      })

      it('passes in $el', () => {
        byDriver({
          legacy: () => {
            cy.get('input:first').focus().blur().then(function ($input) {
              const { lastLog } = this

              expect(lastLog.get('$el')).to.eq($input)
            })
          },
          experimental: () => {
            cy.get('input:first').focus().blur().then(function ($input) {
              const { lastLog } = this

              expect(lastLog.remoteSubject === $input).to.be.true
            })
          },
        })
      })

      it('logs 1 blur event', () => {
        cy.get('input:first').focus().blur().then(function () {
          assertLogLength(this.logs, 1)
        })
      })

      it('logs delta options for {force: true}', () => {
        cy.get('input:first').blur({ force: true }).then(function () {
          const { lastLog } = this

          expect(lastLog.get('message')).to.eq('{force: true}')
        })
      })

      it('#consoleProps', () => {
        byDriver({
          legacy: () => {
            cy.get('input:first').focus().blur().then(function ($input) {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'blur',
                type: 'command',
                props: {
                  'Applied To': $input.get(0),
                },
              })
            })
          },
          experimental: () => {
            cy.get('input:first').focus().blur().then(function () {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'blur',
                type: 'command',
                props: {
                  'Applied To': '<input#input>',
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

      it('throws when not a dom subject', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include('`cy.blur()` failed because it requires a DOM element')

          done()
        })

        cy.noop({}).blur()
      })

      it('throws when subject is not in the document', (done) => {
        byDriver({
          legacy: () => {
            let blurred = 0

            const $input = cy.$$('input:first').blur(() => {
              blurred += 1
              $input.focus(() => {
                $input.remove()

                return false
              })

              return false
            })

            cy.on('fail', (err) => {
              expect(blurred).to.eq(1)
              expect(err.message).to.include('`cy.blur()` failed because the page')
              expect(err.docsUrl).to.include('https://on.cypress.io/element-has-detached-from-dom')

              done()
            })

            cy.get('input:first').focus().blur().focus().blur()
          },
          experimental: () => {
            const onBlur = defineWindowStub('onInputBlur', 'input:blur')

            // a locator finds its elements again for each command, so after the input is removed,
            // `input:first` would find the next input, and `#input` finds nothing
            // removing the focused input blurs it again, which jQuery's .remove() kept the legacy handler from seeing
            cy.get('#input').evaluate(([input]: HTMLInputElement[]) => {
              input.addEventListener('blur', () => {
                window['onInputBlur']()
                input.addEventListener('focus', () => input.remove())
              }, { once: true })
            })

            cy.on('fail', (err) => {
              expect(onBlur).to.be.calledOnce
              expect(err.message).to.include('`cy.blur()` failed because it requires a DOM element')

              done()
            })

            cy.get('#input').focus().blur().focus().blur()
          },
        })
      })

      it('throws when subject is a collection of elements', (done) => {
        byDriver({
          legacy: () => {
            const num = cy.$$('textarea,:text').length

            cy.on('fail', (err) => {
              expect(err.message).to.include(`\`cy.blur()\` can only be called on a single element. Your subject contained ${num} elements.`)
              expect(err.docsUrl).to.include('https://on.cypress.io/blur')

              done()
            })

            cy.get('textarea,:text').blur()
          },
          experimental: () => {
            cy.get('textarea,:text').its('length').then((num) => {
              cy.on('fail', (err) => {
                expect(err.message).to.include(`\`cy.blur()\` can only be called on a single element. Your subject contained ${num} elements.`)
                expect(err.docsUrl).to.include('https://on.cypress.io/blur')

                done()
              })

              cy.get('textarea,:text').blur()
            })
          },
        })
      })

      it('throws when there isnt an activeElement', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include('`cy.blur()` can only be called when there is a currently focused element.')
          expect(err.docsUrl).to.include('https://on.cypress.io/blur')

          done()
        })

        cy.get('form:first').blur()
      })

      it('throws when blur is called on a non-active element', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include('`cy.blur()` can only be called on the focused element. Currently the focused element is a: `<input id="input">`')
          expect(err.docsUrl).to.include('https://on.cypress.io/blur')

          done()
        })

        cy.get('input:first').focus()

        cy.get('#button').blur()
      })

      it('logs delta options on error', function (done) {
        byDriver({
          legacy: () => {
            cy.$$('button:first').click(function () {
              $(this).remove()
            })

            cy.on('fail', () => {
              const { lastLog } = this

              expect(lastLog.get('message')).to.eq('{force: true}')

              done()
            })

            cy.get('button:first').click().blur({ force: true })
          },
          experimental: () => {
            // `button:first` would find the next button once this one is removed, and `#button` finds nothing
            cy.get('#button').evaluate(([button]: HTMLButtonElement[]) => {
              button.addEventListener('click', () => button.remove())
            })

            cy.on('fail', () => {
              const { lastLog } = this

              expect(lastLog.get('message')).to.eq('{force: true}')

              done()
            })

            cy.get('#button').click().blur({ force: true })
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

        cy.blur()
      })

      it('eventually fails the assertion', function (done) {
        cy.on('fail', (err) => {
          const { lastLog } = this

          expect(err.message).to.include(lastLog.get('error').message)
          expect(err.message).not.to.include('undefined')
          expect(lastLog.get('name')).to.eq('assert')
          expect(lastLog.get('state')).to.eq('failed')
          expect(lastLog.get('error')).to.be.an.instanceof(chai.AssertionError)

          done()
        })

        cy.get(':text:first').focus().blur().should('have.class', 'blured')
      })

      it('does not log an additional log on failure', function (done) {
        cy.on('fail', () => {
          assertLogLength(this.logs, 4)

          done()
        })

        cy.get(':text:first').focus().blur().should('have.class', 'blured')
      })

      it('can handle window w/length > 1 as a subject', () => {
        byDriver({
          legacy: () => {
            cy.window().should('have.length', 2).focus()
          },
          experimental: () => {
            cy.evaluate(() => window.length).should('eq', 2)
            cy.window().focus()
          },
        })
      })
    })
  })
})
