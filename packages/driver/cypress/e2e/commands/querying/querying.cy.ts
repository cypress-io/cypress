import { assertLogLength } from '../../../support/utils'
import { byDriver } from '../../../support/driver'

const { _, $, Promise } = Cypress

const appendToAutBody = (html: string) => {
  cy.get('body', { log: false }).evaluate({ log: false, args: { markup: html } }, ([body]: HTMLElement[], { markup }: { markup: string }) => {
    body.insertAdjacentHTML('beforeend', markup)
  })
}

describe('src/cy/commands/querying', () => {
  beforeEach(() => {
    cy.visit('/fixtures/dom.html')
  })

  context('#get', {
    defaultCommandTimeout: 200,
  }, () => {
    it('finds by selector', () => {
      byDriver({
        legacy: () => {
          const list = cy.$$('#list')

          cy.get('#list').then(($list) => {
            expect($list.get(0)).to.eq(list.get(0))
          })
        },
        experimental: () => {
          cy.get('#list')
          .evaluate(([list]: HTMLElement[]) => list === document.getElementById('list'))
          .should('be.true')
        },
      })
    })

    describe('should throw when timeout is not a number', () => {
      const options = { timeout: {} }
      const getErrMsgForTimeout = (timeout) => `\`cy.get()\` only accepts a \`number\` for its \`timeout\` option. You passed: \`${timeout}\``

      _.each([{}, 'abc', null, NaN, false, []], (value) => {
        it(`timeout throws if passed anything other invalid arg, such as: ${value}`, (done) => {
          // @ts-expect-error - testing invalid timeout value
          options.timeout = value
          // @ts-expect-error - testing invalid timeout value
          cy.get('#some-el', options)
          cy.on('fail', (err) => {
            expect(err.message).to.eq(getErrMsgForTimeout(options.timeout))
            done()
          })
        })
      })
    })

    it('should timeout when element can\'t be found', (done) => {
      cy.get('#some-el', { timeout: 100 })
      cy.on('fail', (err) => {
        expect(err.message).to.contain('Timed out retrying after 100ms')
        done()
      })
    })

    it('can increase the timeout', () => {
      byDriver({
        legacy: () => {
          const missingEl = $('<div />', { id: 'missing-el' })

          cy.on('command:retry', _.after(2, (options) => {
            // make sure runnableTimeout is 10secs
            expect(options._runnableTimeout).to.eq(10000)

            // we shouldnt have a timer either
            cy.$$('body').append(missingEl)
          }))

          cy.get('#missing-el', { timeout: 10000 })
        },
        experimental: () => {
          // the element appears after the default timeout, so the command only finds it with the longer one
          cy.get('body').evaluate(([body]: HTMLElement[]) => {
            setTimeout(() => {
              body.insertAdjacentHTML('beforeend', '<div id="missing-el"></div>')
            }, 400)
          })

          cy.get('#missing-el', { timeout: 10000 })
        },
      })
    })

    it('does not factor in the total time the test has been running', () => {
      byDriver({
        legacy: () => {
          const missingEl = $('<div />', { id: 'missing-el' })

          cy.on('command:retry', _.after(2, () => {
            cy.$$('body').append(missingEl)
          }))

          const defaultCommandTimeout = Cypress.config('defaultCommandTimeout')

          // in this example our test has been running 300ms
          // but the default command timeout is below this amount,
          // and the test still passes because the timeout is only
          // into each command and not the total overall running time
          cy
          .wait(defaultCommandTimeout + 100)
          .get('#missing-el', { timeout: defaultCommandTimeout + 50 })
          // it should reset the timeout back
          // to 200 after successfully finishing 'get' method
          .then(() => {
            expect(cy.timeout()).to.eq(defaultCommandTimeout)
          })
        },
        experimental: () => {
          const defaultCommandTimeout = Cypress.config('defaultCommandTimeout')

          // the element appears after the wait, within the get's own timeout but past the test's total time
          cy.get('body').evaluate({ args: { delay: defaultCommandTimeout + 150 } }, ([body]: HTMLElement[], { delay }: { delay: number }) => {
            setTimeout(() => {
              body.insertAdjacentHTML('beforeend', '<div id="missing-el"></div>')
            }, delay)
          })

          cy
          .wait(defaultCommandTimeout + 100)
          .get('#missing-el', { timeout: defaultCommandTimeout + 50 })
          .then(() => {
            expect(cy.timeout()).to.eq(defaultCommandTimeout)
          })
        },
      })
    })

    it('cancels existing promises', (done) => {
      cy.stub(Cypress.runner, 'stop')

      let retrys = 0

      const stop = _.after(2, () => {
        Cypress.stop()
      })

      cy.on('stop', () => {
        _.delay(() => {
          expect(retrys).to.eq(2)

          done()
        }, 100)
      })

      cy.on('command:retry', () => {
        retrys += 1

        stop()
      })

      cy.get('doesNotExist')
    })

    it('respects null withinSubject', () => {
      cy.get('#list').within(() => {
        cy.get('#upper', { withinSubject: null })
      })
    })

    describe('custom elements', () => {
      // <foobarbazquux>custom element</foobarbazquux>

      it('can get a custom element', () => {
        cy.get('foobarbazquux').should('contain', 'custom element')
      })

      it('can alias a custom element', () => {
        cy
        .get('foobarbazquux:last').as('foo')
        .get('div:first')
        .get('@foo').should('contain', 'custom element')
      })

      it('can find a custom alias again when detached from DOM', () => {
        byDriver({
          legacy: () => {
            cy
            .get('foobarbazquux:last').as('foo')
            .then(() => {
            // remove the existing foobarbazquux
              cy.$$('foobarbazquux').remove()

              // and cause it to be re-rendered
              cy.$$('body').append(cy.$$('<foobarbazquux>asdf</foobarbazquux>'))
            }).get('@foo').should('contain', 'asdf')
          },
          experimental: () => {
            cy.get('foobarbazquux:last').as('foo')

            cy.get('body').evaluate(([body]: HTMLElement[]) => {
              body.querySelectorAll('foobarbazquux').forEach((el) => el.remove())
              body.insertAdjacentHTML('beforeend', '<foobarbazquux>asdf</foobarbazquux>')
            })

            cy.get('@foo').should('contain', 'asdf')
          },
        })
      })

      // https://github.com/cypress-io/cypress/issues/4373
      it('can get a custom element when the framework patches Node.prototype', () => {
        cy.visit('/fixtures/issue-4373.html')
        cy.get('lightning-badge')
      })
    })

    describe('should(\'exist\')', {
      defaultCommandTimeout: 1000,
    }, () => {
      it('waits until button exists', () => {
        byDriver({
          legacy: () => {
            cy.on('command:retry', _.after(3, () => {
              cy.$$('body').append($('<div id=\'missing-el\'>missing el</div>'))
            }))

            cy.get('#missing-el').should('exist')
          },
          experimental: () => {
            cy.get('body').evaluate(([body]: HTMLElement[]) => {
              setTimeout(() => {
                body.insertAdjacentHTML('beforeend', '<div id=\'missing-el\'>missing el</div>')
              }, 300)
            })

            cy.get('#missing-el').should('exist')
          },
        })
      })
    })

    describe('should(\'not.exist\')', () => {
      it('waits until button does not exist', () => {
        byDriver({
          legacy: () => {
            cy.timeout(500, true)

            cy.on('command:retry', _.after(2, () => {
              cy.$$('#button').remove()
            }))

            cy.get('#button').should('not.exist')
          },
          experimental: () => {
            cy.timeout(500, true)

            cy.get('#button').evaluate(([button]: HTMLElement[]) => {
              setTimeout(() => button.remove(), 100)
            })

            cy.get('#button').should('not.exist')
          },
        })
      })

      it('returns null when cannot find element', () => {
        cy.get('#missing-el').should('not.exist').then(($el) => {
          expect($el).to.be.null
        })
      })

      it('retries until cannot find element', () => {
        byDriver({
          legacy: () => {
            // add 500ms to the delta
            cy.timeout(500, true)

            const retry = _.after(3, () => {
              cy.$$('#list li:last').remove()
            })

            cy.on('command:retry', retry)

            cy.get('#list li:last').should('not.exist').then(($el) => {
              expect($el).to.be.null
            })
          },
          experimental: () => {
            // add 500ms to the delta
            cy.timeout(500, true)

            cy.get('#list li').evaluate((items: HTMLElement[]) => {
              setTimeout(() => items.forEach((item) => item.remove()), 100)
            })

            cy.get('#list li:last').should('not.exist').then(($el) => {
              expect($el).to.be.null
            })
          },
        })
      })
    })

    describe('visibility is unopinionated', () => {
      it('finds invisible elements by default', () => {
        byDriver({
          legacy: () => {
            const button = cy.$$('#button').hide()

            cy.get('#button').then(($button) => {
              expect($button.get(0)).to.eq(button.get(0))
            })
          },
          experimental: () => {
            cy.get('#button').evaluate(([button]: HTMLElement[]) => {
              button.style.display = 'none'
            })

            cy.get('#button').should('have.id', 'button').and('not.be.visible')
          },
        })
      })
    })

    describe('should(\'not.be.visible\')', () => {
      it('returns invisible element', () => {
        byDriver({
          legacy: () => {
            const button = cy.$$('#button').hide()

            // cy.get("#button").then ($button) ->
            // expect($button).not.to.be.visible

            cy.get('#button').should('not.be.visible').then(($button) => {
              expect($button.get(0)).to.eq(button.get(0))
            })
          },
          experimental: () => {
            cy.get('#button').evaluate(([button]: HTMLElement[]) => {
              button.style.display = 'none'
            })

            cy.get('#button').should('not.be.visible').and('have.id', 'button')
          },
        })
      })

      it('retries until element is invisible', () => {
        byDriver({
          legacy: () => {
            // add 500ms to the delta
            cy.timeout(500, true)

            let button = null

            const retry = _.after(3, () => {
              // @ts-expect-error TODO: Figure out types for this
              button = cy.$$('#button').hide()
            })

            cy.on('command:retry', retry)

            cy.get('#button').should('not.be.visible').then(($button) => {
              // @ts-expect-error TODO: Figure out types for this
              expect($button.get(0)).to.eq(button?.get(0))
            })
          },
          experimental: () => {
            // add 500ms to the delta
            cy.timeout(500, true)

            cy.get('#button').evaluate(([button]: HTMLElement[]) => {
              setTimeout(() => {
                button.style.display = 'none'
              }, 100)
            })

            cy.get('#button').should('not.be.visible').and('have.id', 'button')
          },
        })
      })
    })

    describe('should(\'be.visible\')', () => {
      it('returns visible element', () => {
        byDriver({
          legacy: () => {
            const button = cy.$$('#button')

            cy.get('#button').should('be.visible').then(($button) => {
              expect($button.get(0)).to.eq(button.get(0))
            })
          },
          experimental: () => {
            cy.get('#button').should('be.visible').and('have.id', 'button')
          },
        })
      })

      it('retries until element is visible', () => {
        byDriver({
          legacy: () => {
            // add 500ms to the delta
            cy.timeout(500, true)

            const button = cy.$$('#button').hide()

            const retry = _.after(3, () => {
              button.show()
            })

            cy.on('command:retry', retry)

            cy.get('#button').should('be.visible').then(($button) => {
              expect($button.get(0)).to.eq(button.get(0))
            })
          },
          experimental: () => {
            // add 500ms to the delta
            cy.timeout(500, true)

            cy.get('#button').evaluate(([button]: HTMLElement[]) => {
              button.style.display = 'none'
              setTimeout(() => {
                button.style.display = ''
              }, 100)
            })

            cy.get('#button').should('be.visible').and('have.id', 'button')
          },
        })
      })
    })

    describe('should(\'have.length\', n)', () => {
      it('resolves once length equals n', () => {
        byDriver({
          legacy: () => {
            const forms = cy.$$('form')

            cy.get('form').should('have.length', forms.length).then(($forms) => {
              expect($forms.length).to.eq(forms.length)
            })
          },
          experimental: () => {
            cy.evaluate(() => document.querySelectorAll('form').length).then((length) => {
              cy.get('form').should('have.length', length)
            })
          },
        })
      })

      it('retries until length equals n', () => {
        byDriver({
          legacy: () => {
            // add 500ms to the delta
            cy.timeout(500, true)

            let buttons = cy.$$('button')

            const length = buttons.length - 2

            cy.on('command:retry', _.after(2, () => {
              buttons.last().remove()
              buttons = cy.$$('button')
            }))

            // should resolving after removing 2 buttons
            cy.get('button').should('have.length', length).then(($buttons) => {
              expect($buttons.length).to.eq(length)
            })
          },
          experimental: () => {
            // add 500ms to the delta
            cy.timeout(500, true)

            cy.get('button').evaluate((buttons: HTMLElement[]) => buttons.length - 2).then((length) => {
              cy.get('button').evaluate((buttons: HTMLElement[]) => {
                setTimeout(() => buttons[buttons.length - 1].remove(), 100)
                setTimeout(() => buttons[buttons.length - 2].remove(), 200)
              })

              cy.get('button').should('have.length', length)
            })
          },
        })
      })

      it('retries an alias when not enough elements found', () => {
        byDriver({
          legacy: () => {
            // add 500ms to the delta
            cy.timeout(500, true)

            const buttons = cy.$$('button')

            const length = buttons.length + 1

            // add another button after 2 retries, once
            cy.on('command:retry', _.after(2, _.once(() => {
              $('<button />').appendTo(cy.$$('body'))
            })))

            // should eventually resolve after adding 1 button
            cy
            .get('button').as('btns')
            .get('@btns').should('have.length', length).then(($buttons) => {
              expect($buttons.length).to.eq(length)
            })
          },
          experimental: () => {
            // add 500ms to the delta
            cy.timeout(500, true)

            cy.get('button').evaluate((buttons: HTMLElement[]) => buttons.length + 1).then((length) => {
              cy.get('button').evaluate((buttons: HTMLElement[]) => {
                setTimeout(() => document.body.append(document.createElement('button')), 100)
              })

              cy
              .get('button').as('btns')
              .get('@btns').should('have.length', length)
            })
          },
        })
      })

      it('retries an alias when too many elements found', () => {
        byDriver({
          legacy: () => {
            // add 500ms to the delta
            cy.timeout(500, true)

            let buttons = cy.$$('button')

            const length = buttons.length - 2

            cy.on('command:retry', () => {
              buttons.last().remove()
              buttons = cy.$$('button')
            })

            // should eventually resolve after adding 1 button
            cy
            .get('button').as('btns')
            .get('@btns').should('have.length', length).then(($buttons) => {
              expect($buttons.length).to.eq(length)
            })
          },
          experimental: () => {
            // add 500ms to the delta
            cy.timeout(500, true)

            cy.get('button').evaluate((buttons: HTMLElement[]) => buttons.length - 2).then((length) => {
              cy.get('button').evaluate((buttons: HTMLElement[]) => {
                setTimeout(() => buttons[buttons.length - 1].remove(), 100)
                setTimeout(() => buttons[buttons.length - 2].remove(), 200)
              })

              cy
              .get('button').as('btns')
              .get('@btns').should('have.length', length)
            })
          },
        })
      })
    })

    describe('assertion verification', () => {
      it('automatically retries', () => {
        byDriver({
          legacy: () => {
            cy.on('command:retry', _.after(2, () => {
              cy.$$('button:first').attr('data-foo', 'bar')
            }))

            cy.get('button:first').should('have.attr', 'data-foo').and('match', /bar/)
          },
          experimental: () => {
            cy.get('button:first').evaluate(([button]: HTMLElement[]) => {
              setTimeout(() => button.setAttribute('data-foo', 'bar'), 100)
            })

            cy.get('button:first').should('have.attr', 'data-foo').and('match', /bar/)
          },
        })
      })

      it('eventually resolves an alias', () => {
        byDriver({
          legacy: () => {
            cy.on('command:retry', _.after(2, () => {
              cy.$$('button:first').addClass('foo-bar-baz')
            }))

            cy
            .get('button:first').as('btn')
            .get('@btn').should('have.class', 'foo-bar-baz')
          },
          experimental: () => {
            cy.get('button:first').evaluate(([button]: HTMLElement[]) => {
              setTimeout(() => button.classList.add('foo-bar-baz'), 100)
            })

            cy
            .get('button:first').as('btn')
            .get('@btn').should('have.class', 'foo-bar-baz')
          },
        })
      })
    })

    describe('.log', () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          if (attrs.name === 'get') {
            this.lastLog = log

            this.logs?.push(log)
          }
        })

        return null
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('body', { log: false })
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

        cy.get('body', { log: false })
        .then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog).to.be.undefined
          expect(hiddenLog.get('name')).to.eq('get')
          expect(hiddenLog.get('hidden')).to.be.true
          expect(hiddenLog.get('snapshots')).to.have.length(1)
        })
      })

      it('logs elements length', () => {
        byDriver({
          legacy: () => {
            let buttons = cy.$$('button')

            const length = buttons.length - 2

            // add 500ms to the delta
            cy.timeout(500, true)

            cy.on('command:retry', () => {
              buttons.last().remove()
              buttons = cy.$$('button')
            })

            // should resolving after removing 2 buttons
            cy.get('button').should('have.length', length).then(function ($buttons) {
              expect(this.lastLog.get('numElements')).to.eq(length)
            })
          },
          experimental: () => {
            // add 500ms to the delta
            cy.timeout(500, true)

            cy.get('button').evaluate((buttons: HTMLElement[]) => buttons.length - 2).then((length) => {
              cy.get('button').evaluate((buttons: HTMLElement[]) => {
                setTimeout(() => buttons[buttons.length - 1].remove(), 100)
                setTimeout(() => buttons[buttons.length - 2].remove(), 200)
              })

              cy.get('button').should('have.length', length).then(function () {
                expect(this.lastLog.get('numElements')).to.eq(length)
              })
            })
          },
        })
      })

      it('logs exist: false', () => {
        byDriver({
          legacy: () => {
            cy.get('#does-not-exist').should('not.exist').then(function () {
              expect(this.lastLog.get('message')).to.eq('#does-not-exist')

              expect(this.lastLog.get('$el').get(0)).not.to.be.ok
            })
          },
          experimental: () => {
            cy.get('#does-not-exist').should('not.exist').then(function () {
              expect(this.lastLog.get('message')).to.eq('#does-not-exist')

              expect(this.lastLog.get('$el')).not.to.be.ok
            })
          },
        })
      })

      it('logs intercept aliases', () => {
        byDriver({
          legacy: () => {
            cy.visit('http://localhost:3500/fixtures/jquery.html')
            cy.intercept(/users/, {}).as('get.users')
            cy.window().then({ timeout: 2000 }, (win) => {
              win.$.get('/users')
            })

            cy.get('@get.users').then(function () {
              expect(this.lastLog.pick('message', 'referencesAlias', 'aliasType')).to.deep.eq({
                message: '@get.users',
                referencesAlias: { name: 'get.users' },
                aliasType: 'intercept',
              })
            })
          },
          experimental: () => {
            cy.visit('http://localhost:3500/fixtures/jquery.html')
            cy.intercept(/users/, {}).as('get.users')
            cy.window().evaluate({ timeout: 2000 }, (win: Window & { $: JQueryStatic }) => {
              win.$.get('/users')
            })

            cy.get('@get.users').then(function () {
              expect(this.lastLog.pick('message', 'referencesAlias', 'aliasType')).to.deep.eq({
                message: '@get.users',
                referencesAlias: { name: 'get.users' },
                aliasType: 'intercept',
              })
            })
          },
        })
      })

      it('logs primitive aliases', () => {
        cy.noop('foo').as('f')
        .get('@f').then(function () {
          expect(this.lastLog.pick('$el', 'numRetries', 'referencesAlias', 'aliasType')).to.deep.eq({
            referencesAlias: { name: 'f' },
            aliasType: 'primitive',
          })
        })
      })

      // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
      it('logs immediately before resolving', (done) => {
        cy.on('log:added', (attrs, log) => {
          if (attrs.name === 'get') {
            expect(log.pick('state', 'referencesAlias')).to.deep.eq({
              state: 'pending',
              referencesAlias: undefined,
            })

            done()
          }
        })

        cy.get('body')
      })

      it('snapshots and ends when consuming an alias', () => {
        cy
        .get('body').as('b')
        .get('@b').then(function () {
          expect(this.lastLog.get('ended')).to.be.true
          expect(this.lastLog.get('state')).to.eq('passed')
          expect(this.lastLog.get('snapshots').length).to.eq(1)

          expect(this.lastLog.get('snapshots')[0]).to.be.an('object')
        })
      })

      it('logs obj once complete', () => {
        byDriver({
          legacy: () => {
            cy.get('body').as('b').then(function ($body) {
              const obj = {
                state: 'passed',
                name: 'get',
                message: 'body',
                alias: '@b',
                aliasType: 'dom',
                referencesAlias: undefined,
              }

              expect(this.lastLog.get('$el')).to.eql($body)

              _.each(obj, (value, key) => {
                expect(this.lastLog.get(key)).to.eq(value, `expected key: ${key} to eq value: ${value}`)
              })
            })
          },
          experimental: () => {
            cy.get('body').as('b').then(function ($body) {
              const obj = {
                state: 'passed',
                name: 'get',
                message: 'body',
                alias: '@b',
                aliasType: 'dom',
                referencesAlias: undefined,
              }

              expect(_.isEqual(this.lastLog.remoteSubject, $body)).to.be.true

              _.each(obj, (value, key) => {
                expect(this.lastLog.get(key)).to.eq(value, `expected key: ${key} to eq value: ${value}`)
              })
            })
          },
        })
      })

      it('#consoleProps', () => {
        byDriver({
          legacy: () => {
            cy.get('body').then(function ($body) {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'get',
                type: 'command',
                props: {
                  Selector: 'body',
                  Yielded: $body.get(0),
                  Elements: 1,
                },
              })
            })
          },
          experimental: () => {
            cy.get('body').then(function () {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'get',
                type: 'command',
                props: {
                  Selector: 'body',
                  Yielded: '<body>',
                  Elements: 1,
                },
              })
            })
          },
        })
      })

      it('#consoleProps with an alias', () => {
        byDriver({
          legacy: () => {
            cy.get('body').as('b').get('@b').then(function ($body) {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'get',
                type: 'command',
                props: {
                  Alias: '@b',
                  Yielded: $body.get(0),
                  Elements: 1,
                },
              })
            })
          },
          experimental: () => {
            cy.get('body').as('b').get('@b').then(function () {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'get',
                type: 'command',
                props: {
                  Alias: '@b',
                  Yielded: '<body>',
                  Elements: 1,
                },
              })
            })
          },
        })
      })

      it('#consoleProps with a primitive alias', () => {
        cy.noop({ foo: 'foo' }).as('obj').get('@obj').then(function (obj) {
          expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
            name: 'get',
            type: 'command',
            props: {
              Alias: '@obj',
              Yielded: obj,
            },
          })
        })
      })

      it('#consoleProps with an intercept alias', () => {
        byDriver({
          legacy: () => {
            cy
            .intercept(/users/, {}).as('getUsers')
            .visit('http://localhost:3500/fixtures/jquery.html')
            .window().then({ timeout: 2000 }, (win) => {
              return win.$.get('/users')
            }).wait('@getUsers').get('@getUsers').then(function (obj) {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'get',
                type: 'command',
                props: {
                  Alias: '@getUsers',
                  Yielded: obj,
                },
              })
            })
          },
          experimental: () => {
            cy
            .intercept(/users/, {}).as('getUsers')
            .visit('http://localhost:3500/fixtures/jquery.html')
            .window().evaluate({ timeout: 2000 }, (win: Window & { $: JQueryStatic }) => {
              return win.$.get('/users')
            }).wait('@getUsers').get('@getUsers').then(function (obj) {
              expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'get',
                type: 'command',
                props: {
                  Alias: '@getUsers',
                  Yielded: obj,
                },
              })
            })
          },
        })
      })
    })

    describe('alias references', {
      defaultCommandTimeout: 100,
    }, () => {
      it('can get alias primitives', () => {
        cy
        .noop('foo').as('f')
        .get('@f').then((foo) => {
          expect(foo).to.eq('foo')
        })
      })

      it('can get alias objects', () => {
        cy
        .noop({}).as('obj')
        .get('@obj').then((obj) => {
          expect(obj).to.deep.eq({})
        })
      })

      it('re-queries for an existing alias', () => {
        byDriver({
          legacy: () => {
            const body = cy.$$('body')

            cy.get('body').as('b').get('@b').then(($body) => {
              expect($body.get(0)).to.eq(body.get(0))
            })
          },
          experimental: () => {
            cy.get('body').as('b').get('@b')
            .evaluate(([body]: HTMLElement[]) => body === document.body)
            .should('be.true')
          },
        })
      })

      it('can get alias with logging off', () => {
        cy.state('isProtocolEnabled', true)
        const logs: any = []
        let hiddenLog

        cy.on('log:added', (attrs, log) => {
          logs.push(log)
        })

        cy.on('_log:added', (attrs, log) => {
          hiddenLog = log
        })

        cy.get('body').as('b').get('@b', { log: false })
        .then(function () {
          expect(logs.length).to.eq(1)
          expect(hiddenLog.get('name')).to.eq('get')
          expect(hiddenLog.get('hidden')).to.be.true
          expect(hiddenLog.get('snapshots')).to.have.length(1)
        })
      })

      it('re-queries the dom if any element in an alias isnt in the document', () => {
        byDriver({
          legacy: () => {
            cy.$$('input')

            cy
            .get('input').as('inputs').then(function ($inputs) {
              this.length = $inputs.length

              // remove the last input
              $inputs.last().remove()

              // return original subject
              return $inputs
            }).get('@inputs').then(function ($inputs) {
              // we should have re-queried for these inputs
              // which should have reduced their length by 1
              expect($inputs).to.have.length(this.length - 1)
            })
          },
          experimental: () => {
            cy.get('input').as('inputs').evaluate((inputs: HTMLElement[]) => inputs.length).then((length) => {
              // remove the last input
              cy.get('@inputs').evaluate((inputs: HTMLElement[]) => {
                inputs[inputs.length - 1].remove()
              })

              // we should have re-queried for these inputs
              // which should have reduced their length by 1
              cy.get('@inputs').should('have.length', length - 1)
            })
          },
        })
      })

      describe('intercept aliases', () => {
        it('returns the xhr', () => {
          byDriver({
            legacy: () => {
              cy
              .intercept(/users/, {}).as('getUsers')
              .visit('http://localhost:3500/fixtures/jquery.html')
              .window().then({ timeout: 2000 }, (win) => {
                return win.$.get('/users')
              }).wait('@getUsers').get('@getUsers').then((xhr) => {
                expect((xhr as unknown as XMLHttpRequest).response.url).to.include('/users')
              })
            },
            experimental: () => {
              cy
              .intercept(/users/, {}).as('getUsers')
              .visit('http://localhost:3500/fixtures/jquery.html')
              .window().evaluate({ timeout: 2000 }, (win: Window & { $: JQueryStatic }) => {
                return win.$.get('/users')
              }).wait('@getUsers').get('@getUsers').then((xhr) => {
                expect((xhr as unknown as XMLHttpRequest).response.url).to.include('/users')
              })
            },
          })
        })

        it('handles dots in alias name', () => {
          byDriver({
            legacy: () => {
              cy.intercept(/users/, {}).as('get.users')
              cy.visit('http://localhost:3500/fixtures/jquery.html')
              cy.window().then({ timeout: 2000 }, (win) => {
                return win.$.get('/users')
              })

              cy.wait('@get.users').get('@get.users').then((xhr) => {
                expect((xhr as unknown as XMLHttpRequest).response.url).to.include('/users')
              })
            },
            experimental: () => {
              cy.intercept(/users/, {}).as('get.users')
              cy.visit('http://localhost:3500/fixtures/jquery.html')
              cy.window().evaluate({ timeout: 2000 }, (win: Window & { $: JQueryStatic }) => {
                return win.$.get('/users')
              })

              cy.wait('@get.users').get('@get.users').then((xhr) => {
                expect((xhr as unknown as XMLHttpRequest).response.url).to.include('/users')
              })
            },
          })
        })

        it('returns null if no xhr is found', () => {
          cy
          .intercept(/users/, {}).as('getUsers')
          .visit('http://localhost:3500/fixtures/jquery.html')
          .get('@getUsers').then((xhr) => {
            expect(xhr).to.be.null
          })
        })

        it('returns an array of xhrs', () => {
          byDriver({
            legacy: () => {
              cy
              .visit('http://localhost:3500/fixtures/jquery.html')
              .intercept(/users/, {}).as('getUsers')
              .window().then({ timeout: 2000 }, (win) => {
                return Promise.all([
                  win.$.get('/users', { num: 1 }),
                  win.$.get('/users', { num: 2 }),
                ])
              }).wait('@getUsers').wait('@getUsers').get('@getUsers.all').then((xhrs) => {
                const xhrsArray = xhrs as unknown as XMLHttpRequest

                expect(xhrsArray).to.be.an('array')
                expect(xhrsArray[0].response.url).to.include('/users?num=1')

                expect(xhrsArray[1].response.url).to.include('/users?num=2')
              })
            },
            experimental: () => {
              cy
              .visit('http://localhost:3500/fixtures/jquery.html')
              .intercept(/users/, {}).as('getUsers')
              .window().evaluate({ timeout: 2000 }, (win: Window & { $: JQueryStatic }) => {
                return Promise.all([
                  win.$.get('/users', { num: 1 }),
                  win.$.get('/users', { num: 2 }),
                ])
              }).wait('@getUsers').wait('@getUsers').get('@getUsers.all').then((xhrs) => {
                const xhrsArray = xhrs as unknown as XMLHttpRequest

                expect(xhrsArray).to.be.an('array')
                expect(xhrsArray[0].response.url).to.include('/users?num=1')

                expect(xhrsArray[1].response.url).to.include('/users?num=2')
              })
            },
          })
        })

        it('returns an array of xhrs when dots in alias name', () => {
          byDriver({
            legacy: () => {
              cy.visit('http://localhost:3500/fixtures/jquery.html')
              cy.intercept(/users/, {}).as('get.users')
              cy.window().then({ timeout: 2000 }, (win) => {
                return Promise.all([
                  win.$.get('/users', { num: 1 }),
                  win.$.get('/users', { num: 2 }),
                ])
              })

              cy.wait('@get.users').wait('@get.users').get('@get.users.all').then((xhrs) => {
                const xhrsArray = xhrs as unknown as XMLHttpRequest

                expect(xhrsArray).to.be.an('array')
                expect(xhrsArray[0].response.url).to.include('/users?num=1')
                expect(xhrsArray[1].response.url).to.include('/users?num=2')
              })
            },
            experimental: () => {
              cy.visit('http://localhost:3500/fixtures/jquery.html')
              cy.intercept(/users/, {}).as('get.users')
              cy.window().evaluate({ timeout: 2000 }, (win: Window & { $: JQueryStatic }) => {
                return Promise.all([
                  win.$.get('/users', { num: 1 }),
                  win.$.get('/users', { num: 2 }),
                ])
              })

              cy.wait('@get.users').wait('@get.users').get('@get.users.all').then((xhrs) => {
                const xhrsArray = xhrs as unknown as XMLHttpRequest

                expect(xhrsArray).to.be.an('array')
                expect(xhrsArray[0].response.url).to.include('/users?num=1')
                expect(xhrsArray[1].response.url).to.include('/users?num=2')
              })
            },
          })
        })

        it('returns the 1st xhr', () => {
          byDriver({
            legacy: () => {
              cy
              .visit('http://localhost:3500/fixtures/jquery.html')
              .intercept(/users/, {}).as('getUsers')
              .window().then({ timeout: 2000 }, (win) => {
                return Promise.all([
                  win.$.get('/users', { num: 1 }),
                  win.$.get('/users', { num: 2 }),
                ])
              }).wait('@getUsers').wait('@getUsers').get('@getUsers.1').then((xhr1) => {
                expect((xhr1 as unknown as XMLHttpRequest).response.url).to.include('/users?num=1')
              })
            },
            experimental: () => {
              cy
              .visit('http://localhost:3500/fixtures/jquery.html')
              .intercept(/users/, {}).as('getUsers')
              .window().evaluate({ timeout: 2000 }, (win: Window & { $: JQueryStatic }) => {
                return Promise.all([
                  win.$.get('/users', { num: 1 }),
                  win.$.get('/users', { num: 2 }),
                ])
              }).wait('@getUsers').wait('@getUsers').get('@getUsers.1').then((xhr1) => {
                expect((xhr1 as unknown as XMLHttpRequest).response.url).to.include('/users?num=1')
              })
            },
          })
        })

        it('returns the 2nd xhr', () => {
          byDriver({
            legacy: () => {
              cy
              .visit('http://localhost:3500/fixtures/jquery.html')
              .intercept(/users/, {}).as('getUsers')
              .window().then({ timeout: 2000 }, (win) => {
                return Promise.all([
                  win.$.get('/users', { num: 1 }),
                  win.$.get('/users', { num: 2 }),
                ])
              })
              .wait('@getUsers')
              .wait('@getUsers')
              .get('@getUsers.2').then((xhr2) => {
                expect((xhr2 as unknown as XMLHttpRequest).response.url).to.include('/users?num=2')
              })
            },
            experimental: () => {
              cy
              .visit('http://localhost:3500/fixtures/jquery.html')
              .intercept(/users/, {}).as('getUsers')
              .window().evaluate({ timeout: 2000 }, (win: Window & { $: JQueryStatic }) => {
                return Promise.all([
                  win.$.get('/users', { num: 1 }),
                  win.$.get('/users', { num: 2 }),
                ])
              })
              .wait('@getUsers')
              .wait('@getUsers')
              .get('@getUsers.2').then((xhr2) => {
                expect((xhr2 as unknown as XMLHttpRequest).response.url).to.include('/users?num=2')
              })
            },
          })
        })

        it('returns the 2nd xhr when dots in alias', () => {
          byDriver({
            legacy: () => {
              cy.visit('http://localhost:3500/fixtures/jquery.html')
              cy.intercept(/users/, {}).as('get.users')
              cy.window().then({ timeout: 2000 }, (win) => {
                return Promise.all([
                  win.$.get('/users', { num: 1 }),
                  win.$.get('/users', { num: 2 }),
                ])
              })

              cy.wait('@get.users').wait('@get.users').get('@get.users.2').then((xhr2) => {
                expect((xhr2 as unknown as XMLHttpRequest).response.url).to.include('/users?num=2')
              })
            },
            experimental: () => {
              cy.visit('http://localhost:3500/fixtures/jquery.html')
              cy.intercept(/users/, {}).as('get.users')
              cy.window().evaluate({ timeout: 2000 }, (win: Window & { $: JQueryStatic }) => {
                return Promise.all([
                  win.$.get('/users', { num: 1 }),
                  win.$.get('/users', { num: 2 }),
                ])
              })

              cy.wait('@get.users').wait('@get.users').get('@get.users.2').then((xhr2) => {
                expect((xhr2 as unknown as XMLHttpRequest).response.url).to.include('/users?num=2')
              })
            },
          })
        })

        it('returns the 3rd xhr as null', () => {
          byDriver({
            legacy: () => {
              cy
              .intercept(/users/, {}).as('getUsers')
              .visit('http://localhost:3500/fixtures/jquery.html')
              .window().then({ timeout: 2000 }, (win) => {
                return Promise.all([
                  win.$.get('/users', { num: 1 }),
                  win.$.get('/users', { num: 2 }),
                ])
              }).wait('@getUsers').wait('@getUsers').get('@getUsers.3').then((xhr3) => {
                expect(xhr3).to.be.null
              })
            },
            experimental: () => {
              cy
              .intercept(/users/, {}).as('getUsers')
              .visit('http://localhost:3500/fixtures/jquery.html')
              .window().evaluate({ timeout: 2000 }, (win: Window & { $: JQueryStatic }) => {
                return Promise.all([
                  win.$.get('/users', { num: 1 }),
                  win.$.get('/users', { num: 2 }),
                ])
              }).wait('@getUsers').wait('@getUsers').get('@getUsers.3').then((xhr3) => {
                expect(xhr3).to.be.null
              })
            },
          })
        })
      })
    })

    describe('errors', {
      defaultCommandTimeout: 50,
    }, () => {
      beforeEach(function () {
        this.logs = []

        const collectLogs = (attrs, log) => {
          this.lastLog = log

          this.logs?.push(log)
        }

        cy.on('log:added', collectLogs)
        cy.on('fail', () => {
          cy.off('log:added', collectLogs)
        })

        return null
      })

      it('throws once when incorrect sizzle selector', function (done) {
        cy.on('fail', (err) => {
          assertLogLength(this.logs, 1)

          done()
        })

        cy.get('.spinner\'')
      })

      // https://github.com/cypress-io/cypress/issues/3847
      describe('invalid selector', () => {
        const selector = '\'input\''
        // mirrors the error Sizzle throws
        const error = new Error(`Syntax error, unrecognized expression: ${selector}`)

        it('fails with the selector syntax error when log is true', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.eql(error.message)
            expect(err.name).to.eql(error.name)
            done()

            return false
          })

          cy.get(selector)
        })

        it('fails with the selector syntax error instead of an unhandled rejection when log is false', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.eql(error.message)
            expect(err.name).to.eql(error.name)
            expect(err.message).not.to.match(/Unhandled\srejection\sTypeError/)
            done()

            return false
          })

          cy.get(selector, { log: false })
        })
      })

      it('throws on too many elements after timing out waiting for length', (done) => {
        byDriver({
          legacy: () => {
            const buttons = cy.$$('button')

            cy.on('fail', (err) => {
              expect(err.name).to.eq('AssertionError')
              expect(err.message).to.include(`Too many elements found. Found '${buttons.length}', expected '${buttons.length - 1}'.`)

              done()
            })

            cy.get('button').should('have.length', buttons.length - 1)
          },
          experimental: () => {
            cy.evaluate({ log: false, timeout: 1000 }, () => document.querySelectorAll('button').length).then((length) => {
              cy.on('fail', (err) => {
                expect(err.name).to.eq('AssertionError')
                expect(err.message).to.include(`Too many elements found. Found '${length}', expected '${length - 1}'.`)

                done()
              })

              cy.get('button').should('have.length', length - 1)
            })
          },
        })
      })

      it('throws on too few elements after timing out waiting for length', (done) => {
        byDriver({
          legacy: () => {
            const buttons = cy.$$('button')

            cy.on('fail', (err) => {
              expect(err.message).to.include(`Not enough elements found. Found '${buttons.length}', expected '${buttons.length + 1}'.`)

              done()
            })

            cy.get('button').should('have.length', buttons.length + 1)
          },
          experimental: () => {
            cy.evaluate({ log: false, timeout: 1000 }, () => document.querySelectorAll('button').length).then((length) => {
              cy.on('fail', (err) => {
                expect(err.message).to.include(`Not enough elements found. Found '${length}', expected '${length + 1}'.`)

                done()
              })

              cy.get('button').should('have.length', length + 1)
            })
          },
        })
      })

      it('throws after timing out not finding element', (done) => {
        cy.on('fail', (err) => {
          expect(err.name).to.include('AssertionError')
          expect(err.message).to.include('Expected to find element: `#missing-el`, but never found it.')

          done()
        })

        cy.get('#missing-el')
      })

      it('throws after timing out not finding element when should exist', (done) => {
        cy.on('fail', (err) => {
          expect(err.name).to.include('AssertionError')
          expect(err.message).to.include('Expected to find element: `#missing-el`, but never found it.')

          done()
        })

        cy.get('#missing-el').should('exist')
      })

      it('throws existence error without running assertions', (done) => {
        cy.on('fail', (err) => {
          expect(err.name).to.include('AssertionError')
          expect(err.message).to.include('Expected to find element: `#missing-el`, but never found it.')

          done()
        })

        cy.get('#missing-el').should('have.prop', 'foo')
      })

      it('throws when using an alias that does not exist', (done) => {
        cy.on('fail', (err) => {
          expect(err.name).to.include('CypressError')
          expect(err.message).to.include('could not find a registered alias for: `@alias`.\nYou have not aliased anything yet.')

          done()
        })

        cy.get('@alias')
      })

      it('throws after timing out after a .wait() alias reference', (done) => {
        byDriver({
          legacy: () => {
            cy.on('fail', (err) => {
              expect(err.name).to.eq('AssertionError')
              expect(err.message).to.include('Expected to find element: `getJsonButton`, but never found it.')

              done()
            })

            cy
            .intercept(/json/, { foo: 'foo' }).as('getJSON')
            .visit('http://localhost:3500/fixtures/xhr.html').then(() => {
              cy.$$('#get-json').click(() => {
                cy.timeout(1000)

                const retry = _.after(3, _.once(() => {
                  cy.state('window').$.getJSON('/json')
                }))

                cy.on('command:retry', retry)
              })
            }).get('#get-json').as('getJsonButton').click()
            .wait('@getJSON')
            .get('getJsonButton')
          },
          experimental: () => {
            cy.on('fail', (err) => {
              expect(err.name).to.eq('AssertionError')
              expect(err.message).to.include('Expected to find element: `getJsonButton`, but never found it.')

              done()
            })

            cy
            .intercept(/json/, { foo: 'foo' }).as('getJSON')
            .visit('http://localhost:3500/fixtures/xhr.html')
            .get('#get-json').evaluate({ timeout: 1000 }, ([button]: HTMLElement[]) => {
              button.addEventListener('click', () => {
                setTimeout(() => Reflect.get(window, '$').getJSON('/json'), 100)
              }, { once: true })
            })
            .get('#get-json').as('getJsonButton').click()
            .wait('@getJSON')
            .get('getJsonButton')
          },
        })
      })

      it('throws after timing out while not trying to find an element', (done) => {
        cy.on('fail', (err) => {
          expect(err.name).to.eq('AssertionError')
          expect(err.message).to.include('Expected <div#dom> not to exist in the DOM, but it was continuously found.')

          done()
        })

        cy.get('div:first').should('not.exist')
      })

      it('throws after timing out while trying to find an invisible element', (done) => {
        cy.on('fail', (err) => {
          expect(err.name).to.eq('AssertionError')
          expect(err.message).to.include('expected \'<div#dom>\' not to be \'visible\'')

          done()
        })

        cy.get('div:first').should('not.be.visible')
      })

      it('fails get command when element is not found', function (done) {
        cy.on('fail', (err) => {
          const { lastLog } = this

          expect(err.name).to.eq('AssertionError')
          expect(err.message).to.eq('Timed out retrying after 1ms: Expected to find element: `does_not_exist`, but never found it.')

          expect(lastLog.get('name')).to.eq('get')
          expect(lastLog.get('state')).to.eq('failed')
          expect(lastLog.get('error')).to.eq(err)

          done()
        })

        cy.get('does_not_exist', { timeout: 1 })
      })

      it('fails get command when element is not found and has chained assertions', function (done) {
        cy.once('fail', (err) => {
          const { logs, lastLog } = this
          const getLog = logs[logs.length - 2]

          expect(err.name).to.eq('AssertionError')
          expect(err.message).to.eq('Timed out retrying after 1ms: Expected to find element: `does_not_exist`, but never found it.')

          expect(getLog.get('name')).to.eq('get')
          expect(getLog.get('state')).to.eq('failed')
          expect(getLog.get('error')).to.eq(err)

          expect(lastLog.get('name')).to.eq('assert')
          expect(lastLog.get('state')).to.eq('failed')
          expect(lastLog.get('error')).to.eq(err)

          done()
        })

        cy.get('does_not_exist', { timeout: 1 }).should('have.class', 'hi')
      })

      it('does not include message about why element was not visible', (done) => {
        cy.on('fail', (err) => {
          expect(err.name).to.eq('AssertionError')
          expect(err.message).not.to.include('why this element is not visible')

          done()
        })

        cy.get('div:first').should('not.be.visible')
      })

      it('throws after timing out trying to find a visible element', (done) => {
        byDriver({
          legacy: () => {
            cy.$$('#button').hide()

            cy.on('fail', (err) => {
              expect(err.message).to.match(/This element `<button#button>` is not visible/)

              done()
            })

            cy.get('#button').should('be.visible')
          },
          experimental: () => {
            cy.get('#button', { log: false }).evaluate({ log: false, timeout: 1000 }, ([button]: HTMLElement[]) => {
              button.style.display = 'none'
            })

            cy.on('fail', (err) => {
              expect(err.message).to.match(/This element `<button#button>` is not visible/)

              done()
            })

            cy.get('#button').should('be.visible')
          },
        })
      })

      it('includes a message about why the element was not visible', (done) => {
        byDriver({
          legacy: () => {
            cy.$$('#button').hide()

            cy.on('fail', (err) => {
              expect(err.message).to.match(/element `<button#button>` is not visible/)

              done()
            })

            cy.get('#button').should('be.visible')
          },
          experimental: () => {
            cy.get('#button', { log: false }).evaluate({ log: false, timeout: 1000 }, ([button]: HTMLElement[]) => {
              button.style.display = 'none'
            })

            cy.on('fail', (err) => {
              expect(err.message).to.match(/element `<button#button>` is not visible/)

              done()
            })

            cy.get('#button').should('be.visible')
          },
        })
      })

      it('sets error command state', function (done) {
        cy.on('fail', (err) => {
          const { lastLog } = this

          expect(lastLog.get('state')).to.eq('failed')
          expect(lastLog.get('error')).to.eq(err)

          done()
        })

        cy.get('foobar')
      })

      it('throws when alias property is `0`', (done) => {
        let start: number

        cy.on('fail', (err) => {
          expect(err.message).to.include('`0` is not a valid alias property. Are you trying to ask for the first response? If so write `@getUsers.1`')
          // retrying can never make `0` a valid index, so it should fail without waiting out the timeout
          expect(Date.now() - start).to.be.lessThan(1000)

          done()
        })

        cy
        .intercept(/users/, {}).as('getUsers')
        .then(() => {
          start = Date.now()
        })
        .get('@getUsers.0', { timeout: 10000 })
      })

      it('throws when alias property isnt just a digit', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include('could not find a registered alias for: `@getUsers.1b`')

          done()
        })

        cy
        .intercept(/users/, {}).as('getUsers')
        .get('@getUsers.1b')
      })

      it('throws when alias property isnt a digit or `all`', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include('could not find a registered alias for: `@getUsers.all `')

          done()
        })

        cy
        .intercept(/users/, {}).as('getUsers')
        .get('@getUsers.all ')
      })

      _.each(['', 'foo', [], 1, null], (value) => {
        it(`throws when options property is not an object. Such as: ${value}`, (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include(`only accepts an options object for its second argument. You passed ${value}`)

            done()
          })

          // @ts-expect-error - we are testing invalid input
          cy.get('foobar', value)
        })
      })

      it('logs out $el when existing $el is found even on failure', function (done) {
        byDriver({
          legacy: () => {
            const button = cy.$$('#button').hide()

            cy.on('fail', (err) => {
              assertLogLength(this.logs, 2)

              const getLog = this.logs[0]
              const assertionLog = this.logs[1]

              expect(err.message).to.match(/This element `<button#button>` is not visible/)

              expect(getLog.get('state')).to.eq('passed')
              expect(getLog.get('error')).to.be.undefined
              expect(getLog.get('$el').get(0)).to.eq(button.get(0))
              const consoleProps = getLog.invoke('consoleProps')

              expect(consoleProps.props.Yielded).to.eq(button.get(0))
              expect(consoleProps.props.Elements).to.eq(button.length)

              expect(assertionLog.get('state')).to.eq('failed')
              expect(err.message).to.include(assertionLog.get('error').message)

              done()
            })

            cy.get('#button').should('be.visible')
          },
          experimental: () => {
            cy.get('#button', { log: false }).evaluate({ log: false, timeout: 1000 }, ([button]: HTMLElement[]) => {
              button.style.display = 'none'
            })

            cy.on('fail', (err) => {
              assertLogLength(this.logs, 2)

              const getLog = this.logs[0]
              const assertionLog = this.logs[1]

              expect(err.message).to.match(/This element `<button#button>` is not visible/)

              expect(getLog.get('state')).to.eq('passed')
              expect(getLog.get('error')).to.be.undefined
              expect(getLog.remoteSubject.selector).to.eq('#button')
              const consoleProps = getLog.invoke('consoleProps')

              expect(consoleProps.props.Yielded).to.eq('<button#button>')
              expect(consoleProps.props.Elements).to.eq(1)

              expect(assertionLog.get('state')).to.eq('failed')
              expect(err.message).to.include(assertionLog.get('error').message)

              done()
            })

            cy.get('#button').should('be.visible')
          },
        })
      })
    })
  })

  context('#contains', () => {
    it('is scoped to the body and will not return title elements', () => {
      byDriver({
        legacy: () => {
          cy.contains('DOM Fixture').then(($el) => {
            expect($el).not.to.match('title')
          })
        },
        experimental: () => {
          cy.contains('DOM Fixture').should('not.match', 'title')
        },
      })
    })

    it('will not find script elements', () => {
      byDriver({
        legacy: () => {
          cy.$$('<script>// some-script-content </script>').appendTo(cy.$$('body'))

          cy.contains('some-script-content').should('not.exist')
        },
        experimental: () => {
          appendToAutBody('<script>// some-script-content </script>')

          cy.contains('some-script-content').should('not.exist')
        },
      })
    })

    it('will not find style elements', () => {
      byDriver({
        legacy: () => {
          cy.$$('<style> some-style-content {} </style>').appendTo(cy.$$('body'))

          cy.contains('some-style-content').should('not.exist')
        },
        experimental: () => {
          appendToAutBody('<style> some-style-content {} </style>')

          cy.contains('some-style-content').should('not.exist')
        },
      })
    })

    it('finds the nearest element by :contains selector', () => {
      byDriver({
        legacy: () => {
          cy.contains('li 0').then(($el) => {
            expect(($el as unknown as JQuery<HTMLLIElement>)?.length).to.eq(1)
            expect($el).to.match('li')
          })
        },
        experimental: () => {
          cy.contains('li 0').should('have.length', 1).and('match', 'li')
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/25025
    it('searches multiple subject elements', () => {
      cy.get('ul').contains('li', 'asdf 3')
    })

    it('resets the subject between chain invocations', () => {
      byDriver({
        legacy: () => {
          const span = cy.$$('.k-in:contains(Quality Control):last')
          const label = cy.$$('#complex-contains label')

          cy.get('#complex-contains').contains('nested contains').then(($label) => {
            expect($label.get(0)).to.eq(label.get(0))

            return $label
          })

          cy.contains('Quality Control').then(($span) => {
            const el = $span?.[0] as unknown as HTMLSpanElement

            expect(el).to.eq(span.get(0))
          })
        },
        experimental: () => {
          cy.get('#complex-contains').contains('nested contains')
          .evaluate(([label]: HTMLElement[]) => label === document.querySelector('#complex-contains label'))
          .should('be.true')

          cy.contains('Quality Control')
          .evaluate(([span]: HTMLElement[]) => {
            return span === Array.from(document.querySelectorAll('.k-in')).filter((el) => el.textContent?.includes('Quality Control')).pop()
          })
          .should('be.true')
        },
      })
    })

    it('is scoped to the current subject', () => {
      byDriver({
        legacy: () => {
          const span = cy.$$('#click-me a span')

          cy.get('#click-me a').contains('click').then(($span) => {
            const el = $span?.[0] as unknown as HTMLSpanElement

            expect($span.length).to.eq(1)
            expect(el).to.eq(span.get(0))
          })
        },
        experimental: () => {
          cy.get('#click-me a').contains('click').should('have.length', 1)
          .evaluate(([span]: HTMLElement[]) => span === document.querySelector('#click-me a span'))
          .should('be.true')
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/25225
    it('returns only one element when given multiple subjects directly match selector', () => {
      // A case with only a text selector
      cy.get('button').contains('submit').should('have.length', 1)

      // A case with a filter + text selector
      cy.get('div').contains('div', 'foo').should('have.length', 1)
    })

    // https://github.com/cypress-io/cypress/issues/25019
    it('can locate elements contained inside <form> containers', () => {
      cy.get('#focus').contains('button', 'focusable')
    })

    it('can find input type=submits by value', () => {
      byDriver({
        legacy: () => {
          cy.contains('input contains submit').then(($el) => {
            expect(($el as unknown as JQuery<HTMLInputElement>)?.length).to.eq(1)
            expect($el).to.match('input[type=submit]')
          })
        },
        experimental: () => {
          cy.contains('input contains submit').should('have.length', 1).and('match', 'input[type=submit]')
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/21166
    it('can find input type=submits by Regex', () => {
      byDriver({
        legacy: () => {
          cy.contains(/input contains submit/).then(($el) => {
            expect(($el as unknown as JQuery<HTMLInputElement>)?.length).to.eq(1)
            expect($el).to.match('input[type=submit]')
          })
        },
        experimental: () => {
          cy.contains(/input contains submit/).should('have.length', 1).and('match', 'input[type=submit]')
        },
      })
    })

    it('has an optional filter argument', () => {
      byDriver({
        legacy: () => {
          cy.contains('ul', 'li 0').then(($el) => {
            expect(($el as unknown as JQuery<HTMLUListElement>)?.length).to.eq(1)
            expect($el).to.match('ul')
          })
        },
        experimental: () => {
          cy.contains('ul', 'li 0').should('have.length', 1).and('match', 'ul')
        },
      })
    })

    it('disregards priority elements when provided a filter', () => {
      byDriver({
        legacy: () => {
          const form = cy.$$('#click-me')

          cy.contains('form', 'click me').then(($form) => {
            expect($form.get(0)).to.eq(form.get(0))
          })
        },
        experimental: () => {
          cy.contains('form', 'click me')
          .evaluate(([form]: HTMLElement[]) => form === document.querySelector('#click-me'))
          .should('be.true')
        },
      })
    })

    it('searches all els in comma separated filter', () => {
      byDriver({
        legacy: () => {
          cy.contains('a,button', 'Naruto').then(($el) => {
            expect(($el as unknown as JQuery<HTMLAnchorElement>)?.length).to.eq(1)
            expect($el).to.match('a')
          })

          cy.contains('a,button', 'Boruto').then(($el) => {
            expect(($el as unknown as JQuery<HTMLButtonElement>)?.length).to.eq(1)
            expect($el).to.match('button')
          })
        },
        experimental: () => {
          cy.contains('a,button', 'Naruto').should('have.length', 1).and('match', 'a')

          cy.contains('a,button', 'Boruto').should('have.length', 1).and('match', 'button')
        },
      })
    })

    it('searches all els in comma separated filter with spaces', () => {
      byDriver({
        legacy: () => {
          const aText = 'Naruto'
          const bText = 'Boruto'

          cy.contains('a, button', aText).then(($el) => {
            expect($el?.length).to.eq(1)
            expect($el).to.match('a')
            expect($el.text()).to.eq(aText)
          })

          cy.contains('a, button', bText).then(($el) => {
            expect($el?.length).to.eq(1)
            expect($el).to.match('button')
            expect($el.text()).to.eq(bText)
          })
        },
        experimental: () => {
          const aText = 'Naruto'
          const bText = 'Boruto'

          cy.contains('a, button', aText).should('have.length', 1).and('match', 'a').and('have.text', aText)

          cy.contains('a, button', bText).should('have.length', 1).and('match', 'button').and('have.text', bText)
        },
      })
    })

    it('favors input type=submit', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$('#input-type-submit input')

          cy.contains('click me').then(($input) => {
            const el = $input?.[0] as unknown as HTMLInputElement

            expect(el).to.eq(input.get(0))
          })
        },
        experimental: () => {
          cy.contains('click me')
          .evaluate(([input]: HTMLElement[]) => input === document.querySelector('#input-type-submit input'))
          .should('be.true')
        },
      })
    })

    it('favors buttons next', () => {
      byDriver({
        legacy: () => {
          const button = cy.$$('#button-inside-a button')

          cy.contains('click button').then(($btn) => {
            const btn = $btn?.[0] as unknown as HTMLButtonElement

            expect(btn).to.eq(button.get(0))
          })
        },
        experimental: () => {
          cy.contains('click button')
          .evaluate(([btn]: HTMLElement[]) => btn === document.querySelector('#button-inside-a button'))
          .should('be.true')
        },
      })
    })

    it('favors anchors next', () => {
      byDriver({
        legacy: () => {
          cy.contains('Home Page').then(($el) => {
            expect(($el as unknown as JQuery<HTMLAnchorElement>)?.length).to.eq(1)
            expect($el).to.match('a')
          })
        },
        experimental: () => {
          cy.contains('Home Page').should('have.length', 1).and('match', 'a')
        },
      })
    })

    it('reduces right by priority element', () => {
      byDriver({
        legacy: () => {
          const label = cy.$$('#complex-contains label')

          // it should find label because label is the first priority element
          // out of the collection of contains elements
          cy.get('#complex-contains').contains('nested contains').then(($label) => {
            expect($label.get(0)).to.eq(label.get(0))
          })
        },
        experimental: () => {
          // it should find label because label is the first priority element
          // out of the collection of contains elements
          cy.get('#complex-contains').contains('nested contains')
          .evaluate(([label]: HTMLElement[]) => label === document.querySelector('#complex-contains label'))
          .should('be.true')
        },
      })
    })

    it('retries until content is found', () => {
      byDriver({
        legacy: () => {
          const span = $('<span>brand new content</span>')

          // only append the span after we retry
          // three times
          const retry = _.after(3, () => {
            cy.$$('body').append(span)
          })

          cy.on('command:retry', retry)

          cy.contains('brand new content').then(($span) => {
            const el = $span?.[0] as unknown as HTMLSpanElement

            expect(el).to.eq(span.get(0))
          })
        },
        experimental: () => {
          cy.get('body').evaluate(([body]: HTMLElement[]) => {
            setTimeout(() => body.insertAdjacentHTML('beforeend', '<span>brand new content</span>'), 300)
          })

          cy.contains('brand new content')
          .evaluate(([span]: HTMLElement[]) => span === document.body.lastElementChild)
          .should('be.true')
        },
      })
    })

    it('finds the furthest descendent when filter matches more than 1 element', () => {
      byDriver({
        legacy: () => {
          cy
          .get('#contains-multiple-filter-match').contains('li', 'Maintenance').then(($row) => {
            expect($row).to.have.class('active')
          })
        },
        experimental: () => {
          cy
          .get('#contains-multiple-filter-match').contains('li', 'Maintenance').should('have.class', 'active')
        },
      })
    })

    it('returns the parent node which contains content spanned across a child element and text node', () => {
      byDriver({
        legacy: () => {
          const item = cy.$$('#upper .item')

          cy.contains('New York').then(($item) => {
            const el = $item?.[0] as unknown as HTMLElement

            expect($item).to.be.ok

            expect(el).to.eq(item.get(0))
          })
        },
        experimental: () => {
          cy.contains('New York')
          .evaluate(([item]: HTMLElement[]) => item === document.querySelector('#upper .item'))
          .should('be.true')
        },
      })
    })

    it('finds text by regexp when second parameter is a regexp', () => {
      byDriver({
        legacy: () => {
          cy.contains('#asdf>li:first', /asdf 1/).then(($li) => {
            expect($li).to.have.text('asdf 1')
          })
        },
        experimental: () => {
          cy.contains('#asdf>li:first', /asdf 1/).should('have.text', 'asdf 1')
        },
      })
    })

    it('returns elements found first when multiple siblings found', () => {
      byDriver({
        legacy: () => {
          cy.contains('li', 'asdf').then(($li) => {
            expect($li).to.have.text('asdf 1')
          })
        },
        experimental: () => {
          cy.contains('li', 'asdf').should('have.text', 'asdf 1')
        },
      })
    })

    it('returns first ul when multiple uls', () => {
      byDriver({
        legacy: () => {
          cy.contains('ul', 'jkl').then(($ul) => {
            expect($ul.find('li:first')).to.have.text('jkl 1')
          })
        },
        experimental: () => {
          cy.contains('ul', 'jkl').find('li:first').should('have.text', 'jkl 1')
        },
      })
    })

    it('cancels existing promises', (done) => {
      let retrys = 0

      cy.stub(Cypress.runner, 'stop')

      const abort = _.after(2, () => {
        cy.spy(cy, 'now')

        Cypress.stop()
      })

      cy.on('stop', () => {
        _.delay(() => {
          expect(cy.now).not.to.be.called
          expect(retrys).to.eq(2)

          done()
        }, 50)
      })

      cy.on('command:retry', () => {
        retrys += 1

        abort()
      })

      cy.contains('DOES NOT CONTAIN THIS!')
    })

    // https://github.com/cypress-io/cypress/issues/8626
    it(`works correctly with ' character inside Regexp.`, () => {
      byDriver({
        legacy: () => {
          $(`<button>'</button>`).appendTo($('body'))
          cy.contains(/'/)
        },
        experimental: () => {
          appendToAutBody(`<button>'</button>`)
          cy.contains(/'/)
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/19116
    it('handles backslashes', () => {
      byDriver({
        legacy: () => {
          $('<div id="backslashes">"&lt;OE_D]dQ\\</div>').appendTo(cy.$$('body'))
          cy.get('#backslashes').contains('"<OE_D]dQ\\')
        },
        experimental: () => {
          appendToAutBody('<div id="backslashes">"&lt;OE_D]dQ\\</div>')
          cy.get('#backslashes').contains('"<OE_D]dQ\\')
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/21108
    it('shows correct error message when regex starts with =(equals sign)', () => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('Expected to find content')
      })

      cy.visit('fixtures/dom.html')
      cy.contains(/=[0-6]/, { timeout: 100 }).should('have.text', 'a=2')
    })

    it('does not interfere with other aliased .contains()', () => {
      /*
       * There was a regression (no github issue logged) while refactoring .contains() where if a test aliased
       * a query using .contains(), future .contains() calls could overwrite its internal state, causing the first one
       * to look for the second one's arguments rather than its own.
       *
       * This test guards against that regression; if the `contains('New York')` inside @newYork alias were
       * overwritten by contains(`Nested Find`), then the existence assertion would fail.
       */
      cy.contains('New York').as('newYork')
      cy.contains('Nested Find').invoke('remove')
      cy.get('@newYork').should('exist')
    })

    describe('should(\'not.exist\')', () => {
      it('returns null when no content exists', () => {
        cy.contains('alksjdflkasjdflkajsdf').should('not.exist').then(($el) => {
          expect($el).to.be.null
        })
      })

      // https://github.com/cypress-io/cypress/issues/25962
      describe('describes the missing subject by its content', () => {
        let assertMessage: string | undefined

        beforeEach(() => {
          assertMessage = undefined

          cy.on('log:added', (attrs, log) => {
            if (attrs.name === 'assert' && assertMessage === undefined) {
              assertMessage = log.get('message')
            }
          })

          return null
        })

        it('in an existence assertion', () => {
          cy.contains('does-not-exist').should('not.exist').then(() => {
            expect(assertMessage).to.eq('expected **does-not-exist** not to exist in the DOM')
          })
        })

        it('in an existence assertion with a filter', () => {
          cy.contains('span', 'does-not-exist').should('not.exist').then(() => {
            expect(assertMessage).to.eq('expected **span, does-not-exist** not to exist in the DOM')
          })
        })

        it('in a length assertion', () => {
          cy.contains('does-not-exist').should('have.length', 0).then(() => {
            expect(assertMessage).to.eq('expected **does-not-exist** to have a length of **0**')
          })
        })
      })
    })

    describe('should(\'be.visible\')', () => {
      it('returns invisible element', () => {
        byDriver({
          legacy: () => {
            const span = cy.$$('#not-hidden').hide()

            cy.contains('span', 'my hidden content').should('not.be.visible').then(($span) => {
              const el = $span?.[0] as unknown as HTMLElement

              expect(el).to.eq(span.get(0))
            })
          },
          experimental: () => {
            cy.get('#not-hidden').evaluate(([span]: HTMLElement[]) => {
              span.style.display = 'none'
            })

            cy.contains('span', 'my hidden content').should('not.be.visible').and('have.id', 'not-hidden')
          },
        })
      })

      it('returns invisible element when parent chain is visible', () => {
        cy.get('#form-header-region').contains('Back').should('not.be.visible')
      })
    })

    describe('handles whitespace', () => {
      it('finds el with new lines', () => {
        byDriver({
          legacy: () => {
            const btn = $(`\
<button id="whitespace1">
White
space
</button>\
`).appendTo(cy.$$('body'))

            cy.get('#whitespace1').contains('White space')
            cy.contains('White space').then(($btn) => {
              const button = $btn?.[0] as unknown as HTMLButtonElement

              expect(button).to.eq(btn.get(0))
            })
          },
          experimental: () => {
            appendToAutBody('<button id="whitespace1">\nWhite\nspace\n</button>')

            cy.get('#whitespace1').contains('White space')
            cy.contains('White space').should('have.id', 'whitespace1')
          },
        })
      })

      it('finds el with new lines + spaces', () => {
        byDriver({
          legacy: () => {
            const btn = $(`\
<button id="whitespace2">
White
space
</button>\
`).appendTo(cy.$$('body'))

            cy.get('#whitespace2').contains('White space')
            cy.contains('White space').then(($btn) => {
              const button = $btn?.[0] as unknown as HTMLButtonElement

              expect(button).to.eq(btn.get(0))
            })
          },
          experimental: () => {
            appendToAutBody('<button id="whitespace2">\nWhite\nspace\n</button>')

            cy.get('#whitespace2').contains('White space')
            cy.contains('White space').should('have.id', 'whitespace2')
          },
        })
      })

      it('finds el with multiple spaces', () => {
        byDriver({
          legacy: () => {
            const btn = $(`\
<button id="whitespace3">
White   space
</button>\
`).appendTo(cy.$$('body'))

            cy.get('#whitespace3').contains('White space')
            cy.contains('White space').then(($btn) => {
              const button = $btn?.[0] as unknown as HTMLButtonElement

              expect(button).to.eq(btn.get(0))
            })
          },
          experimental: () => {
            appendToAutBody('<button id="whitespace3">\nWhite   space\n</button>')

            cy.get('#whitespace3').contains('White space')
            cy.contains('White space').should('have.id', 'whitespace3')
          },
        })
      })

      it('finds el with regex', () => {
        byDriver({
          legacy: () => {
            const btn = $(`\
<button id="whitespace4">
White   space
</button>\
`).appendTo(cy.$$('body'))

            cy.get('#whitespace4').contains('White space')
            cy.contains(/White space/).then(($btn) => {
              const button = $btn?.[0] as unknown as HTMLButtonElement

              expect(button).to.eq(btn.get(0))
            })
          },
          experimental: () => {
            appendToAutBody('<button id="whitespace4">\nWhite   space\n</button>')

            cy.get('#whitespace4').contains('White space')
            cy.contains(/White space/).should('have.id', 'whitespace4')
          },
        })
      })

      it('does not normalize text in pre tag', () => {
        byDriver({
          legacy: () => {
            $(`\
<pre id="whitespace5">
White
space
</pre>\
`).appendTo(cy.$$('body'))

            cy.contains('White space').should('not.match', 'pre')
            cy.get('#whitespace5').contains('White\nspace')
          },
          experimental: () => {
            appendToAutBody('<pre id="whitespace5">\nWhite\nspace\n</pre>')

            cy.contains('White space').should('not.match', 'pre')
            cy.get('#whitespace5').contains('White\nspace')
          },
        })
      })

      it('finds el with leading/trailing spaces', () => {
        byDriver({
          legacy: () => {
            const btn = $(`<button id="whitespace6">        White   space             </button>`).appendTo(cy.$$('body'))

            cy.get('#whitespace6').contains('White space')
            cy.contains('White space').then(($btn) => {
              const button = $btn?.[0] as unknown as HTMLButtonElement

              expect(button).to.eq(btn.get(0))
            })
          },
          experimental: () => {
            appendToAutBody(`<button id="whitespace6">        White   space             </button>`)

            cy.get('#whitespace6').contains('White space')
            cy.contains('White space').should('have.id', 'whitespace6')
          },
        })
      })
    })

    describe('case sensitivity', () => {
      beforeEach(() => {
        byDriver({
          legacy: () => {
            $('<button id="test-button">Test</button>').appendTo(cy.$$('body'))
          },
          experimental: () => {
            appendToAutBody('<button id="test-button">Test</button>')
          },
        })
      })

      it('is case sensitive when matchCase is undefined', () => {
        cy.get('#test-button').contains('Test')
        cy.contains('test').should('not.exist')
      })

      it('is case sensitive when matchCase is true', () => {
        cy.get('#test-button').contains('Test', {
          matchCase: true,
        })
      })

      it('is case insensitive when matchCase is false', () => {
        cy.get('#test-button').contains('test', {
          matchCase: false,
        })

        cy.get('#test-button').contains(/Test/, {
          matchCase: false,
        })
      })

      it('does not crash when matchCase: false is used with regex flag, i', () => {
        cy.get('#test-button').contains(/Test/i, {
          matchCase: false,
        })
      })

      it('throws when content has "i" flag while matchCase: true', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.eq('You passed a regular expression with the case-insensitive (_i_) flag and `{ matchCase: true }` to `cy.contains()`. Those options conflict with each other, so please choose one or the other.')

          done()
        })

        cy.get('#test-button').contains(/Test/i, {
          matchCase: true,
        })
      })

      it('passes when "i" flag is used with undefined option', () => {
        cy.get('#test-button').contains(/Test/i)
      })
    })

    // https://github.com/cypress-io/cypress/issues/14861
    describe('ignores style and script tag in body', () => {
      it('style', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include('Expected to find content: ')

          done()
        })

        cy.visit('fixtures/content-in-body.html')
        cy.contains('font-size', { timeout: 500 })
      })

      it('script', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include('Expected to find content: ')

          done()
        })

        cy.visit('fixtures/content-in-body.html')
        cy.contains('I am in the script tag in body', { timeout: 500 })
      })

      // https://github.com/cypress-io/cypress/issues/19377
      describe('cy.contains() does not remove <style> and <script> tags', () => {
        it('cy.contains() does not remove style tags from the DOM', () => {
          cy.visit('fixtures/content-in-body.html')

          cy.get('button#my_button_1').should('be.visible')
          cy.contains('Hello').should('be.visible')
          cy.get('button#my_button_1').should('be.visible')
        })

        it('cy.contains() does not remove script tags from the DOM', () => {
          byDriver({
            legacy: () => {
              cy.visit('fixtures/content-in-body.html')

              cy.window().then((win) => {
                const scriptElement = win.document.getElementById('my_script')

                expect(scriptElement?.id).to.equal('my_script')
              })

              cy.get('button#my_button_2').click()
              cy.contains('This is the result').should('be.visible')
              cy.window().then((win) => {
                const scriptElement = win.document.getElementById('my_script')

                expect(scriptElement?.id).to.equal('my_script')
              })
            },
            experimental: () => {
              cy.visit('fixtures/content-in-body.html')

              cy.evaluate(() => document.getElementById('my_script')?.id).should('equal', 'my_script')

              cy.get('button#my_button_2').click()
              cy.contains('This is the result').should('be.visible')
              cy.evaluate(() => document.getElementById('my_script')?.id).should('equal', 'my_script')
            },
          })
        })
      })
    })

    describe('subject contains text nodes', () => {
      it('searches for content within subject', () => {
        byDriver({
          legacy: () => {
            const badge = cy.$$('#edge-case-contains .badge:contains(5)')

            cy.get('#edge-case-contains').find('.badge').contains(5).then(($badge) => {
              expect($badge.get(0)).to.eq(badge.get(0))
            })
          },
          experimental: () => {
            cy.get('#edge-case-contains').find('.badge').contains(5)
            .evaluate(([badge]: HTMLElement[]) => badge === Array.from(document.querySelectorAll('#edge-case-contains .badge')).find((el) => el.textContent?.includes('5')))
            .should('be.true')
          },
        })
      })

      it('returns the first element when subject contains multiple elements', () => {
        byDriver({
          legacy: () => {
            const badge = cy.$$('#edge-case-contains .badge-multi:contains(1)')

            cy.get('#edge-case-contains').find('.badge-multi').contains(1).then(($badge) => {
              expect($badge.length).to.eq(1)

              expect($badge.get(0)).to.eq(badge.get(0))
            })
          },
          experimental: () => {
            cy.get('#edge-case-contains').find('.badge-multi').contains(1).should('have.length', 1)
            .evaluate(([badge]: HTMLElement[]) => badge === Array.from(document.querySelectorAll('#edge-case-contains .badge-multi')).find((el) => el.textContent?.includes('1')))
            .should('be.true')
          },
        })
      })

      it('returns the subject when it has a text node of matching content', () => {
        byDriver({
          legacy: () => {
            const count = cy.$$('#edge-case-contains .count:contains(2)')

            cy.get('#edge-case-contains').find('.count').contains(2).then(($count) => {
              expect($count.length).to.eq(1)

              expect($count.get(0)).to.eq(count.get(0))
            })
          },
          experimental: () => {
            cy.get('#edge-case-contains').find('.count').contains(2).should('have.length', 1)
            .evaluate(([count]: HTMLElement[]) => count === Array.from(document.querySelectorAll('#edge-case-contains .count')).find((el) => el.textContent?.includes('2')))
            .should('be.true')
          },
        })
      })

      it('retries until it finds the subject has the matching text node', () => {
        byDriver({
          legacy: () => {
            const count = $('<span class=\'count\'>100</span>')
            let retried3Times = false

            // make sure it retries 3 times.
            const retry = _.after(3, () => {
              retried3Times = true

              cy.$$('#edge-case-contains').append(count)
            })

            cy.on('command:retry', retry)

            cy.get('#edge-case-contains').contains(100).then(($count) => {
              expect(retried3Times).to.be.true
              expect($count.length).to.eq(1)

              expect($count.get(0)).to.eq(count.get(0))
            })
          },
          experimental: () => {
            cy.get('#edge-case-contains').evaluate(([container]: HTMLElement[]) => {
              setTimeout(() => container.insertAdjacentHTML('beforeend', '<span class=\'count\'>100</span>'), 300)
            })

            cy.get('#edge-case-contains').contains(100).should('have.length', 1)
            .evaluate(([count]: HTMLElement[]) => count === document.querySelector('#edge-case-contains')?.lastElementChild)
            .should('be.true')
          },
        })
      })

      it('retries until it finds a filtered contains has the matching text node', () => {
        byDriver({
          legacy: () => {
            const count = $('<span class=\'count\'>100</span>')
            let retried3Times = false

            const retry = _.after(3, () => {
              retried3Times = true

              cy.$$('#edge-case-contains').append(count)
            })

            cy.on('command:retry', retry)

            cy.get('#edge-case-contains').contains('.count', 100).then(($count) => {
              expect(retried3Times).to.be.true
              expect($count.length).to.eq(1)

              expect($count.get(0)).to.eq(count.get(0))
            })
          },
          experimental: () => {
            cy.get('#edge-case-contains').evaluate(([container]: HTMLElement[]) => {
              setTimeout(() => container.insertAdjacentHTML('beforeend', '<span class=\'count\'>100</span>'), 300)
            })

            cy.get('#edge-case-contains').contains('.count', 100).should('have.length', 1)
            .evaluate(([count]: HTMLElement[]) => count === document.querySelector('#edge-case-contains')?.lastElementChild)
            .should('be.true')
          },
        })
      })

      it('returns the first matched element when multiple match and there is no filter', () => {
        byDriver({
          legacy: () => {
            const icon = cy.$$('#edge-case-contains i:contains(25)')

            cy.get('#edge-case-contains').contains(25).then(($icon) => {
              expect($icon.length).to.eq(1)

              expect($icon.get(0)).to.eq(icon.get(0))
            })
          },
          experimental: () => {
            cy.get('#edge-case-contains').contains(25).should('have.length', 1)
            .evaluate(([icon]: HTMLElement[]) => icon === Array.from(document.querySelectorAll('#edge-case-contains i')).find((el) => el.textContent?.includes('25')))
            .should('be.true')
          },
        })
      })
    })

    describe('special characters', () => {
      const specialCharacters = '\' " [ ] { } . @ # $ % ^ & * ( ) , ; : ~'.split(' ')

      it(`finds selector with characters`, () => {
        byDriver({
          legacy: () => {
            Cypress.config({ numTestsKeptInMemory: 0 })
            _.each(specialCharacters, (char) => {
              const button = $(`<button id="form-field${char}:r1:">special char ${char} content</button>`).appendTo(cy.$$('body'))

              cy.contains('button', char).then(($button) => {
                expect($button.get(0)).to.eq(button.get(0))
              })
            })
          },
          experimental: () => {
            Cypress.config({ numTestsKeptInMemory: 0 })
            appendToAutBody(specialCharacters.map((char, i) => `<button data-char-index="${i}" id="form-field${char}:r1:">special char ${char} content</button>`).join(''))

            _.each(specialCharacters, (char, i) => {
              cy.contains('button', char).should('have.attr', 'data-char-index', String(i))
            })
          },
        })
      })

      it(`finds content by regex with characters`, () => {
        byDriver({
          legacy: () => {
            _.each(specialCharacters, (char) => {
              const span = $(`<span>special char ${char} content</span>`).appendTo(cy.$$('body'))

              cy.contains('span', new RegExp(_.escapeRegExp(char))).then(($span) => {
                const el = $span?.[0] as unknown as HTMLElement

                expect(el).to.eq(span.get(0))
              })
            })
          },
          experimental: () => {
            appendToAutBody(specialCharacters.map((char, i) => `<span data-char-index="${i}">special char ${char} content</span>`).join(''))

            _.each(specialCharacters, (char, i) => {
              cy.contains('span', new RegExp(_.escapeRegExp(char))).should('have.attr', 'data-char-index', String(i))
            })
          },
        })
      })

      // https://github.com/cypress-io/cypress/issues/24911
      // Reproducing this needs `=` and `[` in the same string, so the special
      // characters are combined here rather than exercised one at a time.
      describe('combined', () => {
        const content = 'This is a custom label ~!@#$%^&*()_+=-[]{}\\|:",./? UID'

        it('finds a descendant', () => {
          byDriver({
            legacy: () => {
              const label = $('<label></label>').text(content).appendTo(cy.$$('body'))

              cy.contains('label', content).then(($label) => {
                expect($label.get(0)).to.eq(label.get(0))
              })
            },
            experimental: () => {
              cy.get('body').evaluate({ args: { content } }, ([body]: HTMLElement[], args: { content: string }) => {
                const label = document.createElement('label')

                label.id = 'combined-chars-descendant'
                label.textContent = args.content
                body.append(label)
              })

              cy.contains('label', content).should('have.id', 'combined-chars-descendant')
            },
          })
        })

        it('finds the subject itself', () => {
          byDriver({
            legacy: () => {
              // With no matching descendant, .contains() filters the subject, which
              // runs the selector through jQuery's matchesSelector rather than find()
              const label = $('<label id="combined-chars"></label>').text(content).appendTo(cy.$$('body'))

              cy.get('#combined-chars').contains(content).then(($label) => {
                expect($label.get(0)).to.eq(label.get(0))
              })
            },
            experimental: () => {
              // With no matching descendant, .contains() filters the subject, which
              // runs the selector through jQuery's matchesSelector rather than find()
              cy.get('body').evaluate({ args: { content } }, ([body]: HTMLElement[], args: { content: string }) => {
                const label = document.createElement('label')

                label.id = 'combined-chars'
                label.textContent = args.content
                body.append(label)
              })

              cy.get('#combined-chars').contains(content).should('have.id', 'combined-chars')
            },
          })
        })

        it('asserts on the content', () => {
          byDriver({
            legacy: () => {
              $('<label id="combined-chars-assertion"></label>').text(content).appendTo(cy.$$('body'))

              cy.get('#combined-chars-assertion').should('contain', content)
            },
            experimental: () => {
              cy.get('body').evaluate({ args: { content } }, ([body]: HTMLElement[], args: { content: string }) => {
                const label = document.createElement('label')

                label.id = 'combined-chars-assertion'
                label.textContent = args.content
                body.append(label)
              })

              cy.get('#combined-chars-assertion').should('contain', content)
            },
          })
        })

        it('reports missing content as not found', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('Expected to find content')
            done()
          })

          cy.contains('label', content, { timeout: 100 })
        })
      })
    })

    describe('.log', () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          if (attrs.name === 'contains') {
            this.lastLog = log
          }

          this.logs?.push(log)
        })

        return null
      })

      // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
      it('logs immediately before resolving', (done) => {
        cy.on('log:added', (attrs, log) => {
          if (attrs.name === 'contains') {
            expect(log.pick('state', 'type')).to.deep.eq({
              state: 'pending',
              type: 'child',
            })

            done()
          }
        })

        cy.get('body').contains('foo')
      })

      it('snapshots and ends after finding element', () => {
        cy.contains('foo').then(function () {
          expect(this.lastLog.get('ended')).to.be.true
          expect(this.lastLog.get('state')).to.eq('passed')
          expect(this.lastLog.get('snapshots').length).to.eq(1)

          expect(this.lastLog.get('snapshots')[0]).to.be.an('object')
        })
      })

      // GOOD: [ {name: get} , {name: contains} ]
      // BAD:  [ {name: get} , {name: get} , {name: contains} ]
      it('silences internal cy.get() log', () => {
        cy.get('#complex-contains').contains('nested contains').then(function ($label) {
          const names = _.map(this.logs, (log) => log.get('name'))

          assertLogLength(this.logs, 2)

          expect(names).to.deep.eq(['get', 'contains'])
        })
      })

      it('passes in $el', () => {
        byDriver({
          legacy: () => {
            cy.get('#complex-contains').contains('nested contains').then(function ($label) {
              expect(this.lastLog.get('$el').get(0)).to.eq($label.get(0))
            })
          },
          experimental: () => {
            cy.get('#complex-contains').contains('nested contains').then(function ($label) {
              expect(_.isEqual(this.lastLog.remoteSubject, $label)).to.be.true
            })
          },
        })
      })

      it('sets type to child when used as a child command', () => {
        cy.get('#specific-contains').contains('foo').then(function () {
          expect(this.lastLog.get('type')).to.eq('child')

          cy.document().contains('foo').then(function () {
            expect(this.lastLog.get('type')).to.eq('child')
          })
        })
      })

      it('sets type to parent when used as a parent command', () => {
        cy.contains('foo').then(function () {
          expect(this.lastLog.get('type')).to.eq('parent')
        })
      })

      it('logs when not exists', () => {
        byDriver({
          legacy: () => {
            cy.contains('does-not-exist').should('not.exist').then(function () {
              expect(this.lastLog.get('message')).to.eq('does-not-exist')

              expect(this.lastLog.get('$el').length).to.eq(0)
            })
          },
          experimental: () => {
            cy.contains('does-not-exist').should('not.exist').then(function () {
              expect(this.lastLog.get('message')).to.eq('does-not-exist')

              expect(this.lastLog.get('$el')).not.to.be.ok
            })
          },
        })
      })

      it('logs when should be visible with filter', () => {
        byDriver({
          legacy: () => {
            cy.contains('div', 'Nested Find').should('be.visible').then(function ($div) {
              expect(this.lastLog.get('message')).to.eq('div, Nested Find')

              expect(this.lastLog.get('$el').get(0)).to.eq($div.get(0))
            })
          },
          experimental: () => {
            cy.contains('div', 'Nested Find').should('be.visible').then(function ($div) {
              expect(this.lastLog.get('message')).to.eq('div, Nested Find')

              expect(_.isEqual(this.lastLog.remoteSubject, $div)).to.be.true
            })
          },
        })
      })

      // https://github.com/cypress-io/cypress/issues/1119
      it('logs "contains 0" on cy.contains(0)', function () {
        byDriver({
          legacy: () => {
            cy.state('document').write('<span>0</span>')

            cy.contains(0).then(() => {
              expect(this.lastLog.get('name')).to.eq('contains')
              expect(this.lastLog.get('message')).to.eq('0')
            })
          },
          experimental: () => {
            appendToAutBody('<span>0</span>')

            cy.contains(0).then(() => {
              expect(this.lastLog.get('name')).to.eq('contains')
              expect(this.lastLog.get('message')).to.eq('0')
            })
          },
        })
      })

      it('#consoleProps', () => {
        byDriver({
          legacy: () => {
            const $complex = cy.$$('#complex-contains')

            cy.get('#complex-contains').contains('nested contains').then(function ($label) {
              const consoleProps = this.lastLog.invoke('consoleProps')

              expect(consoleProps).to.deep.eq({
                name: 'contains',
                type: 'command',
                props: {
                  Content: 'nested contains',
                  'Applied To': $complex.get(0),
                  Yielded: $label.get(0),
                  Elements: 1,
                },
              })
            })
          },
          experimental: () => {
            cy.get('#complex-contains').contains('nested contains').then(function () {
              const consoleProps = this.lastLog.invoke('consoleProps')

              expect(consoleProps).to.deep.eq({
                name: 'contains',
                type: 'command',
                props: {
                  Content: 'nested contains',
                  'Applied To': '<form#complex-contains>',
                  Yielded: '<label>',
                  Elements: 1,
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

          this.logs?.push(log)
        })

        return null
      })

      describe('in a document without a <body>', () => {
        beforeEach(() => {
          byDriver({
            legacy: () => {
              cy.document().then((doc) => {
                doc.body.remove()
              })
            },
            experimental: () => {
              cy.evaluate(() => document.body.remove())
            },
          })
        })

        it('throws when there is no filter', (done) => {
          cy.on('fail', (err) => {
            expect(err.name).to.eq('AssertionError')
            expect(err.message).to.include('Expected to find content: \'brand new content\' but never did.')

            done()
          })

          cy.contains('brand new content')
        })

        it('throws when there is a filter', (done) => {
          cy.on('fail', (err) => {
            expect(err.name).to.eq('AssertionError')
            expect(err.message).to.include('Expected to find content: \'brand new content\' within the selector: \'span\' but never did.')

            done()
          })

          cy.contains('span', 'brand new content')
        })
      })

      _.each([undefined, null], (val) => {
        it(`throws when text is ${val}`, (done) => {
          cy.on('fail', (err) => {
            expect(err.name).to.eq('CypressError')
            expect(err.message).to.eq('`cy.contains()` can only accept a string, number or regular expression.')
            expect(err.docsUrl).to.eq('https://on.cypress.io/contains')

            done()
          })

          // @ts-expect-error - testing invalid argument
          cy.contains(val)
        })
      })

      it('throws on a blank string', (done) => {
        cy.on('fail', (err) => {
          expect(err.name).to.eq('CypressError')
          expect(err.message).to.eq('`cy.contains()` cannot be passed an empty string.')
          expect(err.docsUrl).to.eq('https://on.cypress.io/contains')

          done()
        })

        cy.contains('')
      })

      it('logs once on error', function (done) {
        cy.on('fail', (err) => {
          assertLogLength(this.logs, 1)

          done()
        })

        // @ts-expect-error - testing invalid argument
        cy.contains(undefined)
      })

      it('throws when passed a subject not an element', (done) => {
        cy.on('fail', () => {
          done()
        })

        cy.wrap('foo').contains('bar')
      })

      it('throws when there is no filter and no subject', (done) => {
        cy.on('fail', (err) => {
          expect(err.name).to.eq('AssertionError')
          expect(err.message).to.include('Expected to find content: \'brand new content\' but never did.')

          done()
        })

        cy.contains('brand new content')
      })

      it('throws when there is a filter', (done) => {
        cy.on('fail', (err) => {
          expect(err.name).to.eq('AssertionError')
          expect(err.message).to.include('Expected to find content: \'brand new content\' within the selector: \'span\' but never did.')

          done()
        })

        cy.contains('span', 'brand new content')
      })

      it('throws when there is no filter but there is a subject', (done) => {
        cy.on('fail', (err) => {
          expect(err.name).to.eq('AssertionError')
          expect(err.message).to.include('Expected to find content: \'0\' within the element: <div.badge> but never did.')

          done()
        })

        cy.get('#edge-case-contains').find('.badge').contains(0)
      })

      it('throws when there is both a subject and a filter', (done) => {
        cy.on('fail', (err) => {
          expect(err.name).to.eq('AssertionError')
          expect(err.message).to.include('Expected to find content: \'foo\' within the element: <div#edge-case-contains> and with the selector: \'ul\' but never did.')

          done()
        })

        cy.get('#edge-case-contains').contains('ul', 'foo')
      })

      it('throws after timing out while not trying to find an element that contains content', (done) => {
        cy.on('fail', (err) => {
          expect(err.name).to.eq('AssertionError')
          expect(err.message).to.include('Expected not to find content: \'button\' but continuously found it.')

          done()
        })

        cy.contains('button').should('not.exist')
      })

      it('logs out $el when existing $el is found even on failure', function (done) {
        byDriver({
          legacy: () => {
            const button = cy.$$('#button')

            cy.once('fail', (err) => {
              assertLogLength(this.logs, 2)

              const containsLog = this.logs[0]
              const assertionLog = this.logs[1]

              expect(err.message).to.contain(`Expected not to find content: 'button' but continuously found it.`)

              expect(containsLog.get('state')).to.eq('passed')
              expect(containsLog.get('error')).to.be.undefined
              expect(containsLog.get('$el').get(0)).to.eq(button.get(0))
              const consoleProps = containsLog.invoke('consoleProps')

              expect(consoleProps.props.Yielded).to.eq(button.get(0))
              expect(consoleProps.props.Elements).to.eq(button.length)

              expect(assertionLog.get('state')).to.eq('failed')
              expect(err.message).to.include(assertionLog.get('error').message)

              done()
            })

            cy.contains('button').should('not.exist')
          },
          experimental: () => {
            cy.once('fail', (err) => {
              assertLogLength(this.logs, 2)

              const containsLog = this.logs[0]
              const assertionLog = this.logs[1]

              expect(err.message).to.contain(`Expected not to find content: 'button' but continuously found it.`)

              expect(containsLog.get('state')).to.eq('passed')
              expect(containsLog.get('error')).to.be.undefined
              expect(_.isEmpty(containsLog.remoteSubject)).to.be.false
              const consoleProps = containsLog.invoke('consoleProps')

              expect(consoleProps.props.Yielded).to.eq('<button#button>')
              expect(consoleProps.props.Elements).to.eq(1)

              expect(assertionLog.get('state')).to.eq('failed')
              expect(err.message).to.include(assertionLog.get('error').message)

              done()
            })

            cy.contains('button').should('not.exist')
          },
        })
      })

      it('throws when assertion is have.length > 1', function (done) {
        cy.once('fail', (err) => {
          assertLogLength(this.logs, 2)

          const containsLog = this.logs[0]
          const assertionLog = this.logs[1]

          expect(err.message).to.eq('`cy.contains()` only ever returns one element, so you cannot assert on a `length` greater than one.')
          expect(err.docsUrl).to.eq('https://on.cypress.io/contains')

          expect(containsLog.get('state')).to.eq('passed')
          expect(containsLog.get('error')).to.be.undefined

          expect(assertionLog.get('state')).to.eq('failed')
          expect(err.message).to.include(assertionLog.get('error').message)

          done()
        })

        cy.contains('Nested Find').should('have.length', 2)
      })
    })
  })
})
