import {
  assertLogLength,
  attachKeyListeners,
  shouldBeCalledOnce,
  shouldNotBeCalled,
  attachListeners,
  defineWindowStub,
} from '../../../support/utils'
import { byDriver } from '../../../support/driver'

const { _, $ } = Cypress

// Changes the elements a selector finds in the AUT, leaving the command log as the legacy bodies' jQuery does
const changeEls = <E extends HTMLElement>(selector: string, fn: (els: E[]) => void) => {
  cy.get(selector, { log: false }).evaluate({ log: false }, fn)
}

// Prepends an input with `id` to the body, covered by a span, as the legacy bodies do with jQuery
const prependCoveredInput = (id: string, spanStyle: Record<string, string> = {}) => {
  cy.get('body', { log: false }).evaluate({ args: { id, spanStyle }, log: false }, ([body]: HTMLElement[], { id, spanStyle }) => {
    const input = document.createElement('input')

    input.id = id
    body.prepend(input)

    const rect = input.getBoundingClientRect()
    const span = document.createElement('span')

    span.textContent = 'span on input'
    Object.assign(span.style, { position: 'absolute', left: `${rect.left + window.scrollX}px`, top: `${rect.top + window.scrollY}px`, padding: '5px', display: 'inline-block', backgroundColor: 'yellow' }, spanStyle)
    body.prepend(span)
  })
}

// Replaces the page with `#target` in a container that scrolls, `offset` px down from its top, so
// where an action scrolls it shows the `block` alignment it asked for. An action's `scrollIntoView`
// runs in the agent's isolated world, where a spy in the page can't see it.
const buildScroller = (targetHtml: string, offset: number) => {
  cy.get('body', { log: false }).evaluate({ args: { targetHtml, offset }, log: false }, ([body]: HTMLElement[], { targetHtml, offset }) => {
    body.innerHTML = `<div id="scroller" style="height: 200px; overflow-y: scroll"><div style="height: ${offset}px"></div>${targetHtml}<div style="height: 1000px"></div></div>`
  })
}

// How far the target sits from the top and bottom edges of the container's scrollport
const readTargetEdges = () => {
  return cy.get('#scroller').evaluate(([scroller]: HTMLElement[]) => {
    const port = scroller.getBoundingClientRect()
    const target = scroller.querySelector('#target')!.getBoundingClientRect()
    const portTop = port.top + scroller.clientTop

    return { top: target.top - portTop, bottom: portTop + scroller.clientHeight - target.bottom, scrollTop: scroller.scrollTop }
  })
}

