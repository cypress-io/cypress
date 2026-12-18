import { assertLogLength, defineWindowStub, expectActedWhileAnimating } from '../../../support/utils'
import { byDriver } from '../../../support/driver'

const { _, $ } = Cypress

interface RecordArgs {
  eventName: string
  name: string
  once: boolean
}

// Runs in the AUT, so it can't close over anything in the spec
const listen = (subject: EventTarget | EventTarget[], args: RecordArgs) => {
  const targets = Array.isArray(subject) ? subject : [subject]

  targets.forEach((target) => {
    target.addEventListener(args.eventName, (e: any) => {
      const el = e.target
      const rect = el && typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null

      window[args.name]({
        type: e.type,
        bubbles: e.bubbles,
        cancelable: e.cancelable,
        clientX: e.clientX,
        clientY: e.clientY,
        pageX: e.pageX,
        pageY: e.pageY,
        detail: e.detail,
        foo: e.foo,
        isTarget: e.target === target,
        isView: e.view === window,
        isKeyboardEvent: e instanceof KeyboardEvent,
        isMouseEvent: e instanceof MouseEvent,
        targetTop: rect ? rect.top : null,
        targetCenter: rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null,
        animating: el && typeof el.getAnimations === 'function' ? el.getAnimations().some((animation) => animation.playState === 'running') : false,
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        time: performance.timeOrigin + performance.now(),
      })
    }, { once: args.once })
  })
}

// Reports each `eventName` event on the target (a selector, 'window' or 'document') to a stub
// aliased `alias`, which it returns, with what the page's own listener sees of it. The experimental driver
// dispatches the event from the agent's isolated world, so the page only sees the options the
// event's constructor takes, and a test that reads coordinates passes `eventConstructor: 'MouseEvent'`.
const recordEvents = (target: string, eventName: string, alias: string, { once = false } = {}) => {
  const args: RecordArgs = { eventName, name: `__recordEvents_${alias}`, once }

  const stub = defineWindowStub(args.name, alias)

  if (target === 'window') {
    cy.window({ log: false }).evaluate({ args, log: false }, listen)
  } else if (target === 'document') {
    cy.document({ log: false }).evaluate({ args, log: false }, listen)
  } else {
    cy.get(target, { log: false }).evaluate({ args, log: false }, listen)
  }

  return stub
}

const insertHtml = (selector: string, position: InsertPosition, html: string) => {
  cy.get(selector, { log: false }).evaluate({ args: { position, html }, log: false }, ([el]: HTMLElement[], args) => {
    el.insertAdjacentHTML(args.position, args.html)
  })
}

// the button and the span over it that the legacy tests build with jQuery
const coverButtonWithSpan = () => {
  cy.get('body').evaluate(([body]: HTMLBodyElement[]) => {
    const button = document.createElement('button')

    button.id = 'button-covered-in-span'
    button.textContent = 'button covered'
    body.prepend(button)

    const rect = button.getBoundingClientRect()

    body.insertAdjacentHTML('afterbegin', `<span id="span-covering-button" style="position: absolute; left: ${rect.left + window.scrollX}px; top: ${rect.top + window.scrollY}px; padding: 5px; display: inline-block; background-color: yellow;">span on button</span>`)
  })
}

// Moves the first button steadily right for a second, faster than the default distance threshold,
// so an event shows whether it fired while the button was still animating
const animateButton = (eventName = 'mouseover') => {
  recordEvents('button:first', eventName, eventName)
  cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
    button.animate([{ transform: 'translateX(0px)' }, { transform: 'translateX(800px)' }], { duration: 1000, easing: 'linear' })
  })
}

// what Cypress.dom.getElementCoordinatesByPosition($el).fromElWindow gives for the element's center
const centerFromWindow = (selector: string) => {
  return cy.get(selector, { log: false }).evaluate({ log: false }, ([el]: HTMLElement[]) => {
    const rect = el.getBoundingClientRect()
    const top = Math.ceil(rect.top + window.scrollY)
    const left = rect.left + window.scrollX

    return {
      top,
      left,
      topCenter: Math.ceil(Math.floor(rect.top + rect.height / 2) + window.scrollY),
      leftCenter: Math.floor(rect.left + rect.width / 2) + window.scrollX,
      x: Math.floor(left + rect.width / 2),
      y: Math.floor(top + rect.height / 2),
    }
  })
}

