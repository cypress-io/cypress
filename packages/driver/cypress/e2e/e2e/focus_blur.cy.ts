/* eslint arrow-body-style:'off' */

/**
  * in all browsers...
  *
  * activeElement is always programmatically respected and behaves identical whether window is in or out of focus
  *
  * browser: chrome...
  *
  * scenario 1: given '#one' is activeElement call programmatic el.focus() on '#two'
  * - if window is in focus
  *   - blur will fire on '#one'
  *   - focus will fire on '#two'
  * - if window is out of focus (the event wil be primed until the window receives focus again)
  *   - by clicking anywhere on the <body> (not on the element)...
  *     - focus on '#two' will fire first
  *     - blur on '#two' will fire second
  *     - activeElement will now be <body>
  *   - by clicking on another element that is focusable
  *     - focus on '#two' is first sent
  *     - blur on '#two' is then sent
  *     - focus is finally sent on the new focusable element we clicked
  *   - if instead on clicking we programmatically call .focus() back to '#one'
  *     - focus is fired on '#one'
  *     - if we were to instead click directly on '#one' then no focus or blur events are fired
  *     - if when clicking directly back to '#one' we prevent the 'mousedown' event
  *       - the focus event will fire AND the element will still be activeElement
  *       - had we not programmatically call .focus() ahead of time, then the focus event would
  *         have been not fired, and our activeElement would not have changed
  *
  * scenario 2 : given '#one' is activeElement call programmatic el.blur() on '#one'
  * - if window is in focus
  *   - blur will fire on '#one'
  * - if window is out of focus
  *   - no events will ever fire even when regaining focus

  * browser: firefox...
  *   - no focus events are queued when programmatically calling element.focus() AND the window is out of focus. the events evaporate into the ether.
  *   - however, if calling window.focus() programmatically prior to programmatic element.focus() calls will fire all events as if the window is natively in focus
*/
import chaiSubset from 'chai-subset'
import { attachListeners, defineWindowStub } from '../../support/utils'
import { byDriver } from '../../support/driver'

const { _ } = Cypress

chai.use(chaiSubset)

const top = window.top!

const windowHasFocus = function () {
  if (top.document.hasFocus()) return true

  let hasFocus = false

  window.addEventListener('focus', function () {
    hasFocus = true
  })

  window.focus()

  return hasFocus
}

// Adds markup to the AUT's body, for the experimental driver, which can't build elements in the AUT with cy.$$
const appendToBody = (html: string) => {
  cy.get('body').evaluate({ args: { html } }, ([body]: HTMLElement[], { html }) => {
    body.insertAdjacentHTML('beforeend', html)
  })
}

// Records the focus and blur events of the elements in the AUT's `window.recordedEvents`
const recordFocusAndBlur = (selectors: string[]) => {
  cy.evaluate({ args: { selectors } }, ({ selectors }) => {
    const events: { type: string, isTrusted: boolean, target: string | null }[] = []

    Reflect.set(window, 'recordedEvents', events)

    selectors.forEach((selector) => {
      ['focus', 'blur'].forEach((type) => {
        document.querySelector(selector)!.addEventListener(type, (event) => {
          events.push({ type: event.type, isTrusted: event.isTrusted, target: event.target instanceof Element ? event.target.id : null })
        })
      })
    })
  })
}

const recordedEvents = () => cy.evaluate(() => Reflect.get(window, 'recordedEvents'))

const requireWindowInFocus = () => {
  const hasFocus = windowHasFocus()

  if (!hasFocus) {
    expect(hasFocus, 'this test requires the window to be in focus').ok
  }
}

it('can intercept blur/focus events', () => {
  byDriver({
    legacy: () => {
      // Browser must be in focus

      const focus = cy.spy(top.HTMLElement.prototype, 'focus')
      const blur = cy.spy(top.HTMLElement.prototype, 'blur')

      const handleFocus = cy.stub().as('handleFocus')
      const handleBlur = cy.stub().as('handleBlur')

      const resetStubs = () => {
        focus.resetHistory()
        blur.resetHistory()
        handleFocus.resetHistory()
        handleBlur.resetHistory()
      }

      cy
      .visit('http://localhost:3500/fixtures/active-elements.html')
      .then(() => {
        requireWindowInFocus()

        expect(cy.getFocused()).to.be.null

        // programmatically focus the first, then second input element

        const one = cy.$$('#one')[0]
        const two = cy.$$('#two')[0]

        one.addEventListener('focus', handleFocus)
        two.addEventListener('focus', handleFocus)
        one.addEventListener('blur', handleBlur)
        two.addEventListener('blur', handleBlur)

        one.focus()

        expect(focus).to.calledOnce
        expect(handleFocus).calledOnce
        expect(blur).not.called
        expect(handleBlur).not.called

        resetStubs()

        one.focus()

        expect(focus).to.calledOnce
        expect(handleFocus).not.called
        expect(blur).not.called
        expect(handleBlur).not.called

        resetStubs()

        one.blur()

        expect(blur).calledOnce
        expect(handleBlur).calledOnce

        resetStubs()

        one.blur()

        expect(blur).calledOnce
        expect(handleBlur).not.called
      })
    },
    experimental: () => {
      cy.visit('http://localhost:3500/fixtures/active-elements.html')
      cy.then(() => {
        requireWindowInFocus()
      })

      cy.focused().should('not.exist')

      // programmatically focus the first, then second input element, recording the
      // [focus, blur] events each call fires
      cy.evaluate(() => {
        const one = document.querySelector<HTMLInputElement>('#one')!
        const two = document.querySelector<HTMLInputElement>('#two')!
        let focusCount = 0
        let blurCount = 0

        ;[one, two].forEach((el) => {
          el.addEventListener('focus', () => focusCount++)
          el.addEventListener('blur', () => blurCount++)
        })

        const takeCounts = (call: () => void) => {
          focusCount = 0
          blurCount = 0
          call()

          return [focusCount, blurCount]
        }

        return [
          takeCounts(() => one.focus()),
          takeCounts(() => one.focus()),
          takeCounts(() => one.blur()),
          takeCounts(() => one.blur()),
        ]
      }).should('deep.eq', [[1, 0], [0, 0], [0, 1], [0, 0]])
    },
  })
})