describe('src/cy/commands/actions/type - #clear', () => {
  beforeEach(() => {
    cy.visit('/fixtures/dom.html')
  })

  it('does not change the subject', () => {
    byDriver({
      legacy: () => {
        const textarea = cy.$$('textarea')

        cy.get('textarea').clear().then(($textarea) => {
          expect($textarea[0]).to.eq(textarea[0])
        })
      },
      experimental: () => {
        cy.get('textarea').clear().should('match', 'textarea')
      },
    })
  })

  it('removes the current value', () => {
    byDriver({
      legacy: () => {
        const textarea = cy.$$('#comments')

        textarea.val('foo bar')

        // make sure it really has that value first
        expect(textarea).to.have.value('foo bar')

        cy.get('#comments').clear().then(($textarea) => {
          expect($textarea).to.have.value('')
        })
      },
      experimental: () => {
        changeEls('#comments', ([textarea]: HTMLTextAreaElement[]) => {
          textarea.value = 'foo bar'
        })

        // make sure it really has that value first
        cy.get('#comments').should('have.value', 'foo bar')

        cy.get('#comments').clear().should('have.value', '')
      },
    })
  })

  it('waits until element is no longer disabled', () => {
    byDriver({
      legacy: () => {
        const clicked = cy.stub()
        const textarea = cy.$$('#comments').val('foo bar').prop('disabled', true)

        const retried = cy.stub()

        textarea.on('click', clicked)

        cy.on('command:retry', _.after(3, () => {
          textarea.prop('disabled', false)
          retried()
        }))

        cy.get('#comments').clear().then(() => {
          expect(clicked).to.be.calledOnce

          expect(retried).to.be.called
        })
      },
      experimental: () => {
        const retried = cy.stub()

        cy.on('command:retry', retried)

        attachListeners(['click'])({ textarea: '#comments' })
        changeEls('#comments', ([textarea]: HTMLTextAreaElement[]) => {
          textarea.value = 'foo bar'
          textarea.disabled = true
          // the test can't change the AUT from a command:retry listener, so the AUT re-enables it while the command retries
          setTimeout(() => {
            textarea.disabled = false
          }, 300)
        })

        cy.get('#comments').clear()
        cy.get('@textarea:click').should('be.calledOnce').then(() => {
          expect(retried).to.be.called
        })
      },
    })
  })

  it('requeries if the DOM rerenders during actionability', () => {
    byDriver({
      legacy: () => {
        const clicked = cy.stub()
        const retried = cy.stub()

        const textarea = cy.$$('#comments').val('foo bar').prop('disabled', true)

        cy.on('command:retry', _.after(3, () => {
          if (!retried.callCount) {
            textarea.replaceWith(textarea[0].outerHTML)
            cy.$$('#comments').prop('disabled', false).on('click', clicked)
            retried()
          }
        }))

        cy.get('#comments').clear().then(() => {
          expect(clicked).to.be.calledOnce
          expect(retried).to.be.called
        })
      },
      experimental: () => {
        const retried = cy.stub()

        cy.on('command:retry', retried)

        defineWindowStub('onCommentsClick', 'comments:click')
        changeEls('#comments', ([textarea]: HTMLTextAreaElement[]) => {
          textarea.value = 'foo bar'
          textarea.disabled = true
          setTimeout(() => {
            const replaced = textarea.cloneNode(true) as HTMLTextAreaElement

            textarea.replaceWith(replaced)

            replaced.disabled = false
            replaced.addEventListener('click', () => window['onCommentsClick']())
          }, 300)
        })

        cy.get('#comments').clear()
        cy.get('@comments:click').should('be.calledOnce').then(() => {
          expect(retried).to.be.called
        })
      },
    })
  })

  it('can force clear even when being covered by another element', () => {
    byDriver({
      legacy: () => {
        const $input = $('<input />')
        .attr('id', 'input-covered-in-span')
        .prependTo(cy.$$('body'))

        const left = $input.offset()?.left || 0
        const top = $input.offset()?.top || 0

        $('<span>span on input</span>')
        .css('position', 'absolute')
        .css('left', left)
        .css('top', top)
        .css('padding', '5px')
        .css('display', 'inline-block')
        .css('backgroundColor', 'yellow')
        .prependTo(cy.$$('body'))

        const clicked = cy.stub()

        $input.on('click', clicked)

        cy.get('#input-covered-in-span').clear({ force: true }).then(() => {
          expect(clicked).to.be.called
        })
      },
      experimental: () => {
        prependCoveredInput('input-covered-in-span')
        attachListeners(['click'])({ input: '#input-covered-in-span' })

        cy.get('#input-covered-in-span').clear({ force: true })
        cy.get('@input:click').should('be.called')
      },
    })
  })

  it('can specify scrollBehavior in options', () => {
    byDriver({
      legacy: () => {
        cy.get('input:first').then((el) => {
          cy.spy(el[0], 'scrollIntoView')
        })

        cy.get('input:first').clear({ scrollBehavior: 'bottom' })

        cy.get('input:first').then((el) => {
          expect(el[0].scrollIntoView).calledWith({ block: 'end' })
        })
      },
      experimental: () => {
        buildScroller('<input id="target">', 600)

        cy.get('#target').clear({ scrollBehavior: 'bottom' })

        readTargetEdges().its('bottom').should('be.closeTo', 0, 1)
      },
    })
  })

  it('does not scroll when scrollBehavior is false in options', () => {
    byDriver({
      legacy: () => {
        cy.get('input:first').then((el) => {
          cy.spy(el[0], 'scrollIntoView')
        })

        cy.get('input:first').clear({ scrollBehavior: false })

        cy.get('input:first').then((el) => {
          expect(el[0].scrollIntoView).not.to.be.called
        })
      },
      experimental: () => {
        buildScroller('<input id="target">', 50)

        cy.get('#target').clear({ scrollBehavior: false })

        readTargetEdges().its('scrollTop').should('eq', 0)
      },
    })
  })

  // https://github.com/cypress-io/cypress/issues/4233
  it('can scroll to an element behind a sticky header', () => {
    cy.viewport(400, 400)
    cy.visit('./fixtures/sticky-header.html')
    cy.get('input:first').clear()
  })

  // https://github.com/cypress-io/cypress/issues/5835
  it('can force clear when hidden in input', () => {
    byDriver({
      legacy: () => {
        const input = cy.$$('input:first')
        .val('foo')
        .hide()

        attachKeyListeners({ input })
        cy.get('input:first')
        .focus()
        .clear({ force: true })
        .should('have.value', '')

        cy.getAll('input', 'keydown input keyup').each(shouldBeCalledOnce)
        cy.getAll('input', 'textInput keypress').each(shouldNotBeCalled)
      },
      experimental: () => {
        changeEls('input:first', ([input]: HTMLInputElement[]) => {
          input.value = 'foo'
          input.style.display = 'none'
        })

        attachKeyListeners({ input: 'input:first' })
        cy.get('input:first')
        .focus()
        .clear({ force: true })
        .should('have.value', '')

        cy.getAll('input', 'keydown input keyup').each(shouldBeCalledOnce)
        cy.getAll('input', 'textInput keypress').each(shouldNotBeCalled)
      },
    })
  })

  it('can force clear when hidden in textarea', () => {
    byDriver({
      legacy: () => {
        const textarea = cy.$$('textarea:first')
        .val('foo')
        .hide()

        attachKeyListeners({ textarea })
        cy.get('textarea:first')
        .focus()
        .clear({ force: true })
        .should('have.value', '')

        cy.getAll('textarea', 'keydown input keyup').each(shouldBeCalledOnce)
        cy.getAll('textarea', 'textInput keypress').each(shouldNotBeCalled)
      },
      experimental: () => {
        changeEls('textarea:first', ([textarea]: HTMLTextAreaElement[]) => {
          textarea.value = 'foo'
          textarea.style.display = 'none'
        })

        attachKeyListeners({ textarea: 'textarea:first' })
        cy.get('textarea:first')
        .focus()
        .clear({ force: true })
        .should('have.value', '')

        cy.getAll('textarea', 'keydown input keyup').each(shouldBeCalledOnce)
        cy.getAll('textarea', 'textInput keypress').each(shouldNotBeCalled)
      },
    })
  })

  it('passes timeout and interval down to click', (done) => {
    byDriver({
      legacy: () => {
        const input = $('<input />').attr('id', 'input-covered-in-span').prependTo(cy.$$('body'))

        const left = input.offset()?.left || 0
        const top = input.offset()?.top || 0

        $('<span>span on input</span>')
        .css('position', 'absolute')
        .css('left', left)
        .css('top', top)
        .css('padding', 5)
        .css('display', 'inline-block')
        .css('backgroundColor', 'yellow')
        .prependTo(cy.$$('body'))

        cy.on('command:retry', (options) => {
          expect(options.timeout).to.eq(1000)
          expect(options.interval).to.eq(60)

          done()
        })

        // @ts-expect-error: TODO: Internal types for clear should accept interval
        cy.get('#input-covered-in-span').clear({ timeout: 1000, interval: 60 })
      },
      experimental: () => {
        prependCoveredInput('input-covered-in-span')

        cy.on('command:retry', (options) => {
          expect(options.timeout).to.eq(1000)
          expect(options.interval).to.eq(60)

          done()
        })

        // @ts-expect-error: TODO: Internal types for clear should accept interval
        cy.get('#input-covered-in-span').clear({ timeout: 1000, interval: 60 })
      },
    })
  })

  context('works on input type', () => {
    const inputTypes = [
      'date',
      'datetime',
      'datetime-local',
      'email',
      'month',
      'number',
      'password',
      'search',
      'tel',
      'text',
      'time',
      'url',
      'week',
    ]

    inputTypes.forEach((type) => {
      it(type, () => {
        byDriver({
          legacy: () => {
            cy.get(`#${type}-with-value`).clear().then(($input) => {
              expect($input.val()).to.equal('')
            })
          },
          experimental: () => {
            cy.get(`#${type}-with-value`).clear().should('have.value', '')
          },
        })
      })
    })
  })

  describe('assertion verification', () => {
    beforeEach(function () {
      cy.on('log:added', (attrs, log) => {
        if (log.get('name') === 'assert') {
          this.lastLog = log
        }
      })
    })

    it('eventually passes the assertion', () => {
      byDriver({
        legacy: () => {
          cy.$$('input:first').keyup(function () {
            _.delay(() => {
              $(this).addClass('cleared')
            }, 100)
          })

          cy.get('input:first').clear().should('have.class', 'cleared').then(function () {
            const { lastLog } = this

            expect(lastLog.get('name')).to.eq('assert')
            expect(lastLog.get('state')).to.eq('passed')

            expect(lastLog.get('ended')).to.be.true
          })
        },
        experimental: () => {
          changeEls('input:first', ([input]) => {
            input.addEventListener('keyup', () => {
              setTimeout(() => {
                input.classList.add('cleared')
              }, 100)
            })
          })

          cy.get('input:first').clear().should('have.class', 'cleared').then(function () {
            const { lastLog } = this

            expect(lastLog.get('name')).to.eq('assert')
            expect(lastLog.get('state')).to.eq('passed')

            expect(lastLog.get('ended')).to.be.true
          })
        },
      })
    })

    it('eventually passes the assertion on multiple inputs', () => {
      byDriver({
        legacy: () => {
          cy.$$('input').keyup(function () {
            _.delay(() => {
              $(this).addClass('cleared')
            }, 100)
          })

          cy.get('input').invoke('slice', 0, 2).clear().should('have.class', 'cleared')
        },
        experimental: () => {
          changeEls('input', (inputs) => {
            inputs.forEach((input) => {
              input.addEventListener('keyup', () => {
                setTimeout(() => {
                  input.classList.add('cleared')
                }, 100)
              })
            })
          })

          cy.get('input').invoke('slice', 0, 2).clear().should('have.class', 'cleared')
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
    })

    it('throws when not a dom subject', (done) => {
      cy.on('fail', (err) => {
        done()
      })

      cy.noop({}).clear()
    })

    it('throws when subject is not in the document', (done) => {
      byDriver({
        legacy: () => {
          const cleared = cy.stub()

          const input = cy.$$('input:first').val('123').keydown((e) => {
            cleared()

            input.remove()
          })

          cy.on('fail', (err) => {
            expect(cleared).to.be.calledOnce
            expect(err.message).to.include('`cy.clear()` failed because the page updated')

            done()
          })

          cy.get('input:first').clear().clear()
        },
        experimental: () => {
          const cleared = defineWindowStub('onInputKeydown', 'input:keydown')

          // a locator finds its elements again for each command, so after the input is removed,
          // `input:first` would find the next input, and `#input` finds nothing
          changeEls('#input', ([input]: HTMLInputElement[]) => {
            input.value = '123'
            input.addEventListener('keydown', () => {
              window['onInputKeydown']()
              input.remove()
            })
          })

          cy.on('fail', (err) => {
            expect(cleared).to.be.calledOnce
            expect(err.message).to.include('`cy.clear()` failed because it requires a DOM element')

            done()
          })

          cy.get('#input').clear().clear()
        },
      })
    })

    it('throws if any subject isnt a textarea or text-like', function (done) {
      cy.on('fail', (err) => {
        const { lastLog } = this

        assertLogLength(this.logs, 3)
        expect(lastLog.get('error')).to.eq(err)
        expect(err.message).to.include('`cy.clear()` failed because it requires a valid clearable element.')
        expect(err.message).to.include('The element cleared was:')
        expect(err.message).to.include('`<form id="checkboxes">...</form>`')
        expect(err.message).to.include(`A clearable element is one of the following:`)
        expect(err.docsUrl).to.equal('https://on.cypress.io/clear')

        done()
      })

      cy.get('textarea:first,form#checkboxes').clear()
    })

    it('throws if any subject isnt a :text', (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('`cy.clear()` failed because it requires a valid clearable element.')
        expect(err.message).to.include('The element cleared was:')
        expect(err.message).to.include('`<div id="does-not-wrap-input">Text</div>`')
        expect(err.message).to.include(`A clearable element is one of the following:`)
        expect(err.docsUrl).to.equal('https://on.cypress.io/clear')

        done()
      })

      cy.get('#does-not-wrap-input').clear()
    })

    it('throws center hidden error if the element is too high', (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('`cy.clear()` failed because the center of this element is hidden from view')

        done()
      })

      cy.get('#dom').clear()
    })

    it('throws on an input radio', (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('`cy.clear()` failed because it requires a valid clearable element.')
        expect(err.message).to.include('The element cleared was:')
        expect(err.message).to.include('`<input type="radio" name="gender" value="male">`')
        expect(err.message).to.include(`A clearable element is one of the following:`)
        expect(err.docsUrl).to.equal('https://on.cypress.io/clear')
        done()
      })

      cy.get(':radio').clear()
    })

    it('throws on an input checkbox', (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('`cy.clear()` failed because it requires a valid clearable element.')
        expect(err.message).to.include('The element cleared was:')
        expect(err.message).to.include('`<input type="checkbox" name="colors" value="blue">`')
        expect(err.message).to.include(`A clearable element is one of the following:`)
        expect(err.docsUrl).to.equal('https://on.cypress.io/clear')

        done()
      })

      cy.get(':checkbox').clear()
    })

    it('throws when the subject isnt visible', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('input:text:first').show().hide()

          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.clear()` failed because this element is not visible')

            done()
          })

          cy.get('input:text:first').clear()
        },
        experimental: () => {
          changeEls('input:text:first', ([input]) => {
            input.style.display = 'none'
          })

          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.clear()` failed because this element is not visible')

            done()
          })

          cy.get('input:text:first').clear()
        },
      })
    })

    it('throws when subject is disabled', function (done) {
      byDriver({
        legacy: () => {
          cy.$$('input:text:first').prop('disabled', true)

          cy.on('fail', (err) => {
            // get + type logs
            expect(this.logs.length).eq(2)
            expect(err.message).to.include('`cy.clear()` failed because this element is `disabled`:\n')

            done()
          })

          cy.get('input:text:first').clear()
        },
        experimental: () => {
          changeEls('input:text:first', ([input]: HTMLInputElement[]) => {
            input.disabled = true
          })

          cy.on('fail', (err) => {
            // get + type logs
            expect(this.logs.length).eq(2)
            expect(err.message).to.include('`cy.clear()` failed because this element is `disabled`:\n')

            done()
          })

          cy.get('input:text:first').clear()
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

      cy.clear()
    })

    it('throws when input cannot be cleared', function (done) {
      byDriver({
        legacy: () => {
          const $input = $('<input />')
          .attr('id', 'input-covered-in-span')
          .prependTo(cy.$$('body'))

          const left = $input.offset()?.left || 0
          const top = $input.offset()?.top || 0

          $('<span>span on input</span>')
          .css('position', 'absolute')
          .css('left', left)
          .css('top', top)
          .css('padding', '5px')
          .css('display', 'inline-block')
          .css('backgroundColor', 'yellow')
          .css('width', '120px')
          .prependTo(cy.$$('body'))

          cy.on('fail', (err) => {
            assertLogLength(this.logs, 2)
            expect(err.message).to.include('`cy.clear()` failed because this element')
            expect(err.message).to.include('is being covered by another element')

            done()
          })

          cy.get('#input-covered-in-span').clear()
        },
        experimental: () => {
          prependCoveredInput('input-covered-in-span', { width: '120px' })

          cy.on('fail', (err) => {
            assertLogLength(this.logs, 2)
            expect(err.message).to.include('`cy.clear()` failed because this element')
            expect(err.message).to.include('is being covered by another element')

            done()
          })

          cy.get('#input-covered-in-span').clear()
        },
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

      cy.get('input:first').clear().should('have.class', 'cleared')
    })

    it('does not log an additional log on failure', function (done) {
      const logs: any[] = []

      cy.on('log:added', (attrs, log) => {
        return logs.push(log)
      })

      cy.on('fail', () => {
        assertLogLength(this.logs, 3)

        done()
      })

      cy.get('input:first').clear().should('have.class', 'cleared')
    })
  })

  describe('.log', () => {
    beforeEach(function () {
      cy.on('log:added', (attrs, log) => {
        this.lastLog = log
      })
    })

    it('can turn off logging when protocol is disabled', function () {
      cy.state('isProtocolEnabled', false)
      cy.on('_log:added', (attrs, log) => {
        this.hiddenLog = log
      })

      cy.get('input:first').clear({ log: false })
      .then(function () {
        const { lastLog, hiddenLog } = this

        expect(lastLog.get('name')).to.eq('get')
        expect(hiddenLog).to.be.undefined
      })
    })

    it('can send hidden log when protocol is enabled', function () {
      cy.state('isProtocolEnabled', true)
      cy.on('_log:added', (attrs, log) => {
        this.hiddenLog = log
      })

      cy.get('input:first').clear({ log: false })
      .then(function () {
        const { lastLog, hiddenLog } = this

        expect(lastLog.get('name')).to.eq('get')

        expect(hiddenLog).to.be.ok
        expect(hiddenLog.get('name'), 'log name').to.eq('clear')
        expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
        expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(1)
      })
    })

    it('logs immediately before resolving', () => {
      byDriver({
        legacy: () => {
          const $input = cy.$$('input:first')

          let expected = false

          cy.on('log:added', (attrs, log) => {
            if (log.get('name') === 'clear') {
              expect(log.get('state')).to.eq('pending')
              expect(log.get('$el').get(0)).to.eq($input.get(0))

              expected = true
            }
          })

          cy.get('input:first').clear().then(() => {
            expect(expected).to.be.true
          })
        },
        experimental: () => {
          let expected = false

          // the log keeps the subject's locator as `remoteSubject` rather than an element in $el
          cy.on('log:added', (attrs, log) => {
            if (log.get('name') === 'clear') {
              expect(log.get('state')).to.eq('pending')
              expect(log.remoteSubject?.selector).to.eq('input:first')

              expected = true
            }
          })

          cy.get('input:first').clear().then(() => {
            expect(expected).to.be.true
          })
        },
      })
    })

    it('ends', () => {
      const logs: any[] = []

      cy.on('log:added', (attrs, log) => {
        if (log.get('name') === 'clear') {
          logs.push(log)
        }
      })

      cy.get('input').invoke('slice', 0, 2).clear().then(() => {
        _.each(logs, (log) => {
          expect(log.get('state')).to.eq('passed')

          expect(log.get('ended')).to.be.true
        })
      })
    })

    it('snapshots after clicking', () => {
      cy.get('input:first').clear().then(function ($input) {
        const { lastLog } = this

        expect(lastLog.get('snapshots').length).to.eq(1)

        expect(lastLog.get('snapshots')[0]).to.be.an('object')
      })
    })

    it('logs deltaOptions', () => {
      cy.get('input:first').clear({ force: true, timeout: 1000 }).then(function () {
        const { lastLog } = this

        expect(lastLog.get('message')).to.eq('{force: true, timeout: 1000}')

        expect(lastLog.invoke('consoleProps').props.Options).to.deep.eq({ force: true, timeout: 1000 })
      })
    })

    it('logs console props', () => {
      cy.get('input:first')
      .clear().then(function () {
        const { lastLog } = this
        const consoleProps = lastLog.invoke('consoleProps')

        expect(consoleProps).to.be.ok
        expect(consoleProps).to.have.property('name', 'clear')
        expect(consoleProps).to.have.property('type', 'command')
        expect(consoleProps).to.have.property('props')
        expect(consoleProps.props).to.have.property('Applied To')
        expect(consoleProps.props).to.have.property('Elements', 1)
        expect(consoleProps.props).to.have.property('Coords')
        expect(consoleProps).to.have.property('table')
        expect(consoleProps.table[1]()).to.containSubset({
          'name': 'Mouse Events',
          'data': [
            { 'Event Type': 'pointerover' },
            { 'Event Type': 'mouseover' },
            { 'Event Type': 'pointermove' },
            { 'Event Type': 'pointerdown' },
            { 'Event Type': 'mousedown' },
            { 'Event Type': 'pointerover' },
            { 'Event Type': 'pointerup' },
            { 'Event Type': 'mouseup' },
            { 'Event Type': 'click' },
          ],
        })
      })
    })
  })
})