describe('src/cy/commands/actions/trigger', () => {
  beforeEach(function () {
    cy.visit('/fixtures/dom.html')
  })

  context('#trigger', () => {
    it('sends event', (done) => {
      byDriver({
        legacy: () => {
          const $btn = cy.$$('#button')

          $btn.on('mouseover', (e) => {
            const { fromElViewport } = Cypress.dom.getElementCoordinatesByPosition($btn)

            const obj = _.pick(e.originalEvent, 'bubbles', 'cancelable', 'target', 'type')

            expect(obj).to.deep.eq({
              bubbles: true,
              cancelable: true,
              target: $btn.get(0),
              type: 'mouseover',
            })

            expect(e.clientX).to.be.closeTo(fromElViewport.x, 1)
            expect(e.clientY).to.be.closeTo(fromElViewport.y, 1)

            done()
          })

          cy.get('#button').trigger('mouseover')
        },
        experimental: () => {
          recordEvents('#button', 'mouseover', 'mouseover')

          cy.get('#button').trigger('mouseover', { eventConstructor: 'MouseEvent' })

          cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').then((e) => {
            expect(_.pick(e, 'bubbles', 'cancelable', 'isTarget', 'type')).to.deep.eq({
              bubbles: true,
              cancelable: true,
              isTarget: true,
              type: 'mouseover',
            })

            expect(e.clientX).to.be.closeTo(e.targetCenter.x, 1)
            expect(e.clientY).to.be.closeTo(e.targetCenter.y, 1)

            done()
          })
        },
      })
    })

    it('bubbles up event by default', (done) => {
      byDriver({
        legacy: () => {
          cy
          .window()
          .then((win) => {
            $(win).one('mouseover', () => {
              done()
            })

            cy.get('#button').trigger('mouseover')
          })
        },
        experimental: () => {
          recordEvents('window', 'mouseover', 'win:mouseover', { once: true })

          cy.get('#button').trigger('mouseover')
          cy.get('@win:mouseover').should('be.called').then(() => done())
        },
      })
    })

    it('does not bubble up event if specified', (done) => {
      byDriver({
        legacy: () => {
          cy
          .window()
          .then((win) => {
            const $win = $(win)

            $win.on('keydown', (e) => {
              const evt = JSON.stringify(e.originalEvent, [
                'bubbles', 'cancelable', 'isTrusted', 'type', 'clientX', 'clientY',
              ])

              done(new Error(`event should not have bubbled up to window listener: ${evt}`))
            })

            cy
            .get('#button')
            .trigger('keydown', {
              bubbles: false,
            })
            .then(() => {
              $win.off('keydown')

              done()
            })
          })
        },
        experimental: () => {
          recordEvents('#button', 'keydown', 'button:keydown')
          recordEvents('window', 'keydown', 'win:keydown')

          cy
          .get('#button')
          .trigger('keydown', {
            bubbles: false,
          })

          cy.get('@button:keydown').should('be.calledOnce')
          cy.get('@win:keydown').should('not.be.called').then(() => done())
        },
      })
    })

    it('sends through event options, overriding defaults', (done) => {
      byDriver({
        legacy: () => {
          const options = {
            clientX: 42,
            clientY: 24,
            pageX: 420,
            pageY: 240,
            foo: 'foo',
          }

          cy.$$('button:first').on('mouseover', (e) => {
            const eventOptions = _.pick(e.originalEvent, 'clientX', 'clientY', 'pageX', 'pageY', 'foo')

            expect(eventOptions).to.eql(options)

            done()
          })

          cy.get('button:first').trigger('mouseover', options)
        },
        experimental: () => {
          const options = {
            clientX: 42,
            clientY: 24,
            pageX: 420,
            pageY: 240,
            foo: 'foo',
          }

          recordEvents('button:first', 'mouseover', 'mouseover')

          cy.get('button:first').trigger('mouseover', { ...options, eventConstructor: 'MouseEvent' })

          // the page only sees the options MouseEvent's constructor takes, so it computes pageX and pageY
          // itself and never sees `foo`
          cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').then((e) => {
            expect(_.pick(e, 'clientX', 'clientY', 'pageX', 'pageY', 'foo')).to.eql({
              clientX: options.clientX,
              clientY: options.clientY,
              pageX: options.clientX + e.scrollX,
              pageY: options.clientY + e.scrollY,
              foo: undefined,
            })

            done()
          })
        },
      })
    })

    it('records correct clientX when el scrolled', (done) => {
      byDriver({
        legacy: () => {
          const $btn = $('<button id=\'scrolledBtn\' style=\'position: absolute; top: 1600px; left: 1200px; width: 100px;\'>foo</button>').appendTo(cy.$$('body'))
          const win = cy.state('window')

          $btn.on('mouseover', (e) => {
            const { fromElViewport } = Cypress.dom.getElementCoordinatesByPosition($btn)

            expect(win.scrollX).to.be.gt(0)
            expect(e.clientX).to.be.closeTo(fromElViewport.x, 1)

            done()
          })

          cy.get('#scrolledBtn').trigger('mouseover')
        },
        experimental: () => {
          insertHtml('body', 'beforeend', '<button id=\'scrolledBtn\' style=\'position: absolute; top: 1600px; left: 1200px; width: 100px;\'>foo</button>')
          recordEvents('#scrolledBtn', 'mouseover', 'mouseover')

          cy.get('#scrolledBtn').trigger('mouseover', { eventConstructor: 'MouseEvent' })

          cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').then((e) => {
            expect(e.scrollX).to.be.gt(0)
            expect(e.clientX).to.be.closeTo(e.targetCenter.x, 1)

            done()
          })
        },
      })
    })

    it('records correct clientY when el scrolled', (done) => {
      byDriver({
        legacy: () => {
          const $btn = $('<button id=\'scrolledBtn\' style=\'position: absolute; top: 1600px; left: 1200px; width: 100px;\'>foo</button>').appendTo(cy.$$('body'))
          const win = cy.state('window')

          $btn.on('mouseover', (e) => {
            const { fromElViewport } = Cypress.dom.getElementCoordinatesByPosition($btn)

            expect(win.scrollX).to.be.gt(0)
            expect(e.clientY).to.be.closeTo(fromElViewport.y, 1)

            done()
          })

          cy.get('#scrolledBtn').trigger('mouseover')
        },
        experimental: () => {
          insertHtml('body', 'beforeend', '<button id=\'scrolledBtn\' style=\'position: absolute; top: 1600px; left: 1200px; width: 100px;\'>foo</button>')
          recordEvents('#scrolledBtn', 'mouseover', 'mouseover')

          cy.get('#scrolledBtn').trigger('mouseover', { eventConstructor: 'MouseEvent' })

          cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').then((e) => {
            expect(e.scrollX).to.be.gt(0)
            expect(e.clientY).to.be.closeTo(e.targetCenter.y, 1)

            done()
          })
        },
      })
    })

    // NOTE: flaky about 50% of the time in Firefox...
    // temporarily skipping for now, but this needs
    // to be reenabled after launch once we have time
    // to look at the underlying failure cause
    it.skip('records correct pageX and pageY el scrolled', (done) => {
      const $btn = $('<button id=\'scrolledBtn\' style=\'position: absolute; top: 1600px; left: 1200px; width: 100px;\'>foo</button>').appendTo(cy.$$('body'))

      const win = cy.state('window')

      $btn.on('mouseover', (e) => {
        expect(e.pageX).to.be.closeTo(win.scrollX + e.clientX, 1)
        expect(e.pageY).to.be.closeTo(win.scrollY + e.clientY, 1)

        done()
      })

      cy.get('#scrolledBtn').trigger('mouseover')
    })

    it('does not change the subject', () => {
      byDriver({
        legacy: () => {
          const $input = cy.$$('input:first')

          cy.get('input:first').trigger('keydown').then(($el) => {
            expect($el.get(0)).to.eq($input.get(0))
          })
        },
        experimental: () => {
          cy.get('input:first').trigger('keydown').should('have.id', 'input')
        },
      })
    })

    it('requeries the dom while waiting for actionability', () => {
      byDriver({
        legacy: () => {
          const $input = cy.$$('input:first').prop('disabled', true)

          cy.on('command:retry', () => {
            // Replace the input with a copy of itself, to ensure trigger is requerying the DOM
            $input.replaceWith($input[0].outerHTML)
            cy.$$('input:first').prop('disabled', false)
          })

          cy.get('input:first').trigger('keydown')
        },
        experimental: () => {
          // The agent retries .trigger() in the AUT, without the driver's command:retry events, so the
          // page replaces the input with an enabled copy once .trigger() has started waiting for it
          cy.get('input:first').evaluate(([input]: HTMLInputElement[]) => {
            input.disabled = true

            setTimeout(() => {
              const replacement = document.createElement('input')

              replacement.id = input.id
              input.replaceWith(replacement)
            }, 500)
          })

          cy.get('input:first').trigger('keydown')
        },
      })
    })

    it('can trigger events on the window', () => {
      byDriver({
        legacy: () => {
          let expected = false

          const win = cy.state('window')

          $(win).on('scroll', (e) => {
            expected = true
          })

          cy
          .window().trigger('scroll')
          .then(() => {
            expect(expected).to.be.true
          })
        },
        experimental: () => {
          recordEvents('window', 'scroll', 'win:scroll')

          cy.window().trigger('scroll')
          cy.get('@win:scroll').should('be.called')
        },
      })
    })

    it('can trigger custom events on the window', () => {
      byDriver({
        legacy: () => {
          let expected = false

          const win = cy.state('window')

          $(win).on('foo', (e) => {
            expect(e.detail).to.deep.eq({ foo: 'bar' })
            expected = true
          })

          cy
          .window().trigger('foo', {
            detail: { foo: 'bar' },
          })
          .then(() => {
            expect(expected).to.be.true
          })
        },
        experimental: () => {
          recordEvents('window', 'foo', 'win:foo')

          // the page only sees `detail` when CustomEvent's constructor is given it
          cy.window().trigger('foo', {
            eventConstructor: 'CustomEvent',
            detail: { foo: 'bar' },
          })

          cy.get('@win:foo').should('be.calledOnce').its('firstCall.args.0.detail').should('deep.eq', { foo: 'bar' })
        },
      })
    })

    it('can trigger events on the document', () => {
      byDriver({
        legacy: () => {
          let expected = false

          const doc = cy.state('document')

          $(doc).on('dragover', () => {
            expected = true
          })

          cy.document().trigger('dragover').then(() => {
            expect(expected).to.be.true
          })
        },
        experimental: () => {
          recordEvents('document', 'dragover', 'doc:dragover')

          cy.document().trigger('dragover')
          cy.get('@doc:dragover').should('be.called')
        },
      })
    })

    it('can handle window w/length > 1 as a subject', () => {
      byDriver({
        legacy: () => {
          cy.window().should('have.length.gt', 1).trigger('click')
        },
        experimental: () => {
          cy.evaluate(() => window.length).should('be.gt', 1)
          cy.window().trigger('click')
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/3686
    it('view should be AUT window', (done) => {
      byDriver({
        legacy: () => {
          cy.window().then((win) => {
            cy.get('input:first').then((jQueryElement) => {
              const elem = jQueryElement.get(0)

              elem.addEventListener('mousedown', (event) => {
                expect(event.view).to.eql(win)
                done()
              })
            })
          })

          cy.get('input:first').trigger('mousedown', {
            eventConstructor: 'MouseEvent',
            button: 0,
            shiftKey: false,
            ctrlKey: false,
          })
        },
        experimental: () => {
          recordEvents('input:first', 'mousedown', 'mousedown')

          cy.get('input:first').trigger('mousedown', {
            eventConstructor: 'MouseEvent',
            button: 0,
            shiftKey: false,
            ctrlKey: false,
          })

          cy.get('@mousedown').should('be.calledOnce').its('firstCall.args.0.isView').should('be.true').then(() => done())
        },
      })
    })

    describe('actionability', () => {
      let retries = 0

      beforeEach(() => {
        retries = 0
        cy.on('command:retry', () => {
          retries += 1
        })
      })

      it('can trigger on elements which are hidden until scrolled within parent container', () => {
        cy.get('#overflow-auto-container').contains('quux').trigger('mousedown')
      })

      it('can trigger on elements with `opacity: 0`', () => {
        cy.get('#opacity-0').trigger('mousedown')
      })

      it('can trigger on elements with parents that have `opacity: 0`', () => {
        cy.get('#opacity-0-parent').trigger('mousedown')
      })

      it('can trigger on readonly inputs', () => {
        cy.get('#readonly-attr').trigger('mousedown')
      })

      it('does not scroll when being forced', () => {
        byDriver({
          legacy: () => {
            const scrolled: any[] = []

            cy.on('scrolled', ($el, type) => {
              scrolled.push(type)
            })

            cy
            .get('button:last').trigger('mouseover', { force: true })
            .then(() => {
              expect(scrolled).to.be.empty
            })
          },
          experimental: () => {
            recordEvents('window', 'scroll', 'win:scroll')

            cy.get('button:last').trigger('mouseover', { force: true })

            // the scroll steps are driver events the agent doesn't emit, so the window's scroll events show it didn't scroll
            cy.get('button:last').should('exist')
            cy.get('@win:scroll').should('not.be.called')
          },
        })
      })

      it('can force trigger on hidden elements', () => {
        byDriver({
          legacy: () => {
            cy.get('button:first').invoke('hide').trigger('tap', { force: true })
          },
          experimental: () => {
            cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
              button.style.display = 'none'
            })

            cy.get('button:first').trigger('tap', { force: true })
          },
        })
      })

      it('can force trigger on disabled elements', () => {
        byDriver({
          legacy: () => {
            cy.get('input:first').invoke('prop', 'disabled', true).trigger('tap', { force: true })
          },
          experimental: () => {
            cy.get('input:first').evaluate(([input]: HTMLInputElement[]) => {
              input.disabled = true
            })

            cy.get('input:first').trigger('tap', { force: true })
          },
        })
      })

      it('can forcibly trigger even when being covered by another element', () => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').prependTo(cy.$$('body'))

            $('<span>span on button</span>')
            .css('position', 'absolute')
            .css('left', `${$btn.offset()?.left}`)
            .css('top', `${$btn.offset()?.top}`)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .prependTo(cy.$$('body'))

            const scrolled: any[] = []
            let tapped = false

            cy.on('scrolled', ($el, type) => {
              scrolled.push(type)
            })

            $btn.on('tap', () => {
              tapped = true
            })

            cy.get('#button-covered-in-span').trigger('tap', { force: true }).then(() => {
              expect(scrolled).to.be.empty
              expect(retries).to.eq(0)
              expect(tapped).to.be.true
            })
          },
          experimental: () => {
            coverButtonWithSpan()
            recordEvents('window', 'scroll', 'win:scroll')
            recordEvents('#button-covered-in-span', 'tap', 'tap')

            // the agent waits in the AUT without the driver's command:retry or scroll events, so the
            // window's scroll events stand in for both
            cy.get('#button-covered-in-span').trigger('tap', { force: true })

            cy.get('@tap').should('be.calledOnce')
            cy.get('@win:scroll').should('not.be.called')
          },
        })
      })

      it('eventually triggers when covered up', () => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>')
            .attr('id', 'button-covered-in-span')
            .prependTo(cy.$$('body'))

            const $span = $('<span>span on button</span>')
            .css('position', 'absolute')
            .css('left', `${$btn.offset()?.left}`)
            .css('top', `${$btn.offset()?.top}`)
            .css('padding', 5)
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .prependTo(cy.$$('body'))

            const scrolled: any[] = []

            cy.on('scrolled', ($el, type) => {
              return scrolled.push(type)
            })

            cy.on('command:retry', _.after(3, () => {
              $span.hide()
            }))

            cy.get('#button-covered-in-span').trigger('mousedown').then(() => {
              expect(retries).to.be.gt(1)

              // - element scrollIntoView
              // - element scrollIntoView (retry animation coords)
              // - element scrollIntoView (retry covered)
              // - element scrollIntoView (retry covered)
              // - window
              expect(scrolled).to.deep.eq(['element', 'element', 'element', 'element'])
            })
          },
          experimental: () => {
            coverButtonWithSpan()
            recordEvents('#button-covered-in-span', 'mousedown', 'mousedown')

            // The agent retries .trigger() in the AUT, without the driver's command:retry or scroll events,
            // so the page uncovers the button once .trigger() has started waiting for it
            cy.get('#span-covering-button').evaluate(([span]: HTMLSpanElement[]) => {
              setTimeout(() => {
                span.style.display = 'none'
              }, 500)
            })

            cy.get('#button-covered-in-span').trigger('mousedown')
            cy.get('@mousedown').should('be.calledOnce').its('firstCall.args.0.isTarget').should('be.true')
          },
        })
      })

      it('issues event to descendent', () => {
        byDriver({
          legacy: () => {
            let mouseovers = 0

            const $btn = $('<div>', {
              id: 'div-covered-in-span',
            })
            .css({ padding: 10, margin: 0, border: 'solid 1px #000' })
            .prependTo(cy.$$('body'))

            const $span = $('<span>span covering div</span>')
            .css({ padding: 5, display: 'block', backgroundColor: 'yellow' })
            .appendTo($btn)

            $btn.on('mouseover', () => {
              mouseovers += 1
            })

            $span.on('mouseover', () => {
              mouseovers += 1
            })

            cy
            .get('#div-covered-in-span').trigger('mouseover')
            .should(() => {
              expect(mouseovers).to.eq(2)
            })
          },
          experimental: () => {
            insertHtml('body', 'afterbegin', '<div id="div-covered-in-span" style="padding: 10px; margin: 0px; border: 1px solid #000;"><span style="padding: 5px; display: block; background-color: yellow;">span covering div</span></div>')
            recordEvents('#div-covered-in-span', 'mouseover', 'div:mouseover')
            recordEvents('#div-covered-in-span span', 'mouseover', 'span:mouseover')

            cy.get('#div-covered-in-span').trigger('mouseover')

            cy.get('@div:mouseover').should('be.calledOnce')
            cy.get('@span:mouseover').should('be.calledOnce')
          },
        })
      })

      it('issues event to descendent when waitForAnimations is false', { waitForAnimations: false }, () => {
        byDriver({
          legacy: () => {
            let mouseovers = 0

            const $btn = $('<div>', {
              id: 'div-covered-in-span',
            })
            .css({ padding: 10, margin: 0, border: 'solid 1px #000' })
            .prependTo(cy.$$('body'))

            const $span = $('<span>span covering div</span>')
            .css({ padding: 5, display: 'block', backgroundColor: 'yellow' })
            .appendTo($btn)

            $btn.on('mouseover', () => {
              mouseovers += 1
            })

            $span.on('mouseover', () => {
              mouseovers += 1
            })

            cy
            .get('#div-covered-in-span').trigger('mouseover')
            .should(() => {
              expect(mouseovers).to.eq(2)
            })
          },
          experimental: () => {
            insertHtml('body', 'afterbegin', '<div id="div-covered-in-span" style="padding: 10px; margin: 0px; border: 1px solid #000;"><span style="padding: 5px; display: block; background-color: yellow;">span covering div</span></div>')
            recordEvents('#div-covered-in-span', 'mouseover', 'div:mouseover')
            recordEvents('#div-covered-in-span span', 'mouseover', 'span:mouseover')

            cy.get('#div-covered-in-span').trigger('mouseover')

            cy.get('@div:mouseover').should('be.calledOnce')
            cy.get('@span:mouseover').should('be.calledOnce')
          },
        })
      })

      it('scrolls the window past a fixed position element when being covered', () => {
        byDriver({
          legacy: () => {
            $('<button>button covered</button>')
            .attr('id', 'button-covered-in-nav')
            .appendTo(cy.$$('#fixed-nav-test'))

            $('<nav>nav on button</nav>')
            .css('position', 'fixed')
            .css('left', 0)
            .css('top', 0)
            .css('padding', 20)
            .css('backgroundColor', 'yellow')
            .css('zIndex', 1)
            .prependTo(cy.$$('body'))

            const scrolled: any[] = []

            cy.on('scrolled', ($el, type) => {
              return scrolled.push(type)
            })

            cy.get('#button-covered-in-nav').trigger('mouseover').then(() => {
              // - element scrollIntoView
              // - element scrollIntoView (retry animation coords)
              // - window
              expect(scrolled).to.deep.eq(['element', 'element', 'window'])
            })
          },
          experimental: () => {
            insertHtml('#fixed-nav-test', 'beforeend', '<button id="button-covered-in-nav">button covered</button>')
            insertHtml('body', 'afterbegin', '<nav style="position: fixed; left: 0px; top: 0px; padding: 20px; background-color: yellow; z-index: 1;">nav on button</nav>')
            recordEvents('#button-covered-in-nav', 'mouseover', 'mouseover')

            // the scroll steps are driver events the agent doesn't emit; the button getting the event,
            // rather than the nav covering it, shows the window scrolled past the nav
            cy.get('#button-covered-in-nav').trigger('mouseover')
            cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').should('include', { isTarget: true })
            cy.evaluate(() => window.scrollY).should('be.gt', 0)
          },
        })
      })

      it('scrolls the window past two fixed positioned elements when being covered', () => {
        byDriver({
          legacy: () => {
            $('<button>button covered</button>')
            .attr('id', 'button-covered-in-nav')
            .appendTo(cy.$$('#fixed-nav-test'))

            $('<nav>nav on button</nav>')
            .css('position', 'fixed')
            .css('left', 0)
            .css('top', 0)
            .css('padding', 20)
            .css('backgroundColor', 'yellow')
            .css('zIndex', 1)
            .prependTo(cy.$$('body'))

            $('<nav>nav2 on button</nav>')
            .css('position', 'fixed')
            .css('left', 0)
            .css('top', 40)
            .css('padding', 20)
            .css('backgroundColor', 'red')
            .css('zIndex', 1)
            .prependTo(cy.$$('body'))

            const scrolled: any[] = []

            cy.on('scrolled', ($el, type) => {
              return scrolled.push(type)
            })

            cy.get('#button-covered-in-nav').trigger('mouseover').then(() => {
              // - element scrollIntoView
              // - element scrollIntoView (retry animation coords)
              // - window (nav1)
              // - window (nav2)
              expect(scrolled).to.deep.eq(['element', 'element', 'window', 'window'])
            })
          },
          experimental: () => {
            insertHtml('#fixed-nav-test', 'beforeend', '<button id="button-covered-in-nav">button covered</button>')
            insertHtml('body', 'afterbegin', '<nav style="position: fixed; left: 0px; top: 0px; padding: 20px; background-color: yellow; z-index: 1;">nav on button</nav>')
            insertHtml('body', 'afterbegin', '<nav style="position: fixed; left: 0px; top: 40px; padding: 20px; background-color: red; z-index: 1;">nav2 on button</nav>')
            recordEvents('#button-covered-in-nav', 'mouseover', 'mouseover')

            // the scroll steps are driver events the agent doesn't emit; the button getting the event,
            // rather than a nav covering it, shows the window scrolled past both navs
            cy.get('#button-covered-in-nav').trigger('mouseover')
            cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').should('include', { isTarget: true })
            cy.evaluate(() => window.scrollY).should('be.gt', 0)
          },
        })
      })

      it('scrolls a container past a fixed position element when being covered', () => {
        byDriver({
          legacy: () => {
            cy.viewport(600, 450)

            const $body = cy.$$('body')

            // we must remove all of our children to
            // prevent the window from scrolling
            $body.children().remove()

            // this tests that our container properly scrolls!
            const $container = $('<div></div>')
            .attr('id', 'scrollable-container')
            .css('position', 'relative')
            .css('width', 300)
            .css('height', 200)
            .css('marginBottom', 100)
            .css('backgroundColor', 'green')
            .css('overflow', 'auto')
            .prependTo($body)

            $('<button>button covered</button>')
            .attr('id', 'button-covered-in-nav')
            .css({
              marginTop: 500,
              // marginLeft: 500
              marginBottom: 500,
            })
            .appendTo($container)

            $('<nav>nav on button</nav>')
            .css('position', 'fixed')
            .css('left', 0)
            .css('top', 0)
            .css('padding', 20)
            .css('backgroundColor', 'yellow')
            .css('zIndex', 1)
            .prependTo($container)

            const scrolled: any[] = []

            cy.on('scrolled', ($el, type) => {
              scrolled.push(type)
            })

            cy.get('#button-covered-in-nav').trigger('mouseover').then(() => {
              // - element scrollIntoView
              // - element scrollIntoView (retry animation coords)
              // - window
              // - container
              expect(scrolled).to.deep.eq(['element', 'element', 'window', 'container'])
            })
          },
          experimental: () => {
            cy.viewport(600, 450)

            // we must remove all of our children to
            // prevent the window from scrolling
            cy.get('body').evaluate(([body]: HTMLBodyElement[]) => {
              body.replaceChildren()
              body.insertAdjacentHTML('afterbegin', `
                <div id="scrollable-container" style="position: relative; width: 300px; height: 200px; margin-bottom: 100px; background-color: green; overflow: auto;">
                  <nav style="position: fixed; left: 0px; top: 0px; padding: 20px; background-color: yellow; z-index: 1;">nav on button</nav>
                  <button id="button-covered-in-nav" style="margin-top: 500px; margin-bottom: 500px;">button covered</button>
                </div>
              `)
            })

            recordEvents('#button-covered-in-nav', 'mouseover', 'mouseover')

            // the scroll steps are driver events the agent doesn't emit; the button getting the event
            // shows the container scrolled past the nav
            cy.get('#button-covered-in-nav').trigger('mouseover')
            cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').should('include', { isTarget: true })
            cy.get('#scrollable-container').its('scrollTop').should('be.gt', 0)
          },
        })
      })

      it('waits until element becomes visible', () => {
        byDriver({
          legacy: () => {
            const $btn = cy.$$('#button').hide()

            cy.on('command:retry', _.after(3, () => {
              $btn.show()
            }))

            cy.get('#button').trigger('mouseover').then(() => {
              expect(retries).to.be.gt(1)
            })
          },
          experimental: () => {
            // The agent retries .trigger() in the AUT, without the driver's command:retry events, so the
            // page shows the button once .trigger() has started waiting for it
            cy.get('#button').evaluate(([button]: HTMLButtonElement[]) => {
              button.style.display = 'none'

              setTimeout(() => {
                button.style.display = ''
              }, 500)
            })

            recordEvents('#button', 'mouseover', 'mouseover')

            cy.get('#button').trigger('mouseover')
            cy.get('@mouseover').should('be.calledOnce')
          },
        })
      })

      it('waits until element is no longer disabled', () => {
        byDriver({
          legacy: () => {
            const $btn = cy.$$('#button').prop('disabled', true)

            let retried = false
            let mouseovers = 0

            $btn.on('mouseover', () => {
              mouseovers += 1
            })

            cy.on('command:retry', _.after(3, () => {
              $btn.prop('disabled', false)
              retried = true
            }))

            cy.get('#button').trigger('mouseover').then(() => {
              expect(mouseovers).to.eq(1)
              expect(retried).to.be.true
            })
          },
          experimental: () => {
            // The agent retries .trigger() in the AUT, without the driver's command:retry events, so the
            // page enables the button once .trigger() has started waiting for it
            cy.get('#button').evaluate(([button]: HTMLButtonElement[]) => {
              button.disabled = true

              setTimeout(() => {
                button.disabled = false
              }, 500)
            })

            recordEvents('#button', 'mouseover', 'mouseover')

            cy.get('#button').trigger('mouseover')
            cy.get('@mouseover').should('be.calledOnce')
          },
        })
      })

      it('waits until element stops animating', () => {
        byDriver({
          legacy: () => {
            cy.get('button:first').then(($btn) => $btn.animate({ width: '30em' }, 100)).trigger('mouseover').then(() => {
              expect(retries).to.be.gte(1)
            })
          },
          experimental: () => {
            animateButton()
            cy.get('button:first').trigger('mouseover')
            cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0.animating').should('be.false')
          },
        })
      })

      it('does not wait when waiting for animations is disabled', {
        waitForAnimations: false,
      }, () => {
        byDriver({
          legacy: () => {
            cy.get('button:first').then(($btn) => $btn.animate({ width: '30em' }, 100)).trigger('mouseover').then(() => {
              expect(retries).to.eq(0)
            })
          },
          experimental: () => {
            expectActedWhileAnimating('button:first', 'mouseover', () => cy.get('button:first').trigger('mouseover'))
          },
        })
      })

      it('does not wait when turning off waitForAnimations in options', () => {
        byDriver({
          legacy: () => {
            cy.get('button:first').then(($btn) => $btn.animate({ width: '30em' }, 100)).trigger('tap', { waitForAnimations: false }).then(() => {
              expect(retries).to.eq(0)
            })
          },
          experimental: () => {
            expectActedWhileAnimating('button:first', 'tap', () => cy.get('button:first').trigger('tap', { waitForAnimations: false }))
          },
        })
      })

      it('passes options.animationDistanceThreshold to ensureElementIsNotAnimating', () => {
        byDriver({
          legacy: () => {
            cy.get('button:first').then(($btn) => $btn.animate({ width: '30em' }, 100)).trigger('tap', { animationDistanceThreshold: 1000 }).then(($btn) => {
              // One retry, because $actionability always waits for two sets of points to determine if an element is animating.
              expect(retries).to.eq(1)
            })
          },
          experimental: () => {
            expectActedWhileAnimating('button:first', 'tap', () => cy.get('button:first').trigger('tap', { animationDistanceThreshold: 1000 }))
          },
        })
      })

      it('passes config.animationDistanceThreshold to ensureElementIsNotAnimating', () => {
        byDriver({
          legacy: () => {
            const old = Cypress.config('animationDistanceThreshold')

            Cypress.config('animationDistanceThreshold', 1000)

            cy.get('button:first').then(($btn) => $btn.animate({ width: '30em' }, 100)).trigger('mouseover').then(($btn) => {
              // One retry, because $actionability always waits for two sets of points to determine if an element is animating.
              try {
                expect(retries).to.eq(1)
              } finally {
                Cypress.config('animationDistanceThreshold', old)
              }
            })
          },
          experimental: () => {
            const old = Cypress.config('animationDistanceThreshold')

            Cypress.config('animationDistanceThreshold', 1000)

            expectActedWhileAnimating('button:first', 'mouseover', () => {
              cy.get('button:first').trigger('mouseover').then(() => {
                Cypress.config('animationDistanceThreshold', old)
              })
            })
          },
        })
      })

      it('can specify scrollBehavior in options', () => {
        byDriver({
          legacy: () => {
            cy.get('button:first').then((el) => {
              cy.spy(el[0], 'scrollIntoView')
            })

            cy.get('button:first').trigger('mouseover', { scrollBehavior: 'bottom' })

            cy.get('button:first').then((el) => {
              expect(el[0].scrollIntoView).to.be.calledWith({ block: 'end' })
            })
          },
          experimental: () => {
            // the agent scrolls with its own world's scrollIntoView, which a spy in the page doesn't see, so
            // the button's position shows how it scrolled: a spacer above it gives the window room to put
            // its bottom at the viewport's bottom
            insertHtml('body', 'afterbegin', '<div style="height: 3000px;"></div>')

            cy.get('button:first').trigger('mouseover', { scrollBehavior: 'bottom' })

            cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => window.innerHeight - button.getBoundingClientRect().bottom).should('be.closeTo', 0, 1)
          },
        })
      })

      it('does not scroll when scrollBehavior is false in options', () => {
        byDriver({
          legacy: () => {
            cy.scrollTo('top')
            cy.get('button:first').then((el) => {
              cy.spy(el[0], 'scrollIntoView')
            })

            cy.get('button:first').trigger('mouseover', { scrollBehavior: false })

            cy.get('button:first').then((el) => {
              expect(el[0].scrollIntoView).not.to.be.called
            })
          },
          experimental: () => {
            cy.scrollTo('top')
            recordEvents('window', 'scroll', 'win:scroll')

            cy.get('button:first').trigger('mouseover', { scrollBehavior: false })

            cy.evaluate(() => [window.scrollX, window.scrollY]).should('deep.eq', [0, 0])
            cy.get('@win:scroll').should('not.be.called')
          },
        })
      })

      // https://github.com/cypress-io/cypress/issues/4233
      it('can check an element behind a sticky header', () => {
        cy.viewport(400, 400)
        cy.visit('./fixtures/sticky-header.html')
        cy.get('p').trigger('mouseover')
      })

      it('errors when scrollBehavior is false and element is out of view and is clicked', (done) => {
        byDriver({
          legacy: () => {
            cy.scrollTo('top')

            cy.on('fail', (err) => {
              expect(err.message).to.include('`cy.trigger()` failed because the center of this element is hidden from view')
              expect(cy.state('window').scrollY).to.equal(0)
              expect(cy.state('window').scrollX).to.equal(0)

              done()
            })

            // make sure the input is out of view
            const $body = cy.$$('body')

            $('<div>Long block 5</div>')
            .css({
              height: '500px',
              border: '1px solid red',
              marginTop: '10px',
              width: '100%',
            }).prependTo($body)

            cy.get('button:first').trigger('mouseover', { scrollBehavior: false, timeout: 200 })
          },
          experimental: () => {
            cy.scrollTo('top')

            // make sure the input is out of view
            insertHtml('body', 'afterbegin', '<div style="height: 500px; border: 1px solid red; margin-top: 10px; width: 100%;">Long block 5</div>')

            const onScroll = defineWindowStub('onWindowScroll', 'win:scroll')

            cy.window().evaluate((win: Window) => {
              win.addEventListener('scroll', () => win['onWindowScroll']())
            })

            cy.on('fail', (err) => {
              expect(err.message).to.include('`cy.trigger()` failed because the center of this element is hidden from view')
              expect(onScroll).not.to.be.called

              done()
            })

            cy.get('button:first').trigger('mouseover', { scrollBehavior: false, timeout: 200 })
          },
        })
      })
    })

    describe('assertion verification', {
      defaultCommandTimeout: 100,
    }, () => {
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
            const $btn = cy.$$('button:first')

            cy.on('command:retry', _.once(() => {
              $btn.addClass('moused-over')
            }))

            cy.get('button:first').trigger('mouseover').should('have.class', 'moused-over').then(function () {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('passed')
              expect(lastLog.get('ended')).to.be.true
            })
          },
          experimental: () => {
            cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
              button.addEventListener('mouseover', () => {
                setTimeout(() => {
                  button.classList.add('moused-over')
                }, 50)
              })
            })

            cy.get('button:first').trigger('mouseover').should('have.class', 'moused-over').then(function () {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('passed')
              expect(lastLog.get('ended')).to.be.true
            })
          },
        })
      })
    })

    describe('position argument', () => {
      it('can trigger event on center by default', (done) => {
        byDriver({
          legacy: () => {
            const height = 100
            const $button = cy.$$('<button />').css({ width: 200, height }).prependTo(cy.$$('body'))

            $button.one('mouseover', function (e) {
              expect(e.clientX).to.equal(108)

              // NOTE: in firefox, the element's top value can vary depending on how the AUT is scaled.
              // So we factor the top value into our assertion in a manner similar to the coordinate calculations.
              expect(e.clientY).to.equal((height / 2) + Math.floor(e.target.getBoundingClientRect().top))

              done()
            })

            cy.get('button:first').trigger('mouseover')
          },
          experimental: () => {
            const height = 100

            insertHtml('body', 'afterbegin', `<button style="width: 200px; height: ${height}px;"></button>`)
            recordEvents('button:first', 'mouseover', 'mouseover', { once: true })

            cy.get('button:first').trigger('mouseover', { eventConstructor: 'MouseEvent' })

            cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').then((e) => {
              expect(e.clientX).to.equal(108)

              // NOTE: in firefox, the element's top value can vary depending on how the AUT is scaled.
              // So we factor the top value into our assertion in a manner similar to the coordinate calculations.
              expect(e.clientY).to.equal((height / 2) + Math.floor(e.targetTop))

              done()
            })
          },
        })
      })

      it('can trigger event on center', (done) => {
        byDriver({
          legacy: () => {
            const height = 100
            const $button = cy.$$('<button />').css({ width: 200, height }).prependTo(cy.$$('body'))

            $button.on('mouseover', function (e) {
              expect(e.clientX).to.equal(108)

              // NOTE: in firefox, the element's top value varies depending on how the AUT is scaled. So we factor
              // the top value into our assertion in a manner similar to the coordinate calculations.
              expect(e.clientY).to.equal((height / 2) + Math.floor(e.target.getBoundingClientRect().top))

              done()
            })

            cy.get('button:first').trigger('mouseover', 'center')
          },
          experimental: () => {
            const height = 100

            insertHtml('body', 'afterbegin', `<button style="width: 200px; height: ${height}px;"></button>`)
            recordEvents('button:first', 'mouseover', 'mouseover')

            cy.get('button:first').trigger('mouseover', 'center', { eventConstructor: 'MouseEvent' })

            cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').then((e) => {
              expect(e.clientX).to.equal(108)

              // NOTE: in firefox, the element's top value varies depending on how the AUT is scaled. So we factor
              // the top value into our assertion in a manner similar to the coordinate calculations.
              expect(e.clientY).to.equal((height / 2) + Math.floor(e.targetTop))

              done()
            })
          },
        })
      })

      it('can trigger event on topLeft', (done) => {
        byDriver({
          legacy: () => {
            const $button = cy.$$('<button />').css({ width: 200, height: 100 }).prependTo(cy.$$('body'))

            $button.on('mouseover', function (e) {
              expect(e.clientX).to.equal(8)

              // NOTE: in firefox, the element's top value varies depending on how the AUT is scaled. So we factor
              // the top value into our assertion in a manner similar to the coordinate calculations.
              expect(e.clientY).to.equal(0 + Math.ceil(e.target.getBoundingClientRect().top))

              done()
            })

            cy.get('button:first').trigger('mouseover', 'topLeft')
          },
          experimental: () => {
            insertHtml('body', 'afterbegin', '<button style="width: 200px; height: 100px;"></button>')
            recordEvents('button:first', 'mouseover', 'mouseover')

            cy.get('button:first').trigger('mouseover', 'topLeft', { eventConstructor: 'MouseEvent' })

            cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').then((e) => {
              expect(e.clientX).to.equal(8)

              // NOTE: in firefox, the element's top value varies depending on how the AUT is scaled. So we factor
              // the top value into our assertion in a manner similar to the coordinate calculations.
              expect(e.clientY).to.equal(0 + Math.ceil(e.targetTop))

              done()
            })
          },
        })
      })

      it('can trigger event on topRight', (done) => {
        byDriver({
          legacy: () => {
            const $button = cy.$$('<button />').css({ width: 200, height: 100 }).prependTo(cy.$$('body'))

            $button.on('mouseover', function (e) {
              expect(e.clientX).to.equal(207)

              // NOTE: in firefox, the element's top value varies depending on how the AUT is scaled. So we factor
              // the top value into our assertion in a manner similar to the coordinate calculations.
              expect(e.clientY).to.equal(0 + Math.ceil(e.target.getBoundingClientRect().top))

              done()
            })

            cy.get('button:first').trigger('mouseover', 'topRight')
          },
          experimental: () => {
            insertHtml('body', 'afterbegin', '<button style="width: 200px; height: 100px;"></button>')
            recordEvents('button:first', 'mouseover', 'mouseover')

            cy.get('button:first').trigger('mouseover', 'topRight', { eventConstructor: 'MouseEvent' })

            cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').then((e) => {
              expect(e.clientX).to.equal(207)

              // NOTE: in firefox, the element's top value varies depending on how the AUT is scaled. So we factor
              // the top value into our assertion in a manner similar to the coordinate calculations.
              expect(e.clientY).to.equal(0 + Math.ceil(e.targetTop))

              done()
            })
          },
        })
      })

      it('can trigger event on bottomLeft', (done) => {
        byDriver({
          legacy: () => {
            const height = 100
            const $button = cy.$$('<button />').css({ width: 200, height }).prependTo(cy.$$('body'))

            $button.on('mouseover', function (e) {
              expect(e.clientX).to.equal(8)

              // NOTE: in firefox, the element's top value varies depending on how the AUT is scaled. So we factor
              // the top value into our assertion in a manner similar to the coordinate calculations.
              expect(e.clientY).to.equal(height + (Math.floor(e.target.getBoundingClientRect().top) - 1))

              done()
            })

            cy.get('button:first').trigger('mouseover', 'bottomLeft')
          },
          experimental: () => {
            const height = 100

            insertHtml('body', 'afterbegin', `<button style="width: 200px; height: ${height}px;"></button>`)
            recordEvents('button:first', 'mouseover', 'mouseover')

            cy.get('button:first').trigger('mouseover', 'bottomLeft', { eventConstructor: 'MouseEvent' })

            cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').then((e) => {
              expect(e.clientX).to.equal(8)

              // NOTE: in firefox, the element's top value varies depending on how the AUT is scaled. So we factor
              // the top value into our assertion in a manner similar to the coordinate calculations.
              expect(e.clientY).to.equal(height + (Math.floor(e.targetTop) - 1))

              done()
            })
          },
        })
      })

      it('can trigger event on bottomRight', (done) => {
        byDriver({
          legacy: () => {
            const height = 100
            const $button = cy.$$('<button />').css({ width: 200, height }).prependTo(cy.$$('body'))

            $button.on('mouseover', function (e) {
              expect(e.clientX).to.equal(207)

              // NOTE: in firefox, the element's top value varies depending on how the AUT is scaled. So we factor
              // the top value into our assertion in a manner similar to the coordinate calculations.
              expect(e.clientY).to.equal(height + (Math.floor(e.target.getBoundingClientRect().top) - 1))

              done()
            })

            cy.get('button:first').trigger('mouseover', 'bottomRight')
          },
          experimental: () => {
            const height = 100

            insertHtml('body', 'afterbegin', `<button style="width: 200px; height: ${height}px;"></button>`)
            recordEvents('button:first', 'mouseover', 'mouseover')

            cy.get('button:first').trigger('mouseover', 'bottomRight', { eventConstructor: 'MouseEvent' })

            cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').then((e) => {
              expect(e.clientX).to.equal(207)

              // NOTE: in firefox, the element's top value varies depending on how the AUT is scaled. So we factor
              // the top value into our assertion in a manner similar to the coordinate calculations.
              expect(e.clientY).to.equal(height + (Math.floor(e.targetTop) - 1))

              done()
            })
          },
        })
      })

      it('can pass options along with position', (done) => {
        byDriver({
          legacy: () => {
            const height = 100
            const $button = cy.$$('<button />').css({ width: 200, height }).prependTo(cy.$$('body'))

            $button.on('mouseover', function (e) {
              expect(e.clientX).to.equal(207)

              // NOTE: in firefox, the element's top value varies depending on how the AUT is scaled. So we factor
              // the top value into our assertion in a manner similar to the coordinate calculations.
              expect(e.clientY).to.equal(height + (Math.floor(e.target.getBoundingClientRect().top) - 1))

              done()
            })

            cy.get('button:first').trigger('mouseover', 'bottomRight', { bubbles: false })
          },
          experimental: () => {
            const height = 100

            insertHtml('body', 'afterbegin', `<button style="width: 200px; height: ${height}px;"></button>`)
            recordEvents('button:first', 'mouseover', 'mouseover')

            cy.get('button:first').trigger('mouseover', 'bottomRight', { bubbles: false, eventConstructor: 'MouseEvent' })

            cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').then((e) => {
              expect(e.clientX).to.equal(207)

              // NOTE: in firefox, the element's top value varies depending on how the AUT is scaled. So we factor
              // the top value into our assertion in a manner similar to the coordinate calculations.
              expect(e.clientY).to.equal(height + (Math.floor(e.targetTop) - 1))

              done()
            })
          },
        })
      })
    })

    describe('relative coordinate arguments', () => {
      it('can specify x and y', (done) => {
        byDriver({
          legacy: () => {
            const $button = cy.$$('<button />').css({ width: 200, height: 100 }).prependTo(cy.$$('body'))

            $button.on('mouseover', function (e) {
              expect(e.clientX).to.equal(83)
              expect(e.clientY).to.equal(78 + Math.ceil(e.target.getBoundingClientRect().top))

              done()
            })

            cy.get('button:first').trigger('mouseover', 75, 78)
          },
          experimental: () => {
            insertHtml('body', 'afterbegin', '<button style="width: 200px; height: 100px;"></button>')
            recordEvents('button:first', 'mouseover', 'mouseover')

            cy.get('button:first').trigger('mouseover', 75, 78, { eventConstructor: 'MouseEvent' })

            cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').then((e) => {
              expect(e.clientX).to.equal(83)
              expect(e.clientY).to.equal(78 + Math.ceil(e.targetTop))

              done()
            })
          },
        })
      })

      it('can pass options along with x, y', (done) => {
        byDriver({
          legacy: () => {
            const $button = cy.$$('<button />').css({ width: 200, height: 100 }).prependTo(cy.$$('body'))

            $button.on('mouseover', function (e) {
              expect(e.clientX).to.equal(83)
              expect(e.clientY).to.equal(78 + Math.ceil(e.target.getBoundingClientRect().top))

              done()
            })

            cy.get('button:first').trigger('mouseover', 75, 78, { bubbles: false })
          },
          experimental: () => {
            insertHtml('body', 'afterbegin', '<button style="width: 200px; height: 100px;"></button>')
            recordEvents('button:first', 'mouseover', 'mouseover')

            cy.get('button:first').trigger('mouseover', 75, 78, { bubbles: false, eventConstructor: 'MouseEvent' })

            cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0').then((e) => {
              expect(e.clientX).to.equal(83)
              expect(e.clientY).to.equal(78 + Math.ceil(e.targetTop))

              done()
            })
          },
        })
      })
    })

    // https://github.com/cypress-io/cypress/issues/5650
    describe('dispatches correct Event objects', () => {
      it('should trigger KeyboardEvent with .trigger inside Cypress event listener', (done) => {
        byDriver({
          legacy: () => {
            cy.window().then((win) => {
              cy.get('input:first').then((jQueryElement) => {
                const elemHtml = jQueryElement.get(0)

                elemHtml.addEventListener('keydown', (event) => {
                  expect(event instanceof win['KeyboardEvent']).to.be.true
                  done()
                })
              })
            })

            cy.get('input:first').trigger('keydown', {
              eventConstructor: 'KeyboardEvent',
              keyCode: 65,
              which: 65,
              shiftKey: false,
              ctrlKey: false,
            })
          },
          experimental: () => {
            recordEvents('input:first', 'keydown', 'keydown')

            cy.get('input:first').trigger('keydown', {
              eventConstructor: 'KeyboardEvent',
              keyCode: 65,
              which: 65,
              shiftKey: false,
              ctrlKey: false,
            })

            cy.get('@keydown').should('be.calledOnce').its('firstCall.args.0.isKeyboardEvent').should('be.true').then(() => done())
          },
        })
      })

      it('should trigger KeyboardEvent with .trigger inside html script event listener', () => {
        cy.visit('fixtures/issue-5650.html')

        cy.get('#test-input').trigger('keydown', {
          eventConstructor: 'KeyboardEvent',
          keyCode: 65,
          which: 65,
          shiftKey: false,
          ctrlKey: false,
        })

        cy.get('#result').contains('isKeyboardEvent: true')
      })

      it('should trigger MouseEvent with .trigger inside Cypress event listener', (done) => {
        byDriver({
          legacy: () => {
            cy.window().then((win) => {
              cy.get('input:first').then((jQueryElement) => {
                const elem = jQueryElement.get(0)

                elem.addEventListener('mousedown', (event) => {
                  expect(event instanceof win['MouseEvent']).to.be.true
                  done()
                })
              })
            })

            cy.get('input:first').trigger('mousedown', {
              eventConstructor: 'MouseEvent',
              button: 0,
              shiftKey: false,
              ctrlKey: false,
            })
          },
          experimental: () => {
            recordEvents('input:first', 'mousedown', 'mousedown')

            cy.get('input:first').trigger('mousedown', {
              eventConstructor: 'MouseEvent',
              button: 0,
              shiftKey: false,
              ctrlKey: false,
            })

            cy.get('@mousedown').should('be.calledOnce').its('firstCall.args.0.isMouseEvent').should('be.true').then(() => done())
          },
        })
      })

      it('should trigger MouseEvent with .trigger inside html script event listener', () => {
        cy.visit('fixtures/issue-5650.html')
        cy.get('#test-input').trigger('mousedown', {
          eventConstructor: 'MouseEvent',
          button: 0,
          shiftKey: false,
          ctrlKey: false,
        })

        cy.get('#result').contains('isMouseEvent: true')
      })
    })

    describe('errors', {
      defaultCommandTimeout: 100,
    }, () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          this.lastLog = log

          return this.logs.push(log)
        })

        return null
      })

      ;[
        { eventName: 1, passed: '1' },
        { eventName: ['click'], passed: '[click]' },
        { eventName: { type: 'click' }, passed: '{type: click}' },
      ].forEach(({ eventName, passed }) => {
        it(`throws when eventName is ${passed}`, function (done) {
          cy.on('fail', (err) => {
            const { lastLog } = this

            assertLogLength(this.logs, 2)
            expect(lastLog.get('error')).to.eq(err)
            expect(lastLog.get('state')).to.eq('failed')
            expect(err.message).to.eq(`\`cy.trigger()\` must be passed a non-empty string as its 1st argument. You passed: \`${passed}\`.`)
            expect(err.docsUrl).to.eq('https://on.cypress.io/trigger')

            done()
          })

          // @ts-expect-error - testing invalid argument
          cy.get('button:first').trigger(eventName)
        })
      })

      it('throws when eventName is not passed', function (done) {
        cy.on('fail', (err) => {
          const { lastLog } = this

          assertLogLength(this.logs, 2)
          expect(lastLog.get('error')).to.eq(err)
          expect(lastLog.get('state')).to.eq('failed')
          expect(err.message).to.eq('`cy.trigger()` must be passed a non-empty string as its 1st argument. You passed: `undefined`.')
          expect(err.docsUrl).to.eq('https://on.cypress.io/trigger')

          done()
        })

        // @ts-expect-error - testing missing argument
        cy.get('button:first').trigger()
      })

      it('throws when eventName is an empty string', function (done) {
        cy.on('fail', (err) => {
          const { lastLog } = this

          assertLogLength(this.logs, 2)
          expect(lastLog.get('error')).to.eq(err)
          expect(lastLog.get('state')).to.eq('failed')
          expect(err.message).to.eq('`cy.trigger()` must be passed a non-empty string as its 1st argument. You passed: `\'\'`.')
          expect(err.docsUrl).to.eq('https://on.cypress.io/trigger')

          done()
        })

        cy.get('button:first').trigger('')
      })

      it('throws when not a dom subject', (done) => {
        cy.on('fail', () => {
          done()
        })

        cy.trigger('mouseover')
      })

      it('throws when attempting to trigger multiple elements', (done) => {
        byDriver({
          legacy: () => {
            const num = cy.$$('button').length

            cy.on('fail', (err) => {
              expect(err.message).to.eq(`\`cy.trigger()\` can only be called on a single element. Your subject contained ${num} elements.`)
              expect(err.docsUrl).to.eq('https://on.cypress.io/trigger')

              done()
            })

            cy.get('button').trigger('mouseover')
          },
          experimental: () => {
            cy.get('button', { log: false }).should('have.length.gt', 1).its('length', { log: false }).then((num) => {
              cy.on('fail', (err) => {
                expect(err.message).to.eq(`\`cy.trigger()\` can only be called on a single element. Your subject contained ${num} elements.`)
                expect(err.docsUrl).to.eq('https://on.cypress.io/trigger')

                done()
              })

              cy.get('button').trigger('mouseover')
            })
          },
        })
      })

      it('throws when subject is not in the document', (done) => {
        byDriver({
          legacy: () => {
            let mouseover = 0

            const checkbox = cy.$$(':checkbox:first').on('mouseover', (e) => {
              mouseover += 1
              checkbox.remove()

              return false
            })

            cy.on('fail', (err) => {
              expect(mouseover).to.eq(1)
              expect(err.message).to.include('`cy.trigger()` failed because the page')

              done()
            })

            cy.get(':checkbox:first').trigger('mouseover').trigger('mouseover')
          },
          experimental: () => {
            const onMouseover = defineWindowStub('onCheckboxMouseover', 'checkbox:mouseover')

            // a locator finds its elements again for each command, so after the checkbox is removed,
            // `:checkbox:first` would find the next checkbox, and an id finds nothing
            cy.get(':checkbox:first').evaluate(([checkbox]: HTMLInputElement[]) => {
              checkbox.id = 'removed-checkbox'
              checkbox.addEventListener('mouseover', (e) => {
                window['onCheckboxMouseover']()
                checkbox.remove()
                e.preventDefault()
                e.stopPropagation()
              })
            })

            cy.on('fail', (err) => {
              expect(onMouseover).to.be.calledOnce
              expect(err.message).to.include('`cy.trigger()` failed because it requires a DOM element')

              done()
            })

            cy.get('#removed-checkbox').trigger('mouseover').trigger('mouseover')
          },
        })
      })

      it('logs once when not dom subject', function (done) {
        cy.on('fail', (err) => {
          const { lastLog } = this

          assertLogLength(this.logs, 2)
          expect(lastLog.get('error')).to.eq(err)

          done()
        })

        cy.wrap({}).trigger('mouseover')
      })

      it('throws when the subject isnt visible', function (done) {
        byDriver({
          legacy: () => {
            cy.$$('#button:first').hide()

            cy.on('fail', (err) => {
              const { lastLog } = this

              assertLogLength(this.logs, 2)
              expect(lastLog.get('error')).to.eq(err)
              expect(err.message).to.include('`cy.trigger()` failed because this element is not visible')

              done()
            })

            cy.get('button:first').trigger('mouseover')
          },
          experimental: () => {
            cy.get('#button:first', { log: false }).evaluate({ log: false }, ([button]: HTMLButtonElement[]) => {
              button.style.display = 'none'
            })

            cy.on('fail', (err) => {
              const { lastLog } = this

              assertLogLength(this.logs, 2)
              expect(lastLog.get('error')).to.eq(err)
              expect(err.message).to.include('`cy.trigger()` failed because this element is not visible')

              done()
            })

            cy.get('button:first').trigger('mouseover')
          },
        })
      })

      it('throws when the element has `opacity: 0` but is not visible', function (done) {
        cy.on('fail', (err) => {
          expect(this.logs.length).eq(2)
          expect(err.message).not.to.contain('CSS property: `opacity: 0`')
          expect(err.message).to.contain('`cy.trigger()` failed because this element')
          expect(err.message).to.contain('is being covered by another element')

          done()
        })

        cy.get('#opacity-0-hidden').trigger('mouseover')
      })

      it('throws when subject is disabled', function (done) {
        byDriver({
          legacy: () => {
            cy.$$('#button').prop('disabled', true)

            cy.on('fail', (err) => {
              // get + click logs
              expect(this.logs.length).eq(2)
              expect(err.message).to.include('`cy.trigger()` failed because this element is `disabled`:\n')

              done()
            })

            cy.get('#button').trigger('mouseover')
          },
          experimental: () => {
            cy.get('#button', { log: false }).evaluate({ log: false }, ([button]: HTMLButtonElement[]) => {
              button.disabled = true
            })

            cy.on('fail', (err) => {
              // get + click logs
              expect(this.logs.length).eq(2)
              expect(err.message).to.include('`cy.trigger()` failed because this element is `disabled`:\n')

              done()
            })

            cy.get('#button').trigger('mouseover')
          },
        })
      })

      it('throws when provided invalid position', function (done) {
        cy.on('fail', (err) => {
          assertLogLength(this.logs, 2)
          expect(err.message).to.eq('Invalid position argument: `foo`. Position may only be topLeft, top, topRight, left, center, right, bottomLeft, bottom, bottomRight.')

          done()
        })

        // @ts-expect-error - testing invalid argument
        cy.get('button:first').trigger('mouseover', 'foo')
      })

      it('throws when provided invalid event type', function (done) {
        cy.on('fail', (err) => {
          assertLogLength(this.logs, 2)
          expect(err.message).to.eq('Timed out retrying after 100ms: `cy.trigger()` `eventConstructor` option must be a valid event (e.g. \'MouseEvent\', \'KeyboardEvent\'). You passed: `FooEvent`')

          done()
        })

        cy.get('button:first').trigger('mouseover', {
          eventConstructor: 'FooEvent',
        })
      })

      it('throws when element animation exceeds timeout', (done) => {
        byDriver({
          legacy: () => {
            // force the animation calculation to think we moving at a huge distance ;-)
            cy.stub(Cypress.utils, 'getDistanceBetween').returns(100000)

            let clicks = 0

            cy.$$('button:first').on('tap', () => {
              clicks += 1
            })

            cy.on('fail', (err) => {
              expect(clicks).to.eq(0)
              expect(err.message).to.include('`cy.trigger()` could not be issued because this element is currently animating:\n')
              expect(err.docsUrl).to.eq('https://on.cypress.io/element-is-animating')

              done()
            })

            cy.get('button:first').trigger('tap')
          },
          experimental: () => {
            // the agent checks the animation in the AUT, out of the spec's reach of Cypress.utils, so the
            // button moves faster than the distance threshold for as long as the command waits
            cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
              button.animate([{ transform: 'translateX(0px)' }, { transform: 'translateX(5000px)' }], { duration: 1000, iterations: Infinity })
            })

            const tap = recordEvents('button:first', 'tap', 'tap')

            cy.on('fail', (err) => {
              expect(tap).not.to.be.called
              expect(err.message).to.include('`cy.trigger()` could not be issued because this element is currently animating:\n')
              expect(err.docsUrl).to.eq('https://on.cypress.io/element-is-animating')

              done()
            })

            cy.get('button:first').trigger('tap')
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

        cy.get('button:first').trigger('mouseover').should('have.class', 'moused-over')
      })

      it('does not log an additional log on failure', function (done) {
        cy.on('fail', () => {
          assertLogLength(this.logs, 3)

          done()
        })

        cy.get('button:first').trigger('mouseover').should('have.class', 'moused-over')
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

        cy.get('button:first').trigger('mouseover', { log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog.get('name'), 'log name').to.not.eq('trigger')
          expect(hiddenLog).to.be.undefined
        })
      })

      it('can send hidden log when protocol is enabled', function () {
        cy.state('isProtocolEnabled', true)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('button:first').trigger('mouseover', { log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog.get('name'), 'log name').to.not.eq('trigger')

          expect(hiddenLog.get('name'), 'log name').to.eq('trigger')
          expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
          expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(2)
        })
      })

      // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
      it('logs immediately before resolving', (done) => {
        byDriver({
          legacy: () => {
            const button = cy.$$('button:first')

            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'trigger') {
                expect(log.get('state')).to.eq('pending')
                expect(log.get('$el').get(0)).to.eq(button.get(0))

                done()
              }
            })

            cy.get('button:first').trigger('mouseover')
          },
          experimental: () => {
            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'trigger') {
                expect(log.get('state')).to.eq('pending')
                // the log keeps the subject's locator as `remoteSubject` rather than an element in $el
                expect(log.remoteSubject?.selector).to.eq('button:first')

                done()
              }
            })

            cy.get('button:first').trigger('mouseover')
          },
        })
      })

      it('snapshots before triggering', function (done) {
        byDriver({
          legacy: () => {
            cy.$$('button:first').on('mouseover', () => {
              const { lastLog } = this

              expect(lastLog.get('snapshots').length).to.eq(1)
              expect(lastLog.get('snapshots')[0].name).to.eq('before')
              expect(lastLog.get('snapshots')[0].body).to.be.an('object')

              done()
            })

            cy.get('button:first').trigger('mouseover')
          },
          experimental: () => {
            recordEvents('button:first', 'mouseover', 'mouseover')

            // the page's listener can't read the log, so the snapshot's time shows it was taken before the event
            let triggerLog

            // the stub's call adds a log of its own, so lastLog may not be the trigger's
            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'trigger') {
                triggerLog = log
              }
            })

            cy.get('button:first').trigger('mouseover').then(() => {
              const snapshots = triggerLog.get('snapshots')

              cy.get('@mouseover').should('be.calledOnce').its('firstCall.args.0.time').then((time) => {
                expect(snapshots[0].name).to.eq('before')
                expect(snapshots[0].timestamp).to.be.lt(time)
                // the snapshot is kept on the server, which `remote` refers to
                expect(snapshots[0].remote).to.exist

                done()
              })
            })
          },
        })
      })

      it('snapshots after triggering', () => {
        byDriver({
          legacy: () => {
            cy.get('button:first').trigger('mouseover').then(function () {
              const { lastLog } = this

              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[1].name).to.eq('after')
              expect(lastLog.get('snapshots')[1].body).to.be.an('object')
            })
          },
          experimental: () => {
            cy.get('button:first').trigger('mouseover').then(function () {
              const { lastLog } = this

              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[1].name).to.eq('after')
              // the snapshot is kept on the server, which `remote` refers to
              expect(lastLog.get('snapshots')[1].remote).to.exist
            })
          },
        })
      })

      it('logs only 1 event', () => {
        const logs: any[] = []

        cy.on('log:added', (attrs, log) => {
          if (log.get('name') === 'trigger') {
            logs.push(log)
          }
        })

        cy.get('button:first').trigger('mouseover').then(() => {
          expect(logs.length).to.eq(1)
        })
      })

      it('passes in coords', () => {
        byDriver({
          legacy: () => {
            cy.get('button:first').trigger('mouseover').then(function ($btn) {
              const { lastLog } = this
              const { fromElWindow } = Cypress.dom.getElementCoordinatesByPosition($btn)

              expect(lastLog.get('coords')).to.deep.eq(fromElWindow)
            })
          },
          experimental: () => {
            cy.get('button:first').trigger('mouseover').then(function () {
              const { lastLog } = this

              centerFromWindow('button:first').then((fromElWindow) => {
                expect(lastLog.get('coords')).to.deep.eq(fromElWindow)
              })
            })
          },
        })
      })

      it('#consoleProps', function () {
        byDriver({
          legacy: () => {
            cy.get('button:first').trigger('mouseover').then(($button) => {
              const consoleProps = this.lastLog.invoke('consoleProps')
              const { fromElWindow } = Cypress.dom.getElementCoordinatesByPosition($button)
              const logCoords = this.lastLog.get('coords')
              const eventOptions = consoleProps.props['Event options']

              expect(logCoords.x).to.be.closeTo(fromElWindow.x, 1) // ensure we are within 1
              expect(logCoords.y).to.be.closeTo(fromElWindow.y, 1) // ensure we are within 1
              expect(consoleProps.name).to.eq('trigger')
              expect(consoleProps.type).to.eq('command')
              expect(eventOptions.bubbles).to.be.true
              expect(eventOptions.cancelable).to.be.true
              expect(eventOptions.clientX).to.be.be.a('number')
              expect(eventOptions.clientY).to.be.be.a('number')
              expect(eventOptions.pageX).to.be.be.a('number')
              expect(eventOptions.pageY).to.be.be.a('number')
              expect(eventOptions.screenX).to.be.be.a('number').and.eq(eventOptions.clientX)
              expect(eventOptions.screenY).to.be.be.a('number').and.eq(eventOptions.clientY)
            })
          },
          experimental: () => {
            cy.get('button:first').trigger('mouseover').then(() => {
              const consoleProps = this.lastLog.invoke('consoleProps')
              const logCoords = this.lastLog.get('coords')

              centerFromWindow('button:first').then((fromElWindow) => {
                const eventOptions = consoleProps.props['Event options']

                expect(logCoords.x).to.be.closeTo(fromElWindow.x, 1) // ensure we are within 1
                expect(logCoords.y).to.be.closeTo(fromElWindow.y, 1) // ensure we are within 1
                expect(consoleProps.name).to.eq('trigger')
                expect(consoleProps.type).to.eq('command')
                expect(eventOptions.bubbles).to.be.true
                expect(eventOptions.cancelable).to.be.true
                expect(eventOptions.clientX).to.be.be.a('number')
                expect(eventOptions.clientY).to.be.be.a('number')
                expect(eventOptions.pageX).to.be.be.a('number')
                expect(eventOptions.pageY).to.be.be.a('number')
                expect(eventOptions.screenX).to.be.be.a('number').and.eq(eventOptions.clientX)
                expect(eventOptions.screenY).to.be.be.a('number').and.eq(eventOptions.clientY)
              })
            })
          },
        })
      })
    })
  })
})
