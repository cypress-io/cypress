import {
  assertLogLength,
  attachListeners,
  attachFocusListeners,
  attachMouseClickListeners,
  attachMouseHoverListeners,
  clickCommandLog,
  defineWindowStub,
  isFirefox,
  isWebKit,
  shouldBeCalled,
  shouldBeCalledOnce,
  shouldNotBeCalled,
} from '../../../support/utils'
import { byDriver } from '../../../support/driver'

const { _, $ } = Cypress

const attachContextmenuListeners = attachListeners(['contextmenu'])

// what a jQuery handler that returns false does: prevent the default and stop propagation
const cancelEvent = (selector: string, eventName: string) => {
  cy.get(selector).evaluate({ args: { eventName } }, ([el]: HTMLElement[], args) => {
    el.addEventListener(args.eventName, (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
  })
}

const getMidPoint = (el) => {
  const box = el.getBoundingClientRect()
  const midX = Math.ceil(box.left + box.width / 2 + el.ownerDocument.defaultView.scrollX)
  const midY = Math.ceil(box.top + box.height / 2 + el.ownerDocument.defaultView.scrollY)

  return { x: midX, y: midY }
}

describe('src/cy/commands/actions/rightclick', () => {
  beforeEach(() => {
    cy.visit('/fixtures/dom.html')
  })

  context('#rightclick', () => {
    it('can rightclick', () => {
      byDriver({
        legacy: () => {
          const el = cy.$$('button:first')

          attachMouseClickListeners({ el })
          attachContextmenuListeners({ el })

          cy.get('button:first').rightclick().should('have.focus')

          cy.getAll('el', 'pointerdown mousedown contextmenu pointerup mouseup').each(shouldBeCalled)
          cy.getAll('el', 'click').each(shouldNotBeCalled)

          cy.getAll('el', 'pointerdown mousedown').each((stub) => {
            expect(stub.firstCall.args[0]).to.containSubset({
              button: 2,
              buttons: 2,
              which: 3,
            })
          })

          cy.getAll('el', 'pointerup mouseup').each((stub) => {
            expect(stub.firstCall.args[0]).to.containSubset({
              button: 2,
              buttons: 0,
              which: 3,
            })
          })

          cy.getAll('el', 'contextmenu').each((stub) => {
            expect(stub.firstCall.args[0]).to.containSubset({
              altKey: false,
              bubbles: true,
              target: el.get(0),
              button: 2,
              buttons: 2,
              cancelable: true,
              data: undefined,
              detail: 0,
              handleObj: { type: 'contextmenu', origType: 'contextmenu', data: undefined },
              relatedTarget: null,
              shiftKey: false,
              type: 'contextmenu',
              view: cy.state('window'),
              which: 3,
            })
          })
        },
        experimental: () => {
          attachMouseClickListeners({ el: 'button:first' })
          attachContextmenuListeners({ el: 'button:first' })

          // the stubs get the event's primitive fields, so the listener reports what its target and view are
          defineWindowStub('onContextmenuTargets', 'el:contextmenu:targets')
          cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
            button.addEventListener('contextmenu', (e) => {
              window['onContextmenuTargets']({ target: e.target === button, view: e.view === window })
            })
          })

          cy.get('button:first').rightclick().should('have.focus')

          cy.getAll('el', 'pointerdown mousedown contextmenu pointerup mouseup').each(shouldBeCalled)
          cy.getAll('el', 'click').each(shouldNotBeCalled)

          cy.getAll('el', 'pointerdown mousedown').each((stub) => {
            expect(stub.firstCall.args[0]).to.containSubset({
              button: 2,
              buttons: 2,
              which: 3,
            })
          })

          cy.getAll('el', 'pointerup mouseup').each((stub) => {
            expect(stub.firstCall.args[0]).to.containSubset({
              button: 2,
              buttons: 0,
              which: 3,
            })
          })

          cy.getAll('el', 'contextmenu').each((stub) => {
            expect(stub.firstCall.args[0]).to.containSubset({
              altKey: false,
              bubbles: true,
              button: 2,
              buttons: 2,
              cancelable: true,
              detail: 0,
              relatedTarget: null,
              shiftKey: false,
              type: 'contextmenu',
              which: 3,
            })
          })

          cy.get('@el:contextmenu:targets').should('be.calledOnceWith', { target: true, view: true })
        },
      })
    })

    it('can rightclick disabled with force', () => {
      byDriver({
        legacy: () => {
          const el = cy.$$('input:first')
          .prop('disabled', true)

          attachMouseClickListeners({ el })
          attachFocusListeners({ el })
          attachContextmenuListeners({ el })

          cy.get('input:first').rightclick({ force: true })

          cy.getAll('el', 'mousedown contextmenu mouseup').each(shouldNotBeCalled)

          // On disabled inputs, pointer events are still fired in chrome, not in firefox or webkit
          cy.getAll('el', 'pointerdown pointerup').each(isFirefox || isWebKit ? shouldNotBeCalled : shouldBeCalled)
        },
        experimental: () => {
          cy.get('input:first').evaluate(([input]: HTMLInputElement[]) => {
            input.disabled = true
          })

          attachMouseClickListeners({ el: 'input:first' })
          attachFocusListeners({ el: 'input:first' })
          attachContextmenuListeners({ el: 'input:first' })

          cy.get('input:first').rightclick({ force: true })

          // On disabled inputs, pointer events are still fired in chrome, not in firefox or webkit
          cy.getAll('el', 'pointerdown pointerup').each(isFirefox || isWebKit ? shouldNotBeCalled : shouldBeCalled)

          cy.getAll('el', 'mousedown contextmenu mouseup').each(shouldNotBeCalled)
        },
      })
    })

    it('rightclick cancel contextmenu', () => {
      byDriver({
        legacy: () => {
          const el = cy.$$('button:first')

          // canceling contextmenu prevents the native contextmenu
          // likely we want to call attention to this, since we cannot
          // reproduce the native contextmenu
          el.on('contextmenu', () => false)

          attachMouseClickListeners({ el })
          attachFocusListeners({ el })
          attachContextmenuListeners({ el })

          cy.get('button:first').rightclick().should('have.focus')

          cy.getAll('el', 'pointerdown mousedown contextmenu pointerup mouseup').each(shouldBeCalled)
          cy.getAll('el', 'click').each(shouldNotBeCalled)
        },
        experimental: () => {
          // canceling contextmenu prevents the native contextmenu
          // likely we want to call attention to this, since we cannot
          // reproduce the native contextmenu
          cancelEvent('button:first', 'contextmenu')

          attachMouseClickListeners({ el: 'button:first' })
          attachFocusListeners({ el: 'button:first' })
          attachContextmenuListeners({ el: 'button:first' })

          cy.get('button:first').rightclick().should('have.focus')

          cy.getAll('el', 'pointerdown mousedown contextmenu pointerup mouseup').each(shouldBeCalled)
          cy.getAll('el', 'click').each(shouldNotBeCalled)
        },
      })
    })

    it('rightclick cancel mousedown', () => {
      byDriver({
        legacy: () => {
          const el = cy.$$('button:first')

          el.on('mousedown', () => false)

          attachMouseClickListeners({ el })
          attachFocusListeners({ el })
          attachContextmenuListeners({ el })

          cy.get('button:first').rightclick().should('not.have.focus')

          cy.getAll('el', 'pointerdown mousedown contextmenu pointerup mouseup').each(shouldBeCalled)
          cy.getAll('el', 'focus click').each(shouldNotBeCalled)
        },
        experimental: () => {
          cancelEvent('button:first', 'mousedown')

          attachMouseClickListeners({ el: 'button:first' })
          attachFocusListeners({ el: 'button:first' })
          attachContextmenuListeners({ el: 'button:first' })

          cy.get('button:first').rightclick().should('not.have.focus')

          cy.getAll('el', 'pointerdown mousedown contextmenu pointerup mouseup').each(shouldBeCalled)
          cy.getAll('el', 'focus click').each(shouldNotBeCalled)
        },
      })
    })

    it('rightclick cancel pointerdown', () => {
      byDriver({
        legacy: () => {
          const el = cy.$$('button:first')

          el.on('pointerdown', () => false)

          attachMouseClickListeners({ el })
          attachFocusListeners({ el })
          attachContextmenuListeners({ el })

          cy.get('button:first').rightclick()

          cy.getAll('el', 'pointerdown pointerup contextmenu').each(shouldBeCalled)
          cy.getAll('el', 'mousedown mouseup').each(shouldNotBeCalled)
        },
        experimental: () => {
          cancelEvent('button:first', 'pointerdown')

          attachMouseClickListeners({ el: 'button:first' })
          attachFocusListeners({ el: 'button:first' })
          attachContextmenuListeners({ el: 'button:first' })

          cy.get('button:first').rightclick()

          cy.getAll('el', 'pointerdown pointerup contextmenu').each(shouldBeCalled)
          cy.getAll('el', 'mousedown mouseup').each(shouldNotBeCalled)
        },
      })
    })

    it('rightclick remove el on pointerdown', () => {
      byDriver({
        legacy: () => {
          const el = cy.$$('button:first')

          el.on('pointerdown', () => el.get(0).remove())

          attachMouseClickListeners({ el })
          attachFocusListeners({ el })
          attachContextmenuListeners({ el })

          cy.get('button:first').rightclick().should('not.exist')

          cy.getAll('el', 'pointerdown').each(shouldBeCalled)
          cy.getAll('el', 'mousedown mouseup contextmenu pointerup').each(shouldNotBeCalled)
        },
        experimental: () => {
          cy.get('#button').evaluate(([button]: HTMLButtonElement[]) => {
            button.addEventListener('pointerdown', () => button.remove())
          })

          attachMouseClickListeners({ el: '#button' })
          attachFocusListeners({ el: '#button' })
          attachContextmenuListeners({ el: '#button' })

          // a locator finds its elements again, so `button:first` would find the next button once this one is removed
          cy.get('#button').rightclick().should('not.exist')

          cy.getAll('el', 'pointerdown').each(shouldBeCalled)
          cy.getAll('el', 'mousedown mouseup contextmenu pointerup').each(shouldNotBeCalled)
        },
      })
    })

    it('rightclick remove el on mouseover', () => {
      byDriver({
        legacy: () => {
          const el = cy.$$('button:first')
          .css({
            transform: 'translateY(-50px)',
          })
          const el2 = cy.$$('div#tabindex')

          el.on('mouseover', () => el.get(0).remove())

          attachMouseClickListeners({ el, el2 })
          attachMouseHoverListeners({ el, el2 })
          attachFocusListeners({ el, el2 })
          attachContextmenuListeners({ el, el2 })

          cy.get('button:first').rightclick().should('not.exist')
          cy.get('div#tabindex').should('have.focus')

          cy.getAll('el', 'pointerover mouseover').each(shouldBeCalledOnce)
          cy.getAll('el', 'pointerdown mousedown pointerup mouseup contextmenu').each(shouldNotBeCalled)
          cy.getAll('el2', 'focus pointerdown pointerup contextmenu').each(shouldBeCalled)
        },
        experimental: () => {
          cy.get('#button').evaluate(([button]: HTMLButtonElement[]) => {
            button.style.transform = 'translateY(-50px)'
            button.addEventListener('mouseover', () => button.remove())
          })

          attachMouseClickListeners({ el: '#button', el2: 'div#tabindex' })
          attachMouseHoverListeners({ el: '#button', el2: 'div#tabindex' })
          attachFocusListeners({ el: '#button', el2: 'div#tabindex' })
          attachContextmenuListeners({ el: '#button', el2: 'div#tabindex' })

          cy.get('#button').rightclick().should('not.exist')
          cy.get('div#tabindex').should('have.focus')

          cy.getAll('el', 'pointerover mouseover').each(shouldBeCalledOnce)
          cy.getAll('el2', 'focus pointerdown pointerup contextmenu').each(shouldBeCalled)
          cy.getAll('el', 'pointerdown mousedown pointerup mouseup contextmenu').each(shouldNotBeCalled)
        },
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
      })

      it('throws when not a dom subject', (done) => {
        cy.on('fail', () => {
          done()
        })

        cy.rightclick()
      })

      it('logs once when not dom subject', function (done) {
        cy.on('fail', (err) => {
          const { lastLog } = this

          assertLogLength(this.logs, 1)
          expect(lastLog.get('error')).to.eq(err)

          done()
        })

        cy.rightclick()
      })

      it('throws when any member of the subject isnt visible', function (done) {
        byDriver({
          legacy: () => {
            cy.timeout(300)
            cy.$$('#three-buttons button').show().last().hide()

            cy.on('fail', (err) => {
              const { lastLog } = this

              assertLogLength(this.logs, 4)
              expect(lastLog.get('error')).to.eq(err)
              expect(err.message).to.include('`cy.rightclick()` failed because this element is not visible')

              done()
            })

            cy.get('#three-buttons button').rightclick({ multiple: true })
          },
          experimental: () => {
            cy.timeout(300)
            cy.get('#three-buttons button', { log: false }).evaluate({ log: false }, (buttons: HTMLButtonElement[]) => {
              buttons.forEach((button) => {
                button.style.display = ''
              })

              buttons[buttons.length - 1].style.display = 'none'
            })

            cy.on('fail', (err) => {
              const { lastLog } = this

              assertLogLength(this.logs, 4)
              expect(lastLog.get('error')).to.eq(err)
              expect(err.message).to.include('`cy.rightclick()` failed because this element is not visible')

              done()
            })

            cy.get('#three-buttons button').rightclick({ multiple: true })
          },
        })
      })
    })

    describe('.log', () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          this.lastLog = log

          this.logs.push(log)
        })
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('button:first').rightclick({ log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog.get('name'), 'log name').to.not.eq('rightclick')
          expect(hiddenLog).to.be.undefined
        })
      })

      it('can send hidden log when protocol is enabled', function () {
        cy.state('isProtocolEnabled', true)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('button:first').rightclick({ log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog.get('name'), 'log name').to.not.eq('rightclick')
          expect(hiddenLog.get('name'), 'log name').to.eq('rightclick')
          expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
          expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(2)
        })
      })

      // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
      it('logs immediately before resolving', (done) => {
        byDriver({
          legacy: () => {
            const $button = cy.$$('button:first')

            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'rightclick') {
                expect(log.get('state')).to.eq('pending')
                expect(log.get('$el').get(0)).to.eq($button.get(0))

                done()
              }
            })

            cy.get('button:first').rightclick()
          },
          experimental: () => {
            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'rightclick') {
                expect(log.get('state')).to.eq('pending')
                // the log keeps the subject's locator as `remoteSubject` rather than an element in $el
                expect(log.remoteSubject?.selector).to.eq('button:first')

                done()
              }
            })

            cy.get('button:first').rightclick()
          },
        })
      })

      it('snapshots after clicking', () => {
        cy.get('button:first').rightclick().then(function () {
          const { lastLog } = this

          expect(lastLog.get('snapshots')).to.have.length(2)
          expect(lastLog.get('snapshots')[0]).to.containSubset({ name: 'before' })
          expect(lastLog.get('snapshots')[1]).to.containSubset({ name: 'after' })
        })
      })

      it('returns only the $el for the element of the subject that was rightclicked', () => {
        byDriver({
          legacy: () => {
            const rightclicks: any[] = []

            // append two buttons
            const $button = () => {
              return $(`<button class='rightclicks'>rightclick</button`)
            }

            cy.$$('body').append($button()).append($button())

            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'rightclick') {
                rightclicks.push(log)
              }
            })

            cy.get('button.rightclicks').rightclick({ multiple: true }).then(($buttons) => {
              expect($buttons.length).to.eq(2)
              expect(rightclicks.length).to.eq(2)

              expect(rightclicks[1].get('$el').get(0)).to.eq($buttons.last().get(0))
            })
          },
          experimental: () => {
            const rightclicks: any[] = []

            cy.get('body').evaluate(([body]: HTMLBodyElement[]) => {
              for (let i = 0; i < 2; i++) {
                const button = document.createElement('button')

                button.className = 'rightclicks'
                button.textContent = 'rightclick'
                button.id = i === 1 ? 'last-rightclick' : ''
                body.append(button)
              }
            })

            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'rightclick') {
                rightclicks.push(log)
              }
            })

            cy.get('button.rightclicks').rightclick({ multiple: true }).should('have.length', 2).then(() => {
              expect(rightclicks.length).to.eq(2)

              cy.wrap(rightclicks[1].remoteSubject).should('have.length', 1).and('have.id', 'last-rightclick')
            })
          },
        })
      })

      it('logs only 1 rightclick event', () => {
        const logs: any[] = []

        cy.on('log:added', (attrs, log) => {
          if (log.get('name') === 'rightclick') {
            logs.push(log)
          }
        })

        cy.get('button:first').rightclick().then(() => {
          expect(logs.length).to.eq(1)
        })
      })

      it('#consoleProps', function () {
        byDriver({
          legacy: () => {
            cy.on('log:added', (attrs, log) => {
              this.log = log
            })

            cy.get('button').first().rightclick().then(function ($btn) {
              const { lastLog } = this

              const midpoint = getMidPoint($btn[0])
              const consoleProps = lastLog.invoke('consoleProps')

              expect(consoleProps).to.containSubset({
                name: 'rightclick',
                type: 'command',
                'table': {},
              })

              expect(consoleProps.props).to.containSubset({
                'Applied To': {},
                'Elements': 1,
                'Coords': midpoint,
              })

              const tables = _.map(consoleProps.table, (x) => x())

              expect(tables).to.containSubset([
                {
                  'name': 'Mouse Events',
                  'data': [
                    {
                      'Event Type': 'pointerover',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                    },
                    {
                      'Event Type': 'mouseover',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                    },
                    {
                      'Event Type': 'pointermove',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                    },
                    {
                      'Event Type': 'mousemove',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                    },

                    {
                      'Event Type': 'pointerdown',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },
                    {
                      'Event Type': 'mousedown',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },
                    {
                      'Event Type': 'pointerup',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },
                    {
                      'Event Type': 'mouseup',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },

                    {
                      'Event Type': 'contextmenu',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },
                  ],
                },
              ])
            })
          },
          experimental: () => {
            cy.on('log:added', (attrs, log) => {
              this.log = log
            })

            cy.get('button').first().rightclick().evaluate({ log: false }, ([btn]: HTMLButtonElement[]) => {
              const box = btn.getBoundingClientRect()

              return {
                x: Math.ceil(box.left + box.width / 2 + window.scrollX),
                y: Math.ceil(box.top + box.height / 2 + window.scrollY),
              }
            }).then(function (midpoint) {
              const { lastLog } = this

              const consoleProps = lastLog.invoke('consoleProps')

              expect(consoleProps).to.containSubset({
                name: 'rightclick',
                type: 'command',
                'table': {},
              })

              expect(consoleProps.props).to.containSubset({
                'Applied To': {},
                'Elements': 1,
                'Coords': midpoint,
              })

              const tables = _.map(consoleProps.table, (x) => x())

              expect(tables).to.containSubset([
                {
                  'name': 'Mouse Events',
                  'data': [
                    {
                  'Event Type': 'pointerover',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'mouseover',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'pointermove',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'mousemove',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },

                {
                  'Event Type': 'pointerdown',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mousedown',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'pointerup',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mouseup',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },

                {
                  'Event Type': 'contextmenu',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                  ],
                },
              ])
            })
          },
        })
      })

      it('can print table of keys on rightclick', () => {
        // @ts-expect-error - TODO: console isn't recognized on top for some reason
        const spyTableName = cy.spy(top.console, 'group')
        // @ts-expect-error - TODO: console isn't recognized on top for some reason
        const spyTableData = cy.spy(top.console, 'table')

        cy.get('input:first').rightclick()

        clickCommandLog('click')
        .then(() => {
          expect(spyTableName).calledWith('Mouse Events')
          expect(spyTableData).calledOnce
          expect(spyTableData.lastCall.args[0]).property('8').includes({ 'Event Type': 'contextmenu' })
        })
      })
    })
  })
})

describe('shadow dom', () => {
  beforeEach(() => {
    cy.visit('/fixtures/shadow-dom.html')
  })

  it('composes right click events', (done) => {
    byDriver({
      legacy: () => {
        const el = cy.$$('#shadow-element-3')[0].shadowRoot?.querySelector('p')

        cy.$$('#parent-of-shadow-container-0').on('contextmenu', () => {
          done()
        })

        cy
        .get(`.${el?.className}`, { includeShadowDom: true })
        .rightclick()
      },
      experimental: () => {
        attachContextmenuListeners({ parent: '#parent-of-shadow-container-0' })

        cy.get('#shadow-element-3').shadow().find('p').invoke('getAttribute', 'class').then((className) => {
          cy
          .get(`.${className}`, { includeShadowDom: true })
          .rightclick()
        })

        cy.get('@parent:contextmenu').should('be.called').then(() => done())
      },
    })
  })
})