it('blur the activeElement when clicking the body', () => {
  byDriver({
    legacy: () => {
      cy
      .visit('http://localhost:3500/fixtures/active-elements.html')
      .then(() => {
        const events: (Event | undefined)[] = []

        expect(cy.getFocused()).to.be.null

        const doc = cy.state('document')

        // programmatically focus the first, then second input element
        const $body = cy.$$('body')
        const $one = cy.$$('#one')
        const $two = cy.$$('#two');

        ['focus', 'blur'].forEach((evt) => {
          $one.on(evt, (e) => {
            events.push(e.originalEvent)
          })

          $two.on(evt, (e) => {
            events.push(e.originalEvent)
          })
        })

        $one.get(0).focus()
        $two.get(0).focus()

        cy.then(() => {
          // if we currently have focus it means
          // that the browser should fire the
          // native event immediately
          expect(events).to.have.length(3)

          expect(_.toPlainObject(events[0])).to.include({
            type: 'focus',
            isTrusted: true,
            target: $one.get(0),
          })

          expect(_.toPlainObject(events[1])).to.include({
            type: 'blur',
            isTrusted: true,
            target: $one.get(0),
          })

          expect(_.toPlainObject(events[2])).to.include({
            type: 'focus',
            isTrusted: true,
            target: $two.get(0),
          })
        })

        cy.get('body').click()

        cy.then(() => {
          expect(doc.activeElement).to.eq($body.get(0))
        })

        cy.then(() => {
          // if we had focus then no additional
          // focus event is necessary
          expect(events).to.have.length(4)

          expect(_.toPlainObject(events[3])).to.include({
            type: 'blur',
            isTrusted: true,
            target: $two.get(0),
          })
        })
      })
    },
    experimental: () => {
      cy.visit('http://localhost:3500/fixtures/active-elements.html')
      cy.focused().should('not.exist')

      recordFocusAndBlur(['#one', '#two'])

      // programmatically focus the first, then second input element
      cy.evaluate(() => {
        document.querySelector<HTMLInputElement>('#one')!.focus()
        document.querySelector<HTMLInputElement>('#two')!.focus()
      })

      // if we currently have focus it means
      // that the browser should fire the
      // native event immediately
      recordedEvents().should('deep.eq', [
        { type: 'focus', isTrusted: true, target: 'one' },
        { type: 'blur', isTrusted: true, target: 'one' },
        { type: 'focus', isTrusted: true, target: 'two' },
      ])

      cy.get('body').click()
      cy.document().its('activeElement.tagName').should('eq', 'BODY')

      // if we had focus then no additional
      // focus event is necessary
      recordedEvents().should('deep.eq', [
        { type: 'focus', isTrusted: true, target: 'one' },
        { type: 'blur', isTrusted: true, target: 'one' },
        { type: 'focus', isTrusted: true, target: 'two' },
        { type: 'blur', isTrusted: true, target: 'two' },
      ])
    },
  })
})

// https://github.com/cypress-io/cypress/issues/1909
it('receives the blur event when the activeElement is programmatically changed', () => {
  byDriver({
    legacy: () => {
      let blurred = false

      cy.visit('http://localhost:3500/fixtures/mui.html')

      cy
      .get('[label="Age"] [role="button"]')
      .click()

      cy
      .get('.MuiMenuItem-selected-63')
      .then(($el) => {
        $el.on('blur', () => {
          blurred = true
        })
      })

      cy
      .get('ul[role="listbox"]')
      .contains('Twenty')
      .click()

      cy.then(() => {
        expect(blurred).to.be.true
      })
    },
    experimental: () => {
      cy.visit('http://localhost:3500/fixtures/mui.html')

      cy
      .get('[label="Age"] [role="button"]')
      .click()

      attachListeners(['blur'])({ selected: '.MuiMenuItem-selected-63' })

      cy
      .get('ul[role="listbox"]')
      .contains('Twenty')
      .click()

      cy.get('@selected:blur').should('be.called')
    },
  })
})

describe('document.hasFocus()', { retries: 0 }, () => {
  const autIframeHasFocus = () => Object.getOwnPropertyDescriptor(top.Document.prototype, 'hasFocus')!.value.call(top.frames[1].document)

  // https://github.com/cypress-io/cypress/issues/1939
  it('has focus when running headlessly', () => {
    if (Cypress.browser.isHeadless) {
      // top (aka Cypress frame) should always be in focus
      // when running headlessly. if we aren't running headlessly
      // it may not be in focus if the user has clicked away.
      // we don't want this test to potentially fail in that case
      expect(top.document.hasFocus()).to.be.true
    }
  })

  // https://github.com/cypress-io/cypress/issues/1940
  it('sets the AUT document.hasFocus to top.document.hasFocus', () => {
    // the AUT's hasFocus() method should always return whatever
    // the top does.
    cy.visit('/timeout')
    .then(() => {
      if (Cypress.browser.isHeadless) {
        return cy.document().invoke('hasFocus').should('be.true')
      }

      if (top.document.hasFocus()) {
        return cy.document().invoke('hasFocus').should('be.true')
      }

      return cy.document().invoke('hasFocus').should('be.false')
    })
  })

  // https://github.com/cypress-io/cypress/issues/2190
  it('continues to have focus through top navigation', () => {
    cy
    .visit('http://localhost:3501/fixtures/generic.html')
    .then(() => {
      if (Cypress.browser.isHeadless) {
        // top (aka Cypress frame) should always be in focus
        // when running headlessly. if we aren't running headlessly
        // it may not be in focus if the user has clicked away.
        // we don't want this test to potentially fail in that case
        // it's OK if the autIframe has focus too, since that means the window still has focus
        expect(top.document.hasFocus() || autIframeHasFocus()).to.be.true
      }
    })
  })
})

describe('polyfill programmatic blur events', () => {
  // restore these props for the rest of the tests
  let stubElementFocus
  let stubElementBlur
  let stubSVGFocus
  let stubSVGBlur
  let stubHasFocus
  let oldActiveElement: PropertyDescriptor | undefined

  const setActiveElement = (el) => {
    Object.defineProperty(cy.state('document'), 'activeElement', {
      get () {
        return el
      },
      configurable: true,
    })
  }

  beforeEach(() => {
    oldActiveElement = Object.getOwnPropertyDescriptor(window.Document.prototype, 'activeElement')

    // simulate window being out of focus by overwriting
    // the focus/blur methods on HTMLElement
    stubHasFocus = cy.stub(top.document, 'hasFocus').returns(false)

    stubElementFocus = cy.stub(top.HTMLElement.prototype, 'focus')
    stubElementBlur = cy.stub(top.HTMLElement.prototype, 'blur')
    stubSVGFocus = cy.stub(top.SVGElement.prototype, 'focus')
    stubSVGBlur = cy.stub(top.SVGElement.prototype, 'blur')
  })

  afterEach(() => {
    Object.defineProperty(window.Document.prototype, 'activeElement', oldActiveElement!)
    stubHasFocus.restore()
    stubElementFocus.restore()
    stubElementBlur.restore()
    stubSVGFocus.restore()
    stubSVGBlur.restore()
  })

  // https://github.com/cypress-io/cypress/issues/1486
  it('simulated events when window is out of focus when .focus called', () => {
    byDriver({
      legacy: () => {
        cy
        .visit('http://localhost:3500/fixtures/active-elements.html')
        .then(() => {
          // programmatically focus the first, then second input element
          const $one = cy.$$('#one')
          const $two = cy.$$('#two')

          const stub = cy.stub().as('focus/blur event').callsFake(() => {
            Cypress.log({})
          });

          ['focus', 'blur'].forEach((evt) => {
            $one.on(evt, stub)

            return $two.on(evt, stub)
          })

          $one.get(0).focus()
          // a hack here because we nuked the real .focus
          setActiveElement($one.get(0))

          $two.get(0).focus()
          // cy.get('#two').click()

          const getEvent = (n) => {
            return stub.getCall(n).args[0].originalEvent
          }

          cy.wrap(null).then(() => {
            expect(stub).to.be.calledThrice

            expect(getEvent(0)).to.containSubset({
              type: 'focus',
              target: $one.get(0),
              isTrusted: false,
            })

            expect(getEvent(1)).to.containSubset({
              type: 'blur',
              target: $one.get(0),
              isTrusted: false,
            })

            expect(getEvent(2)).to.containSubset({
              type: 'focus',
              target: $two.get(0),
              isTrusted: false,
            })
          })
          .then(() => {
            stub.resetHistory()

            setActiveElement($two.get(0))

            $two.get(0).focus()

            expect(stub, 'should not send focus if already focused el').not.called
          })
        })
      },
      experimental: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html')

        // the window is out of focus as far as the page can tell, so Cypress should send simulated
        // (untrusted) events
        cy.evaluate(() => {
          document.hasFocus = () => false
        })

        recordFocusAndBlur(['#one', '#two'])

        cy.evaluate(() => {
          document.querySelector<HTMLElement | SVGElement>('#one')!.focus()
          document.querySelector<HTMLElement | SVGElement>('#two')!.focus()
        })

        recordedEvents().should('deep.eq', [
          { type: 'focus', target: 'one', isTrusted: false },
          { type: 'blur', target: 'one', isTrusted: false },
          { type: 'focus', target: 'two', isTrusted: false },
        ])

        cy.evaluate(() => {
          const events: unknown[] = Reflect.get(window, 'recordedEvents')

          events.length = 0
          document.querySelector<HTMLElement | SVGElement>('#two')!.focus()

          return events.length
        }).should('eq', 0, 'should not send focus if already focused el')
      },
    })
  })

  // https://github.com/cypress-io/cypress/issues/1176
  it('simulated events when window is out of focus when .blur called', () => {
    byDriver({
      legacy: () => {
        cy
        .visit('http://localhost:3500/fixtures/active-elements.html')
        .then(() => {
          // programmatically focus the first, then second input element
          const $one = cy.$$('#one')
          const $two = cy.$$('#two')

          const stub = cy.stub().as('focus/blur event');

          ['focus', 'blur'].forEach((evt) => {
            $one.on(evt, stub)

            $two.on(evt, stub)
          })

          $one.get(0).focus()

          // a hack here because we nuked the real .focus
          setActiveElement($one.get(0))

          $one.get(0).blur()

          cy.then(() => {
            expect(stub).calledTwice

            expect(_.toPlainObject(stub.getCall(0).args[0].originalEvent)).to.containSubset({
              type: 'focus',
              target: $one.get(0),
              isTrusted: false,
            })

            expect(_.toPlainObject(stub.getCall(1).args[0].originalEvent)).to.containSubset({
              type: 'blur',
              target: $one.get(0),
              isTrusted: false,
            })
          })

          .then(() => {
            stub.resetHistory()

            setActiveElement(cy.$$('body').get(0))

            $one.get(0).blur()

            expect(stub, 'should not send blur if not focused el').not.called
          })
        })
      },
      experimental: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html')

        // the window is out of focus as far as the page can tell, so Cypress should send simulated
        // (untrusted) events
        cy.evaluate(() => {
          document.hasFocus = () => false
        })

        recordFocusAndBlur(['#one', '#two'])

        cy.evaluate(() => {
          const one = document.querySelector<HTMLElement | SVGElement>('#one')!

          one.focus()
          one.blur()
        })

        recordedEvents().should('deep.eq', [
          { type: 'focus', target: 'one', isTrusted: false },
          { type: 'blur', target: 'one', isTrusted: false },
        ])

        cy.evaluate(() => {
          const events: unknown[] = Reflect.get(window, 'recordedEvents')

          events.length = 0
          document.querySelector<HTMLElement | SVGElement>('#one')!.blur()

          return events.length
        }).should('eq', 0, 'should not send blur if not focused el')
      },
    })
  })

  // https://github.com/cypress-io/cypress/issues/1486
  it('SVGElement simulated events when window is out of focus when .focus called', () => {
    byDriver({
      legacy: () => {
        cy
        .visit('http://localhost:3500/fixtures/active-elements.html')
        .then(() => {
          // programmatically focus the first, then second input element

          const $one = cy.$$(`<svg id="svg-one" tabindex width="100" height="100">
          <circle cx="50" cy="50" r="40" stroke="green" stroke-width="4" fill="yellow" />
        </svg>`).appendTo(cy.$$('body'))
          const $two = cy.$$(`<svg id="svg-two" tabindex width="100" height="100">
          <circle cx="50" cy="50" r="40" stroke="green" stroke-width="4" fill="yellow" />
        </svg>`).appendTo(cy.$$('body'))

          const stub = cy.stub().as('focus/blur event').callsFake(() => {
            Cypress.log({})
          });

          ['focus', 'blur'].forEach((evt) => {
            $one.on(evt, stub)

            return $two.on(evt, stub)
          })

          $one.get(0).focus()
          // a hack here because we nuked the real .focus
          setActiveElement($one.get(0))

          $two.get(0).focus()
          // cy.get('#two').click()

          const getEvent = (n) => {
            return stub.getCall(n).args[0].originalEvent
          }

          cy.wrap(null).then(() => {
            expect(stub).to.be.calledThrice

            expect(getEvent(0)).to.containSubset({
              type: 'focus',
              target: $one.get(0),
              isTrusted: false,
            })

            expect(getEvent(1)).to.containSubset({
              type: 'blur',
              target: $one.get(0),
              isTrusted: false,
            })

            expect(getEvent(2)).to.containSubset({
              type: 'focus',
              target: $two.get(0),
              isTrusted: false,
            })
          })
          .then(() => {
            stub.resetHistory()

            setActiveElement($two.get(0))

            $two.get(0).focus()

            expect(stub, 'should not send focus if already focused el').not.called
          })
        })
      },
      experimental: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html')
        appendToBody('<svg id="svg-one" tabindex width="100" height="100"><circle cx="50" cy="50" r="40" stroke="green" stroke-width="4" fill="yellow" /></svg><svg id="svg-two" tabindex width="100" height="100"><circle cx="50" cy="50" r="40" stroke="green" stroke-width="4" fill="yellow" /></svg>')

        // the window is out of focus as far as the page can tell, so Cypress should send simulated
        // (untrusted) events
        cy.evaluate(() => {
          document.hasFocus = () => false
        })

        recordFocusAndBlur(['#svg-one', '#svg-two'])

        cy.evaluate(() => {
          document.querySelector<HTMLElement | SVGElement>('#svg-one')!.focus()
          document.querySelector<HTMLElement | SVGElement>('#svg-two')!.focus()
        })

        recordedEvents().should('deep.eq', [
          { type: 'focus', target: 'svg-one', isTrusted: false },
          { type: 'blur', target: 'svg-one', isTrusted: false },
          { type: 'focus', target: 'svg-two', isTrusted: false },
        ])

        cy.evaluate(() => {
          const events: unknown[] = Reflect.get(window, 'recordedEvents')

          events.length = 0
          document.querySelector<HTMLElement | SVGElement>('#svg-two')!.focus()

          return events.length
        }).should('eq', 0, 'should not send focus if already focused el')
      },
    })
  })

  // https://github.com/cypress-io/cypress/issues/1176
  it('SVGElement simulated events when window is out of focus when .blur called', () => {
    byDriver({
      legacy: () => {
        cy
        .visit('http://localhost:3500/fixtures/active-elements.html')
        .then(() => {
          // programmatically focus the first, then second input element

          const $one = cy.$$(`<svg id="svg-one" tabindex width="100" height="100">
          <circle cx="50" cy="50" r="40" stroke="green" stroke-width="4" fill="yellow" />
        </svg>`).appendTo(cy.$$('body'))
          const $two = cy.$$(`<svg id="svg-two" tabindex width="100" height="100">
          <circle cx="50" cy="50" r="40" stroke="green" stroke-width="4" fill="yellow" />
        </svg>`).appendTo(cy.$$('body'))
          const stub = cy.stub().as('focus/blur event');

          ['focus', 'blur'].forEach((evt) => {
            $one.on(evt, stub)

            $two.on(evt, stub)
          })

          $one.get(0).focus()

          // a hack here because we nuked the real .focus
          setActiveElement($one.get(0))

          $one.get(0).blur()

          cy.then(() => {
            expect(stub).calledTwice

            expect(_.toPlainObject(stub.getCall(0).args[0].originalEvent)).to.containSubset({
              type: 'focus',
              target: $one.get(0),
              isTrusted: false,
            })

            expect(_.toPlainObject(stub.getCall(1).args[0].originalEvent)).to.containSubset({
              type: 'blur',
              target: $one.get(0),
              isTrusted: false,
            })
          })

          .then(() => {
            stub.resetHistory()

            setActiveElement(cy.$$('body').get(0))

            $one.get(0).blur()

            expect(stub, 'should not send blur if not focused el').not.called
          })
        })
      },
      experimental: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html')
        appendToBody('<svg id="svg-one" tabindex width="100" height="100"><circle cx="50" cy="50" r="40" stroke="green" stroke-width="4" fill="yellow" /></svg><svg id="svg-two" tabindex width="100" height="100"><circle cx="50" cy="50" r="40" stroke="green" stroke-width="4" fill="yellow" /></svg>')

        // the window is out of focus as far as the page can tell, so Cypress should send simulated
        // (untrusted) events
        cy.evaluate(() => {
          document.hasFocus = () => false
        })

        recordFocusAndBlur(['#svg-one', '#svg-two'])

        cy.evaluate(() => {
          const one = document.querySelector<HTMLElement | SVGElement>('#svg-one')!

          one.focus()
          one.blur()
        })

        recordedEvents().should('deep.eq', [
          { type: 'focus', target: 'svg-one', isTrusted: false },
          { type: 'blur', target: 'svg-one', isTrusted: false },
        ])

        cy.evaluate(() => {
          const events: unknown[] = Reflect.get(window, 'recordedEvents')

          events.length = 0
          document.querySelector<HTMLElement | SVGElement>('#svg-one')!.blur()

          return events.length
        }).should('eq', 0, 'should not send blur if not focused el')
      },
    })
  })

  it('document.hasFocus() always returns true', () => {
    byDriver({
      legacy: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html')
        cy.document().then((doc) => {
          expect(doc.hasFocus(), 'hasFocus returns true').eq(true)
        })
      },
      experimental: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html')
        cy.evaluate(() => document.hasFocus()).should('eq', true, 'hasFocus returns true')
      },
    })
  })

  it('does not send focus events for non-focusable elements', () => {
    byDriver({
      legacy: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html')
        .then(() => {
          cy.$$('<div id="no-focus">clearly not a focusable element</div>')
          .appendTo(cy.$$('body'))

          const stub = cy.stub()
          const el1 = cy.$$('#no-focus')
          const win = cy.$$(cy.state('window'))

          win.on('focus', stub)
          el1.on('focus', stub)
          el1[0].focus()

          expect(stub).not.called
        })
      },
      experimental: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html')
        appendToBody('<div id="no-focus">clearly not a focusable element</div>')

        cy.evaluate(() => {
          const el1 = document.querySelector<HTMLElement>('#no-focus')!
          let focusCount = 0

          window.addEventListener('focus', () => focusCount++)
          el1.addEventListener('focus', () => focusCount++)
          el1.focus()

          return focusCount
        }).should('eq', 0)
      },
    })
  })
})

// Firefox 152 aligned with Chrome: moving focus from a text input to a
// non-editable element no longer fires `selectionchange` on the document
const isFirefoxBelow152 = Cypress.isBrowser({ family: 'firefox' }) && Cypress.browserMajorVersion() < 152

// TODO(webkit): fix+unskip for webkit release
describe('intercept blur methods correctly', { browser: '!webkit' }, () => {
  beforeEach(() => {
    byDriver({
      legacy: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html').then(() => {
          top.focus()

          cy.$$('input:first')[0].focus()
          cy.document().then((doc) => {
            // we need to wait for initial selectionchange event on input:first
            // which sets up the state for the tests
            // NOTE: initial selectionchange event does not fire in firefox
            if (!Cypress.isBrowser({ family: 'firefox' })) {
              return new Promise((resolve) => doc.onselectionchange = resolve)
            }

            return undefined
          })

          cy.document().then((doc) => {
            doc.onselectionchange = cy.stub()
            .as('selectionchange')
          })
        })
      },
      experimental: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html').then(() => {
          top.focus()
        })

        // we need to wait for initial selectionchange event on input:first
        // which sets up the state for the tests
        // NOTE: initial selectionchange event does not fire in firefox
        cy.get('input:first').evaluate({ args: { waitForSelectionChange: !Cypress.isBrowser({ family: 'firefox' }) } }, ([input]: HTMLInputElement[], { waitForSelectionChange }) => {
          const selectionChanged = new Promise<void>((resolve) => document.addEventListener('selectionchange', () => resolve(), { once: true }))

          input.focus()

          return waitForSelectionChange ? selectionChanged : undefined
        })

        defineWindowStub('onSelectionChange', 'selectionchange')
        cy.evaluate(() => {
          document.onselectionchange = () => Reflect.get(window, 'onSelectionChange')()
        })
      },
    })
  })

  it('focus  <a>', () => {
    byDriver({
      legacy: () => {
        const $el = cy.$$('<a href="#">foo</a>')

        $el.appendTo(cy.$$('body'))

        cy.wrap($el[0]).focus()
        cy.wrap($el[0]).should('have.focus')

        if (isFirefoxBelow152) {
          cy.get('@selectionchange').should('be.called')

          return
        }

        // eslint-disable-next-line cypress/no-unnecessary-waiting -- asserts selectionchange is not fired, so let pending events dispatch first
        cy.wait(10).get('@selectionchange').should('not.be.called')
      },
      experimental: () => {
        appendToBody('<a data-added href="#">foo</a>')
        cy.get('a[data-added]').focus()
        cy.get('a[data-added]').should('have.focus')

        if (isFirefoxBelow152) {
          cy.get('@selectionchange').should('be.called')

          return
        }

        // eslint-disable-next-line cypress/no-unnecessary-waiting -- asserts selectionchange is not fired, so let pending events dispatch first
        cy.wait(10).get('@selectionchange').should('not.be.called')
      },
    })
  })

  it('focus <select>', () => {
    byDriver({
      legacy: () => {
        const $el = cy.$$('<select>')

        $el.appendTo(cy.$$('body'))
        $el[0].focus()
        cy.wrap($el[0]).focus()
        cy.wrap($el[0]).should('have.focus')

        if (isFirefoxBelow152) {
          cy.get('@selectionchange').should('be.called')

          return
        }

        // eslint-disable-next-line cypress/no-unnecessary-waiting -- asserts selectionchange is not fired, so let pending events dispatch first
        cy.wait(10).get('@selectionchange').should('not.be.called')
      },
      experimental: () => {
        appendToBody('<select data-added></select>')
        cy.get('select[data-added]').evaluate(([el]: HTMLElement[]) => {
          el.focus()
        })

        cy.get('select[data-added]').focus()
        cy.get('select[data-added]').should('have.focus')

        if (isFirefoxBelow152) {
          cy.get('@selectionchange').should('be.called')

          return
        }

        // eslint-disable-next-line cypress/no-unnecessary-waiting -- asserts selectionchange is not fired, so let pending events dispatch first
        cy.wait(10).get('@selectionchange').should('not.be.called')
      },
    })
  })

  it('focus <button>', () => {
    byDriver({
      legacy: () => {
        const $el = cy.$$('<button/>')

        $el.appendTo(cy.$$('body'))
        $el[0].focus()
        cy.wrap($el[0]).focus()
        cy.wrap($el[0]).should('have.focus')

        if (isFirefoxBelow152) {
          cy.get('@selectionchange').should('be.called')

          return
        }

        // eslint-disable-next-line cypress/no-unnecessary-waiting -- asserts selectionchange is not fired, so let pending events dispatch first
        cy.wait(10).get('@selectionchange').should('not.be.called')
      },
      experimental: () => {
        appendToBody('<button data-added></button>')
        cy.get('button[data-added]').evaluate(([el]: HTMLElement[]) => {
          el.focus()
        })

        cy.get('button[data-added]').focus()
        cy.get('button[data-added]').should('have.focus')

        if (isFirefoxBelow152) {
          cy.get('@selectionchange').should('be.called')

          return
        }

        // eslint-disable-next-line cypress/no-unnecessary-waiting -- asserts selectionchange is not fired, so let pending events dispatch first
        cy.wait(10).get('@selectionchange').should('not.be.called')
      },
    })
  })

  it('focus <iframe>', () => {
    byDriver({
      legacy: () => {
        const $el = cy.$$('<iframe src="" />')

        $el.appendTo(cy.$$('body'))
        $el[0].focus()
        cy.wrap($el[0]).focus()
        cy.wrap($el[0]).should('have.focus')

        // eslint-disable-next-line cypress/no-unnecessary-waiting -- asserts selectionchange is not fired, so let pending events dispatch first
        cy.wait(0).get('@selectionchange').should('not.be.called')
      },
      experimental: () => {
        appendToBody('<iframe data-added src=""></iframe>')
        cy.get('iframe[data-added]').evaluate(([el]: HTMLElement[]) => {
          el.focus()
        })

        cy.get('iframe[data-added]').focus()
        cy.get('iframe[data-added]').should('have.focus')

        // eslint-disable-next-line cypress/no-unnecessary-waiting -- asserts selectionchange is not fired, so let pending events dispatch first
        cy.wait(0).get('@selectionchange').should('not.be.called')
      },
    })
  })

  it('focus [tabindex]', () => {
    byDriver({
      legacy: () => {
        const $el = cy.$$('<div tabindex="1">tabindex</div>')

        $el.appendTo(cy.$$('body'))
        $el[0].focus()

        if (isFirefoxBelow152) {
          cy.get('@selectionchange').should('be.called')

          return
        }

        // eslint-disable-next-line cypress/no-unnecessary-waiting -- asserts selectionchange is not fired, so let pending events dispatch first
        cy.wait(0).get('@selectionchange').should('not.be.called')
      },
      experimental: () => {
        appendToBody('<div data-added tabindex="1">tabindex</div>')
        cy.get('div[data-added]').evaluate(([el]: HTMLElement[]) => {
          el.focus()
        })

        if (isFirefoxBelow152) {
          cy.get('@selectionchange').should('be.called')

          return
        }

        // eslint-disable-next-line cypress/no-unnecessary-waiting -- asserts selectionchange is not fired, so let pending events dispatch first
        cy.wait(0).get('@selectionchange').should('not.be.called')
      },
    })
  })

  it('focus <textarea>', () => {
    byDriver({
      legacy: () => {
        const $el = cy.$$('<textarea/>')

        $el.appendTo(cy.$$('body'))
        $el[0].focus()
        cy.wrap($el[0]).focus()
        cy.wrap($el[0]).should('have.focus')

        cy.get('@selectionchange').should('be.called')
      },
      experimental: () => {
        appendToBody('<textarea data-added></textarea>')
        cy.get('textarea[data-added]').evaluate(([el]: HTMLElement[]) => {
          el.focus()
        })

        cy.get('textarea[data-added]').focus()
        cy.get('textarea[data-added]').should('have.focus')

        cy.get('@selectionchange').should('be.called')
      },
    })
  })

  it('focus [contenteditable]', () => {
    byDriver({
      legacy: () => {
        const $el = cy.$$('<div contenteditable>contenteditable</div>')

        $el.appendTo(cy.$$('body'))
        $el[0].focus()

        cy.get('@selectionchange').should('be.called')
      },
      experimental: () => {
        appendToBody('<div data-added contenteditable>contenteditable</div>')
        cy.get('div[data-added]').evaluate(([el]: HTMLElement[]) => {
          el.focus()
        })

        cy.get('@selectionchange').should('be.called')
      },
    })
  })

  it('cannot focus a [contenteditable] child', () => {
    byDriver({
      legacy: () => {
        const outer = cy.$$('<div contenteditable>contenteditable</div>').appendTo(cy.$$('body'))
        const inner = cy.$$('<div>first inner contenteditable</div>').appendTo(outer)

        cy.$$('<div>second inner contenteditable</div>').appendTo(outer)

        cy.get('input:first').focus()
        // eslint-disable-next-line cypress/no-unnecessary-waiting -- lets the focus events dispatch before the next step
        cy.wait(0)
        cy.get('@selectionchange').then((stub) => stub.resetHistory())

        // eslint-disable-next-line cypress/no-unnecessary-waiting -- lets the focus events dispatch before the next step
        cy.wrap(inner).should(($el) => $el.focus)
        .wait(0)

        cy.get('input:first').should('have.focus')

        cy.get('@selectionchange').should('not.be.called')
      },
      experimental: () => {
        appendToBody('<div contenteditable>contenteditable<div data-added>first inner contenteditable</div><div>second inner contenteditable</div></div>')

        cy.get('input:first').focus()
        // eslint-disable-next-line cypress/no-unnecessary-waiting -- lets the focus events dispatch before the next step
        cy.wait(0)
        cy.get('@selectionchange').then((stub) => stub.resetHistory())

        // eslint-disable-next-line cypress/no-unnecessary-waiting -- lets the focus events dispatch before the next step
        cy.get('div[data-added]').should('exist')
        .wait(0)

        cy.get('input:first').should('have.focus')

        cy.get('@selectionchange').should('not.be.called')
      },
    })
  })

  it('focus svg', () => {
    byDriver({
      legacy: () => {
        const $svg = cy.$$(`<svg tabindex="1" width="900px" height="500px" viewBox="0 0 95 50" style="border: solid red 1px;"
          xmlns="http://www.w3.org/2000/svg">
         <g data-Name="group" stroke="green" fill="white" stroke-width="5" data-tabindex="0" >
           <a xlink:href="#">
             <circle cx="20" cy="25" r="5" data-Name="shape 1"  data-tabindex="0" />
           </a>
           <a xlink:href="#">
             <circle cx="40" cy="25" r="5" data-Name="shape 2"  data-tabindex="0" />
           </a>
           <a xlink:href="#">
             <circle cx="60" cy="25" r="5" data-Name="shape 3" data-tabindex="0" />
           </a>
           <a xlink:href="#">
             <circle cx="80" cy="25" r="5" data-Name="shape 4" data-tabindex="0" />
           </a>
         </g>
      </svg>`).appendTo(cy.$$('body'))

        cy.wrap($svg).focus()
        cy.wrap($svg).should('have.focus')
      },
      experimental: () => {
        appendToBody(`<svg data-added tabindex="1" width="900px" height="500px" viewBox="0 0 95 50" style="border: solid red 1px;" xmlns="http://www.w3.org/2000/svg">
          <g data-Name="group" stroke="green" fill="white" stroke-width="5" data-tabindex="0">
            <a xlink:href="#"><circle cx="20" cy="25" r="5" data-Name="shape 1" data-tabindex="0" /></a>
            <a xlink:href="#"><circle cx="40" cy="25" r="5" data-Name="shape 2" data-tabindex="0" /></a>
            <a xlink:href="#"><circle cx="60" cy="25" r="5" data-Name="shape 3" data-tabindex="0" /></a>
            <a xlink:href="#"><circle cx="80" cy="25" r="5" data-Name="shape 4" data-tabindex="0" /></a>
          </g>
        </svg>`)

        cy.get('svg[data-added]').focus()
        cy.get('svg[data-added]').should('have.focus')
      },
    })
  })

  it('focus area', () => {
    byDriver({
      legacy: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html').then(() => {
          cy.$$(`
          <map name="map">
          <area shape="circle" coords="0,0,100"
          href="#"
          target="_blank" alt="area" />
          </map>
          <img usemap="#map" src="/fixtures/media/cypress.png" alt="image" />
          `).appendTo(cy.$$('body'))

          cy.get('area')

          // make sure the element can receive focus then reset activeElement with blur
          // without this firefox can fail due to <area> not being ready to receive focus
          // seems unrelated to 'load' state
          .should(($el) => {
            $el.focus()
            expect($el).be.focused
            $el.blur()
          })

          // do the actual test now
          .focus()

          cy.get('area').should('have.focus')
        })
      },
      experimental: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html')
        appendToBody(`<map name="map"><area shape="circle" coords="0,0,100" href="#" target="_blank" alt="area" /></map>
        <img usemap="#map" src="/fixtures/media/cypress.png" alt="image" />`)

        // make sure the element can receive focus then reset activeElement with blur
        // without this firefox can fail due to <area> not being ready to receive focus
        // seems unrelated to 'load' state
        cy.get('area').evaluate(([area]: HTMLAreaElement[]) => {
          area.focus()
          const focused = document.activeElement === area

          area.blur()

          return focused
        }).should('be.true')

        // do the actual test now
        cy.get('area').focus()
        cy.get('area').should('have.focus')
      },
    })
  })

  // W3C Hidden @see html.spec.whatwg.org/multipage/interaction.html#focusable-area
  // fix https://github.com/cypress-io/cypress/issues/4898
  it('does not send focus events for focusable elements that are w3c hidden', () => {
    byDriver({
      legacy: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html')
        .then(() => {
          cy.$$('<input style="visibility:hidden" id="no-focus-1"/>')
          .appendTo(cy.$$('body'))

          cy.$$('<input style="display:none" id="no-focus-2"/>')
          .appendTo(cy.$$('body'))

          cy.$$('<div style="visibility:hidden"><input id="no-focus-3"/></div>')
          .appendTo(cy.$$('body'))

          cy.$$('<div style="display:none"><input id="no-focus-4"/></div>')
          .appendTo(cy.$$('body'))

          const stub = cy.stub().as('focus')

          cy.$$('#no-focus-1').on('focus', stub).get(0).focus()
          cy.$$('#no-focus-2').on('focus', stub).get(0).focus()
          cy.$$('#no-focus-3').on('focus', stub).get(0).focus()
          cy.$$('#no-focus-4').on('focus', stub).get(0).focus()

          expect(stub).not.called

          cy.get('#no-focus-1').should('not.be.visible')
          cy.get('#no-focus-2').should('not.be.visible')
          cy.get('#no-focus-3').should('not.be.visible')
          cy.get('#no-focus-4').should('not.be.visible')
        })
      },
      experimental: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html')
        appendToBody('<input style="visibility:hidden" id="no-focus-1"/><input style="display:none" id="no-focus-2"/><div style="visibility:hidden"><input id="no-focus-3"/></div><div style="display:none"><input id="no-focus-4"/></div>')

        cy.evaluate(() => {
          let focusCount = 0

          ;['#no-focus-1', '#no-focus-2', '#no-focus-3', '#no-focus-4'].forEach((selector) => {
            const el = document.querySelector<HTMLInputElement>(selector)!

            el.addEventListener('focus', () => focusCount++)
            el.focus()
          })

          return focusCount
        }).should('eq', 0)

        cy.get('#no-focus-1').should('not.be.visible')
        cy.get('#no-focus-2').should('not.be.visible')
        cy.get('#no-focus-3').should('not.be.visible')
        cy.get('#no-focus-4').should('not.be.visible')
      },
    })
  })

  // W3C Hidden @see html.spec.whatwg.org/multipage/interaction.html#focusable-area
  // fix https://github.com/cypress-io/cypress/issues/4898
  it('does send focus events for focusable elements that are 0x0 size', () => {
    byDriver({
      legacy: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html')
        .then(() => {
          cy.$$('<input style="width:0;height:0;padding:0;margin:0;border:0;outline:0" id="focus-1"/>')
          .appendTo(cy.$$('body'))

          const stub = cy.stub()

          cy.$$('#focus-1')
          .on('focus', stub)
          .get(0).focus()

          expect(stub).calledOnce

          cy.get('#focus-1').should('not.be.visible')
        })
      },
      experimental: () => {
        cy.visit('http://localhost:3500/fixtures/active-elements.html')
        appendToBody('<input style="width:0;height:0;padding:0;margin:0;border:0;outline:0" id="focus-1"/>')

        cy.evaluate(() => {
          const el = document.querySelector<HTMLInputElement>('#focus-1')!
          let focusCount = 0

          el.addEventListener('focus', () => focusCount++)
          el.focus()

          return focusCount
        }).should('eq', 1)

        cy.get('#focus-1').should('not.be.visible')
      },
    })
  })
})
