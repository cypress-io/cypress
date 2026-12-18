import { byDriver, isExperimentalDriver } from '../../../support/driver'

const { _, $ } = Cypress

type ScrollSize = Pick<HTMLElement, 'scrollWidth' | 'clientWidth' | 'scrollHeight' | 'clientHeight'>

interface ScrollPosition {
  top: number
  left: number
}

// `client*` leaves out visible scrollbars, which CSS sizes include
const scrollRange = (el: ScrollSize) => {
  return {
    x: el.scrollWidth - el.clientWidth,
    y: el.scrollHeight - el.clientHeight,
  }
}

const measureScrollRange = (selector: string) => {
  return cy.get(selector).evaluate(([el]): ScrollSize => {
    return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }
  }).then(scrollRange)
}

const readScroll = (selector: string) => {
  return cy.get(selector).evaluate(([el]): ScrollPosition => ({ top: el.scrollTop, left: el.scrollLeft }))
}

// Asserts where an element is scrolled to at this point in the test. Neither driver retries, so
// both check the position the moment the command before it resolved.
const expectScroll = (legacyEl: () => HTMLElement, selector: string, { top, left }: ScrollPosition) => {
  byDriver({
    legacy: () => {
      expect(legacyEl().scrollTop).to.eq(top)
      expect(legacyEl().scrollLeft).to.eq(left)
    },
    experimental: () => {
      readScroll(selector).then((scroll) => {
        expect(scroll).to.deep.eq({ top, left })
      })
    },
  })
}

const readWindowScroll = () => {
  return cy.evaluate(() => ({ scrollX: window.scrollX, scrollY: window.scrollY, pageXOffset: window.pageXOffset, pageYOffset: window.pageYOffset }))
}

// An animated scroll passes through the positions between its start and end, which the scroll
// events it fires find; an instant one only fires them at its end.
const recordScrollLefts = (selector: string) => {
  cy.get(selector).evaluate(([el]) => {
    const lefts: number[] = []

    Reflect.set(window, '__scrollLefts', lefts)
    el.addEventListener('scroll', () => lefts.push(el.scrollLeft))
  })
}

const recordedScrollLefts = () => cy.evaluate((): number[] => Reflect.get(window, '__scrollLefts'))

const expectScrolledInstantly = (left: number) => {
  recordedScrollLefts().should((lefts) => {
    expect(lefts).not.to.be.empty
    expect(_.uniq(lefts)).to.deep.eq([left])
  })
}

const expectScrolledGradually = (left: number) => {
  recordedScrollLefts().should((lefts) => {
    expect(lefts).to.include(left)
    expect(lefts.some((value) => value > 0 && value < left), 'scrolled through positions between').to.be.true
  })
}

describe('src/cy/commands/actions/scroll', () => {
  beforeEach(() => {
    cy.visit('/fixtures/scrolling.html')

    cy.viewport(600, 200)
  })

  context('#scrollTo', () => {
    beforeEach(function () {
      byDriver({
        legacy: () => {
          this.win = cy.state('window')
          this.scrollVert = cy.$$('#scroll-to-vertical')
          this.scrollHoriz = cy.$$('#scroll-to-horizontal')
          this.scrollBoth = cy.$$('#scroll-to-both')

          // reset the scrollable containers back
          // to furthest left and top
          this.win.scrollTop = 0
          this.win.scrollLeft = 0

          this.scrollVert.scrollTop = 0
          this.scrollVert.scrollLeft = 0

          this.scrollHoriz.scrollTop = 0
          this.scrollHoriz.scrollLeft = 0

          this.scrollBoth.scrollTop = 0
          this.scrollBoth.scrollLeft = 0

          // #scroll-to-both is square, so one range covers both axes
          this.fullScroll = scrollRange(this.scrollBoth.get(0)).y
          // jQuery.scrollTo rounds each step to whole pixels
          this.halfScroll = Math.round(this.fullScroll / 2)
        },
        experimental: () => {
          measureScrollRange('#scroll-to-both').then((range) => {
            this.fullScroll = range.y
            this.halfScroll = Math.round(this.fullScroll / 2)
          })
        },
      })
    })

    describe('subject', () => {
      it('is window by default', () => {
        byDriver({
          legacy: () => {
            cy.scrollTo('125px').then(function (win2) {
              expect(this.win).to.eq(win2)
            })
          },
          experimental: () => {
            cy.scrollTo('125px').then((win2) => {
              expect(Reflect.get(Object(win2), '__cypressLocator')).to.eq('window')
            })
          },
        })
      })

      it('is DOM', () => {
        byDriver({
          legacy: () => {
            cy.get('#scroll-to-vertical').scrollTo('125px').then(function ($el) {
              expect($el.get(0)).to.eq(this.scrollVert.get(0))
            })
          },
          experimental: () => {
            cy.get('#scroll-to-vertical').scrollTo('125px').should('match', '#scroll-to-vertical')
          },
        })
      })

      it('can use window', () => {
        byDriver({
          legacy: () => {
            cy.window().scrollTo('10px').then((win) => {
              // Firefox doesn't round this number like other browsers
              // So we round in the test to get consistent results here
              expect(Math.round(win.scrollX)).to.eq(10)
            })
          },
          experimental: () => {
            cy.window().scrollTo('10px')
            readWindowScroll().then((win) => {
              expect(Math.round(win.scrollX)).to.eq(10)
            })
          },
        })
      })

      it('can handle window w/length > 1 as a subject', () => {
        cy.visit('/fixtures/dom.html')

        byDriver({
          legacy: () => {
            cy.window().should('have.length.gt', 1)
            .scrollTo('10px')
          },
          experimental: () => {
            cy.evaluate(() => window.length).should('be.gt', 1)
            cy.window().scrollTo('10px')
          },
        })
      })
    })

    describe('x axis only', () => {
      it('scrolls x axis to num px', function () {
        expectScroll(() => this.scrollHoriz.get(0), '#scroll-to-horizontal', { top: 0, left: 0 })

        cy.get('#scroll-to-horizontal').scrollTo(300).then(function () {
          expectScroll(() => this.scrollHoriz.get(0), '#scroll-to-horizontal', { top: 0, left: 300 })
        })
      })

      it('scrolls x axis to px', function () {
        expectScroll(() => this.scrollHoriz.get(0), '#scroll-to-horizontal', { top: 0, left: 0 })

        cy.get('#scroll-to-horizontal').scrollTo('125px').then(function () {
          expectScroll(() => this.scrollHoriz.get(0), '#scroll-to-horizontal', { top: 0, left: 125 })
        })
      })

      it('scrolls x axis by % of scrollable height', function () {
        expectScroll(() => this.scrollHoriz.get(0), '#scroll-to-horizontal', { top: 0, left: 0 })

        cy.get('#scroll-to-horizontal').scrollTo('50%').then(function () {
          byDriver({
            legacy: () => {
              expect(this.scrollHoriz.get(0).scrollTop).to.eq(0)
              expect(this.scrollHoriz.get(0).scrollLeft).to.eq(Math.round(scrollRange(this.scrollHoriz.get(0)).x / 2))
            },
            experimental: () => {
              measureScrollRange('#scroll-to-horizontal').then((range) => {
                readScroll('#scroll-to-horizontal').then((scroll) => {
                  expect(scroll).to.deep.eq({ top: 0, left: Math.round(range.x / 2) })
                })
              })
            },
          })
        })
      })
    })

    describe('position arguments', () => {
      it('scrolls x/y axis to topLeft', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo('topLeft').then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })
        })
      })

      it('scrolls x/y axis to top', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo('top').then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: this.halfScroll })
        })
      })

      it('scrolls x/y axis to topRight', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo('topRight').then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: this.fullScroll })
        })
      })

      it('scrolls x/y axis to left', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo('left').then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: this.halfScroll, left: 0 })
        })
      })

      it('scrolls x/y axis to center', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo('center').then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: this.halfScroll, left: this.halfScroll })
        })
      })

      it('scrolls x/y axis to right', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo('right').then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: this.halfScroll, left: this.fullScroll })
        })
      })

      it('scrolls x/y axis to bottomLeft', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo('bottomLeft').then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: this.fullScroll, left: 0 })
        })
      })

      it('scrolls x/y axis to bottom', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo('bottom').then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: this.fullScroll, left: this.halfScroll })
        })
      })

      it('scrolls x/y axis to bottomRight', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo('bottomRight').then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: this.fullScroll, left: this.fullScroll })
        })
      })
    })

    describe('scroll both axis', () => {
      it('scrolls both x and y axis num of px', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo(300, 150).then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 150, left: 300 })
        })
      })

      it('scrolls x to 0 and y num of px', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo(0, 150).then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 150, left: 0 })
        })
      })

      it('scrolls x num of px and y to 0 ', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo(150, 0).then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 150 })
        })
      })

      it('scrolls both x and y axis of px', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo('300px', '150px').then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 150, left: 300 })
        })
      })

      it('scrolls both x and y axis of percentage', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo('50%', '50%').then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: this.halfScroll, left: this.halfScroll })
        })
      })

      it('scrolls x to 0 and y percentage', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo('0%', '50%').then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: this.halfScroll, left: 0 })
        })
      })

      it('scrolls x to percentage and y to 0', function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: 0 })

        cy.get('#scroll-to-both').scrollTo('50%', '0%').then(function () {
          expectScroll(() => this.scrollBoth.get(0), '#scroll-to-both', { top: 0, left: this.halfScroll })
        })
      })
    })

    describe('element with visible scrollbars and padding', () => {
      beforeEach(function () {
        byDriver({
          legacy: () => {
            this.el = cy.$$('#scroll-to-visible-scrollbars').get(0)
            this.range = scrollRange(this.el)
          },
          experimental: () => {
            measureScrollRange('#scroll-to-visible-scrollbars').then((range) => {
              this.range = range
            })
          },
        })

        expectScroll(() => this.el, '#scroll-to-visible-scrollbars', { top: 0, left: 0 })
      })

      it('scrolls to bottom', function () {
        cy.get('#scroll-to-visible-scrollbars').scrollTo('bottom').then(function () {
          expectScroll(() => this.el, '#scroll-to-visible-scrollbars', { top: this.range.y, left: Math.round(this.range.x / 2) })
        })
      })

      it('scrolls to right', function () {
        cy.get('#scroll-to-visible-scrollbars').scrollTo('right').then(function () {
          expectScroll(() => this.el, '#scroll-to-visible-scrollbars', { top: Math.round(this.range.y / 2), left: this.range.x })
        })
      })

      it('scrolls to bottomRight', function () {
        cy.get('#scroll-to-visible-scrollbars').scrollTo('bottomRight').then(function () {
          expectScroll(() => this.el, '#scroll-to-visible-scrollbars', { top: this.range.y, left: this.range.x })
        })
      })

      it('scrolls to center', function () {
        cy.get('#scroll-to-visible-scrollbars').scrollTo('center').then(function () {
          expectScroll(() => this.el, '#scroll-to-visible-scrollbars', { top: Math.round(this.range.y / 2), left: Math.round(this.range.x / 2) })
        })
      })

      it('scrolls to 100%', function () {
        cy.get('#scroll-to-visible-scrollbars').scrollTo('100%', '100%').then(function () {
          expectScroll(() => this.el, '#scroll-to-visible-scrollbars', { top: this.range.y, left: this.range.x })
        })
      })
    })

    describe('scrolls with options', () => {
      it('calls jQuery scroll to', () => {
        byDriver({
          legacy: () => {
            const scrollTo = cy.spy($.fn, 'scrollTo')

            cy.get('#scroll-to-both').scrollTo('25px').then(() => {
              expect(scrollTo).to.be.calledWith({ left: '25px', top: 0 })
            })
          },
          experimental: () => {
            cy.get('#scroll-to-both').scrollTo('25px')
            readScroll('#scroll-to-both').then((scroll) => {
              expect(scroll).to.deep.eq({ top: 0, left: 25 })
            })
          },
        })
      })

      it('sets duration to 0 by default', () => {
        byDriver({
          legacy: () => {
            const scrollTo = cy.spy($.fn, 'scrollTo')

            cy.get('#scroll-to-both').scrollTo('25px').then(() => {
              expect(scrollTo).to.be.calledWithMatch({}, { duration: 0 })
            })
          },
          experimental: () => {
            recordScrollLefts('#scroll-to-both')
            cy.get('#scroll-to-both').scrollTo('25px')
            expectScrolledInstantly(25)
          },
        })
      })

      it('sets axis to correct xy', () => {
        byDriver({
          legacy: () => {
            const scrollTo = cy.spy($.fn, 'scrollTo')

            cy.get('#scroll-to-both').scrollTo('25px', '80px').then(() => {
              expect(scrollTo).to.be.calledWithMatch({}, { axis: 'xy' })
            })
          },
          experimental: () => {
            cy.get('#scroll-to-both').scrollTo('25px', '80px')
            readScroll('#scroll-to-both').then((scroll) => {
              expect(scroll).to.deep.eq({ top: 80, left: 25 })
            })
          },
        })
      })

      it('scrolling resolves after a set duration', function () {
        byDriver({
          legacy: () => {
            expect(this.scrollHoriz.get(0).scrollTop).to.eq(0)
            expect(this.scrollHoriz.get(0).scrollLeft).to.eq(0)

            const scrollTo = cy.spy($.fn, 'scrollTo')

            cy.get('#scroll-to-horizontal').scrollTo('125px', { duration: 500 }).then(function () {
              expect(scrollTo).to.be.calledWithMatch({}, { duration: 500 })
              expect(this.scrollHoriz.get(0).scrollTop).to.eq(0)
              expect(this.scrollHoriz.get(0).scrollLeft).to.eq(125)
            })
          },
          experimental: () => {
            readScroll('#scroll-to-horizontal').then((scroll) => {
              expect(scroll).to.deep.eq({ top: 0, left: 0 })
            })

            recordScrollLefts('#scroll-to-horizontal')
            cy.get('#scroll-to-horizontal').scrollTo('125px', { duration: 500 })
            readScroll('#scroll-to-horizontal').then((scroll) => {
              expect(scroll).to.deep.eq({ top: 0, left: 125 })
            })

            expectScrolledGradually(125)
          },
        })
      })

      it('animates for a duration given as a numeric string', () => {
        byDriver({
          legacy: () => {
            const animate = cy.spy($.fn, 'animate')

            cy.get('#scroll-to-both').scrollTo('25px', { duration: '500' }).then(() => {
              expect(animate).to.be.calledWithMatch({}, { duration: 500 })
            })
          },
          experimental: () => {
            recordScrollLefts('#scroll-to-both')
            cy.get('#scroll-to-both').scrollTo('25px', { duration: '500' })
            expectScrolledGradually(25)
          },
        })
      })

      it('scrolls instantly for a duration of \'0\'', () => {
        byDriver({
          legacy: () => {
            const animate = cy.spy($.fn, 'animate')

            cy.get('#scroll-to-both').scrollTo('25px', { duration: '0' }).then(() => {
              expect(animate).to.be.calledWithMatch({}, { duration: 0 })
            })
          },
          experimental: () => {
            recordScrollLefts('#scroll-to-both')
            cy.get('#scroll-to-both').scrollTo('25px', { duration: '0' })
            expectScrolledInstantly(25)
          },
        })
      })

      it('has easing set to swing by default', () => {
        byDriver({
          legacy: () => {
            const scrollTo = cy.spy($.fn, 'scrollTo')

            cy.get('#scroll-to-both').scrollTo('25px').then(() => {
              expect(scrollTo.args[0][1].easing).to.eq('swing')
            })
          },
          experimental: () => {
            // NOTE: easing only shapes an animated scroll, and the default duration is 0, so the
            // default easing has no effect in the AUT to assert. The agent scrolls with its own
            // copy of jQuery, which the spec can't spy on.
          },
        })
      })

      it('scrolling resolves after easing', function () {
        byDriver({
          legacy: () => {
            expect(this.scrollBoth.get(0).scrollTop).to.eq(0)
            expect(this.scrollBoth.get(0).scrollLeft).to.eq(0)

            const scrollTo = cy.spy($.fn, 'scrollTo')

            cy.get('#scroll-to-both').scrollTo('25px', '50px', { easing: 'linear' }).then(function () {
              expect(scrollTo).to.be.calledWithMatch({}, { easing: 'linear' })
              expect(this.scrollBoth.get(0).scrollTop).to.eq(50)
              expect(this.scrollBoth.get(0).scrollLeft).to.eq(25)
            })
          },
          experimental: () => {
            readScroll('#scroll-to-both').then((scroll) => {
              expect(scroll).to.deep.eq({ top: 0, left: 0 })
            })

            cy.get('#scroll-to-both').scrollTo('25px', '50px', { easing: 'linear' })
            readScroll('#scroll-to-both').then((scroll) => {
              expect(scroll).to.deep.eq({ top: 50, left: 25 })
            })
          },
        })
      })

      it('retries until element is scrollable', () => {
        byDriver({
          legacy: () => {
            let $container = cy.$$('#nonscroll-becomes-scrollable')

            expect($container.get(0).scrollTop).to.eq(0)
            expect($container.get(0).scrollLeft).to.eq(0)

            let retried = false

            cy.on('command:retry', _.after(2, () => {
              // Replacing the element with itself to ensure that .scrollTo() is requerying the DOM
              // as necessary
              $container.replaceWith($container[0].outerHTML)
              $container = cy.$$('#nonscroll-becomes-scrollable')

              $container.css('overflow', 'scroll')
              retried = true
            }))

            cy.get('#nonscroll-becomes-scrollable').scrollTo(500, 300).then(() => {
              expect(retried).to.be.true
              expect($container.get(0).scrollTop).to.eq(300)
              expect($container.get(0).scrollLeft).to.eq(500)
            })
          },
          experimental: () => {
            readScroll('#nonscroll-becomes-scrollable').then((scroll) => {
              expect(scroll).to.deep.eq({ top: 0, left: 0 })
            })

            // The agent retries .scrollTo() in the AUT, without the driver's command:retry events, so
            // the page makes the element scrollable once .scrollTo() has started waiting for it
            cy.get('#nonscroll-becomes-scrollable').evaluate(([container]) => {
              setTimeout(() => {
                const replacement = container.cloneNode(true)

                replacement.style.overflow = 'scroll'
                container.replaceWith(replacement)
              }, 500)
            })

            cy.get('#nonscroll-becomes-scrollable').scrollTo(500, 300)
            readScroll('#nonscroll-becomes-scrollable').then((scroll) => {
              expect(scroll).to.deep.eq({ top: 300, left: 500 })
            })
          },
        })
      })

      // https://github.com/cypress-io/cypress/issues/1924
      it('skips scrollability check', () => {
        cy.get('button:first').scrollTo('bottom', { ensureScrollable: false }).then(() => {
          cy.stub(Cypress.ensure, 'isScrollable')
          expect(Cypress.ensure.isScrollable).not.to.be.called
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

        return null
      })

      it('eventually passes the assertion', () => {
        byDriver({
          legacy: () => {
            cy.on('command:retry', _.after(2, () => {
              cy.$$('#scroll-into-view-horizontal').addClass('scrolled')
            }))
          },
          experimental: () => {
            cy.get('#scroll-into-view-horizontal').evaluate(([el]) => {
              setTimeout(() => el.classList.add('scrolled'), 500)
            })
          },
        })

        cy
        .get('#scroll-into-view-horizontal')
        .scrollTo('right')
        .should('have.class', 'scrolled').then(function () {
          const { lastLog } = this

          expect(lastLog.get('name')).to.eq('assert')
          expect(lastLog.get('state')).to.eq('passed')

          expect(lastLog.get('ended')).to.be.true
        })
      })

      it('waits until the subject is scrollable', () => {
        byDriver({
          legacy: () => {
            cy.stub(Cypress.ensure, 'isScrollable')
            .onFirstCall().throws(new Error())

            cy.on('command:retry', () => {
              // @ts-expect-error - TODO: add type definition for returns on isScrollable
              return Cypress.ensure.isScrollable.returns()
            })

            cy
            .get('#scroll-into-view-horizontal')
            .scrollTo('right').then(() => {
              expect(Cypress.ensure.isScrollable).to.be.calledTwice
            })
          },
          experimental: () => {
            // The scrollability check runs in the agent, out of reach of a stub, so the page
            // starts out not scrollable instead
            cy.get('#scroll-into-view-horizontal').evaluate(([el]) => {
              el.style.overflow = 'hidden'
              setTimeout(() => {
                el.style.overflow = 'auto'
              }, 500)
            })

            cy.get('#scroll-into-view-horizontal').scrollTo('right')
            readScroll('#scroll-into-view-horizontal').then((scroll) => {
              expect(scroll.left).to.be.gt(0)
            })
          },
        })
      })
    })

    describe('errors', {
      defaultCommandTimeout: 50,
    }, () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          this.lastLog = log
          this.logs.push(log)
        })

        return null
      })

      it('throws when subject isn\'t scrollable', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include('`cy.scrollTo()` failed because this element is not scrollable:')
          expect(err.message).to.include(`\`<button>button</button>\``)
          expect(err.message).to.include('Make sure you\'re targeting the correct element or use `{ensureScrollable: false}` to disable the scrollable check.')
          expect(err.docsUrl).to.eq('https://on.cypress.io/scrollto')

          done()
        })

        cy.get('button:first').scrollTo('bottom')
      })

      context('subject errors', () => {
        it('throws when not passed DOM element as subject', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollTo()` failed because it requires a DOM element or window.')
            expect(err.message).to.include('{foo: bar}')
            expect(err.message).to.include('> `cy.noop()`')

            done()
          })

          cy.noop({ foo: 'bar' }).scrollTo('250px')
        })

        it('throws if scrollable container is multiple elements', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollTo()` can only be used to scroll 1 element, you tried to scroll 2 elements.')
            expect(err.docsUrl).to.eq('https://on.cypress.io/scrollto')

            done()
          })

          cy.get('button').scrollTo('500px')
        })

        it('throws if subject disappears while waiting for scrollability', (done) => {
          byDriver({
            legacy: () => {
              cy.on('command:retry', () => cy.$$('#nonscroll-becomes-scrollable').remove())
            },
            experimental: () => {
              cy.get('#nonscroll-becomes-scrollable').evaluate(([el]) => {
                setTimeout(() => el.remove(), 20)
              })
            },
          })

          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollTo()` failed because the page updated')
            done()
          })

          cy.get('#nonscroll-becomes-scrollable').scrollTo(500, 300)
        })
      })

      context('argument errors', () => {
        it('throws if no args passed', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollTo()` must be called with a valid `position`. It can be a string, number or object.')
            expect(err.docsUrl).to.eq('https://on.cypress.io/scrollto')

            done()
          })

          // @ts-expect-error - testing invalid scenario
          cy.scrollTo()
        })

        it('throws if NaN', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollTo()` must be called with a valid `position`. It can be a string, number or object. Your position was: `25, NaN`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/scrollto')

            done()
          })

          cy.get('#scroll-to-both').scrollTo(25, 0 / 0)
        })

        it('throws if Infinity', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollTo()` must be called with a valid `position`. It can be a string, number or object. Your position was: `25, Infinity`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/scrollto')

            done()
          })

          cy.get('#scroll-to-both').scrollTo(25, 10 / 0)
        })

        it('throws if unrecognized position', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('Invalid position argument: `botom`. Position may only be topLeft, top, topRight, left, center, right, bottomLeft, bottom, bottomRight.')

            done()
          })

          cy.get('#scroll-to-both').scrollTo('botom')
        })
      })

      context('option errors', () => {
        it('throws if duration is not a number or valid string', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollTo()` must be called with a valid `duration`. Duration may be either a number (ms) or a string representing a number (ms). Your duration was: `foo`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/scrollto')

            done()
          })

          cy.get('#scroll-to-both').scrollTo('25px', { duration: 'foo' })
        })

        it('throws if unrecognized easing', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollTo()` must be called with a valid `easing`. Your easing was: `flower`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/scrollto')

            done()
          })

          // @ts-expect-error - testing invalid scenario
          cy.get('#scroll-to-both').scrollTo('25px', { easing: 'flower' })
        })

        it('throws if ensureScrollable is not a boolean', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollTo()` `ensureScrollable` option must be a boolean. You passed: `force`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/scrollto')

            done()
          })

          // @ts-expect-error - testing invalid scenario
          cy.get('button:first').scrollTo('bottom', { ensureScrollable: 'force' })
        })
      })
    })

    describe('.log', () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          this.lastLog = log

          return this.logs.push(log)
        })

        return null
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('#scroll-to-both').scrollTo(25, 0, { log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog.get('name'), 'log name').to.not.eq('scrollTo')
          expect(hiddenLog).to.be.undefined
        })
      })

      it('can send hidden log when protocol is enabled', function () {
        cy.state('isProtocolEnabled', true)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('#scroll-to-both').scrollTo(25, 0, { log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog.get('name'), 'log name').to.not.eq('scrollTo')

          expect(hiddenLog.get('name'), 'log name').to.eq('scrollTo')
          expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
          expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(1)
        })
      })

      it('logs out scrollTo', () => {
        cy.get('#scroll-to-both').scrollTo(25).then(function () {
          const { lastLog } = this

          expect(lastLog.get('name')).to.eq('scrollTo')
        })
      })

      it('passes in $el if child command', () => {
        byDriver({
          legacy: () => {
            cy.get('#scroll-to-both').scrollTo(25).then(function ($container) {
              const { lastLog } = this

              expect(lastLog.get('$el').get(0)).to.eq($container.get(0))
            })
          },
          experimental: () => {
            cy.get('#scroll-to-both').scrollTo(25).then(function ($container) {
              const { lastLog } = this

              // the log keeps the subject's locator as `remoteSubject` rather than an element in $el,
              // and chai refuses to compare locators, since equal ones can find different elements
              expect(lastLog.remoteSubject === $container).to.be.true
            })
          },
        })
      })

      it('passes undefined in $el if parent command', () => {
        cy.scrollTo(25).then(function () {
          const { lastLog } = this

          expect(lastLog.get('$el')).to.be.undefined
        })
      })

      it('logs duration options', () => {
        cy.get('#scroll-to-both').scrollTo(25, { duration: 1 }).then(function () {
          const { lastLog } = this

          expect(lastLog.get('message')).to.eq('25, 0, {duration: 1}')
        })
      })

      it('logs easing options', () => {
        cy.get('#scroll-to-both').scrollTo(25, { easing: 'linear' }).then(function () {
          const { lastLog } = this

          expect(lastLog.get('message')).to.eq('25, 0, {easing: linear}')
        })
      })

      it('snapshots immediately', () => {
        cy.get('#scroll-to-both').scrollTo(25, { duration: 1 }).then(function () {
          const { lastLog } = this

          expect(lastLog.get('snapshots').length).to.eq(1)

          expect(lastLog.get('snapshots')[0]).to.be.an('object')
        })
      })

      it('#consoleProps', () => {
        byDriver({
          legacy: () => {
            cy.get('#scroll-to-both').scrollTo(25, { duration: 1 }).then(function ($container) {
              const consoleProps = this.lastLog.invoke('consoleProps')

              expect(consoleProps.name).to.eq('scrollTo')
              expect(consoleProps.type).to.eq('command')
              expect(consoleProps.props.X).to.eq(25)
              expect(consoleProps.props.Y).to.eq(0)
              expect(consoleProps.props.Options).to.eq('{duration: 1}')

              expect(consoleProps.props['Scrolled Element']).to.eq($container.get(0))
            })
          },
          experimental: () => {
            cy.get('#scroll-to-both').scrollTo(25, { duration: 1 }).then(function () {
              const consoleProps = this.lastLog.invoke('consoleProps')

              expect(consoleProps.name).to.eq('scrollTo')
              expect(consoleProps.type).to.eq('command')
              expect(consoleProps.props.X).to.eq(25)
              expect(consoleProps.props.Y).to.eq(0)
              expect(consoleProps.props.Options).to.eq('{duration: 1}')

              expect(consoleProps.props['Scrolled Element']).to.eq('<div#scroll-to-both>')
            })
          },
        })
      })
    })
  })

  context('#scrollIntoView', () => {
    beforeEach(function () {
      byDriver({
        legacy: () => {
          this.win = cy.state('window')
          this.scrollVert = cy.$$('#scroll-into-view-vertical')
          this.scrollHoriz = cy.$$('#scroll-into-view-horizontal')
          this.scrollBoth = cy.$$('#scroll-into-view-both')

          // reset the scrollable containers back
          // to furthest left and top
          this.win.scrollTo(0, 0)

          this.scrollVert.scrollTop(0)
          this.scrollVert.scrollLeft(0)

          this.scrollHoriz.scrollTop(0)
          this.scrollHoriz.scrollLeft(0)

          this.scrollBoth.scrollTop(0)
          this.scrollBoth.scrollLeft(0)
        },
        experimental: () => {
          cy.evaluate(() => {
            window.scrollTo(0, 0)

            document.querySelectorAll('#scroll-into-view-vertical, #scroll-into-view-horizontal, #scroll-into-view-both').forEach((el) => {
              el.scrollTop = 0
              el.scrollLeft = 0
            })
          })
        },
      })
    })

    it('does not change the subject', () => {
      byDriver({
        legacy: () => {
          const div = cy.$$('#scroll-into-view-vertical div')

          cy.get('#scroll-into-view-vertical div').scrollIntoView().then(($div) => {
            expect($div.get(0)).to.eq(div.get(0))
          })
        },
        experimental: () => {
          cy.get('#scroll-into-view-vertical div').scrollIntoView().should('match', '#scroll-into-view-vertical div')
        },
      })
    })

    it('scrolls x axis of window to element', function () {
      byDriver({
        legacy: () => {
          expect(this.win.scrollY).to.eq(0)
          expect(this.win.scrollX).to.eq(0)

          cy.get('#scroll-into-view-win-horizontal div').scrollIntoView()

          cy.window().then((win) => {
            expect(win.scrollY).to.eq(0)
            expect(win.scrollX).not.to.eq(0)
          })
        },
        experimental: () => {
          readWindowScroll().then((win) => {
            expect(win.scrollY).to.eq(0)
            expect(win.scrollX).to.eq(0)
          })

          cy.get('#scroll-into-view-win-horizontal div').scrollIntoView()

          readWindowScroll().then((win) => {
            expect(win.scrollY).to.eq(0)
            expect(win.scrollX).not.to.eq(0)
          })
        },
      })
    })

    it('scrolls y axis of window to element', function () {
      byDriver({
        legacy: () => {
          expect(this.win.scrollY).to.eq(0)
          expect(this.win.scrollX).to.eq(0)

          cy.get('#scroll-into-view-win-vertical div').scrollIntoView()

          cy.window().then((win) => {
            expect(win.pageYOffset).not.to.eq(0)
            expect(Math.floor(win.pageXOffset)).closeTo(200, 2)
          })
        },
        experimental: () => {
          readWindowScroll().then((win) => {
            expect(win.scrollY).to.eq(0)
            expect(win.scrollX).to.eq(0)
          })

          cy.get('#scroll-into-view-win-vertical div').scrollIntoView()

          readWindowScroll().then((win) => {
            expect(win.pageYOffset).not.to.eq(0)
            expect(Math.floor(win.pageXOffset)).closeTo(200, 2)
          })
        },
      })
    })

    it('scrolls both axes of window to element', function () {
      byDriver({
        legacy: () => {
          expect(this.win.scrollY).to.eq(0)
          expect(this.win.scrollX).to.eq(0)

          cy.get('#scroll-into-view-win-both div').scrollIntoView()

          cy.window().then((win) => {
            expect(win.scrollY).not.to.eq(0)
            expect(win.scrollX).not.to.eq(0)
          })
        },
        experimental: () => {
          readWindowScroll().then((win) => {
            expect(win.scrollY).to.eq(0)
            expect(win.scrollX).to.eq(0)
          })

          cy.get('#scroll-into-view-win-both div').scrollIntoView()

          readWindowScroll().then((win) => {
            expect(win.scrollY).not.to.eq(0)
            expect(win.scrollX).not.to.eq(0)
          })
        },
      })
    })

    it('scrolls x axis of container to element', function () {
      expectScroll(() => this.scrollHoriz.get(0), '#scroll-into-view-horizontal', { top: 0, left: 0 })

      cy.get('#scroll-into-view-horizontal h5').scrollIntoView().then(function () {
        expectScroll(() => this.scrollHoriz.get(0), '#scroll-into-view-horizontal', { top: 0, left: 300 })
      })
    })

    it('scrolls y axis of container to element', function () {
      expectScroll(() => this.scrollVert.get(0), '#scroll-into-view-vertical', { top: 0, left: 0 })

      cy.get('#scroll-into-view-vertical h5').scrollIntoView().then(function () {
        expectScroll(() => this.scrollVert.get(0), '#scroll-into-view-vertical', { top: 300, left: 0 })
      })
    })

    it('scrolls both axes of container to element', function () {
      expectScroll(() => this.scrollBoth.get(0), '#scroll-into-view-both', { top: 0, left: 0 })

      cy.get('#scroll-into-view-both h5').scrollIntoView().then(function () {
        expectScroll(() => this.scrollBoth.get(0), '#scroll-into-view-both', { top: 300, left: 300 })
      })
    })

    describe('element at the end of a container with visible scrollbars', () => {
      beforeEach(function () {
        byDriver({
          legacy: () => {
            this.container = cy.$$('#scroll-into-view-visible-scrollbars').get(0)
            this.range = scrollRange(this.container)
          },
          experimental: () => {
            measureScrollRange('#scroll-into-view-visible-scrollbars').then((range) => {
              this.range = range
            })
          },
        })

        expectScroll(() => this.container, '#scroll-into-view-visible-scrollbars', { top: 0, left: 0 })
      })

      const expectFullyInView = (legacyEls: () => [HTMLElement, HTMLElement], selector: string) => {
        byDriver({
          legacy: () => {
            const [container, el] = legacyEls()
            const containerRect = container.getBoundingClientRect()
            const elRect = el.getBoundingClientRect()

            expect(elRect.bottom, 'element bottom').to.be.at.most(containerRect.top + container.clientTop + container.clientHeight)
            expect(elRect.right, 'element right').to.be.at.most(containerRect.left + container.clientLeft + container.clientWidth)
          },
          experimental: () => {
            cy.get(selector).evaluate(([el]) => {
              const container = el.closest('#scroll-into-view-visible-scrollbars')
              const containerRect = container.getBoundingClientRect()
              const elRect = el.getBoundingClientRect()

              return {
                bottom: elRect.bottom,
                right: elRect.right,
                visibleBottom: containerRect.top + container.clientTop + container.clientHeight,
                visibleRight: containerRect.left + container.clientLeft + container.clientWidth,
              }
            }).then(({ bottom, right, visibleBottom, visibleRight }) => {
              expect(bottom, 'element bottom').to.be.at.most(visibleBottom)
              expect(right, 'element right').to.be.at.most(visibleRight)
            })
          },
        })
      }

      it('scrolls an element smaller than the scrollbar fully into view', function () {
        cy.get('#end-small').scrollIntoView().then(function ($el) {
          expectScroll(() => this.container, '#scroll-into-view-visible-scrollbars', { top: this.range.y, left: this.range.x })
          expectFullyInView(() => [this.container, $el.get(0)], '#end-small')
        })
      })

      it('scrolls a larger element fully into view', function () {
        cy.get('#end-large').scrollIntoView().then(function ($el) {
          expectScroll(() => this.container, '#scroll-into-view-visible-scrollbars', { top: this.range.y, left: this.range.x })
          expectFullyInView(() => [this.container, $el.get(0)], '#end-large')
        })
      })
    })

    it('calls jQuery scroll to', () => {
      byDriver({
        legacy: () => {
          const scrollTo = cy.spy($.fn, 'scrollTo')

          cy.get('#scroll-into-view-both h5').scrollIntoView().then(() => {
            expect(scrollTo).to.be.called
          })
        },
        experimental: () => {
          cy.get('#scroll-into-view-both h5').scrollIntoView()
          readScroll('#scroll-into-view-both').then((scroll) => {
            expect(scroll).to.deep.eq({ top: 300, left: 300 })
          })
        },
      })
    })

    it('sets duration to 0 by default', () => {
      byDriver({
        legacy: () => {
          const scrollTo = cy.spy($.fn, 'scrollTo')

          cy.get('#scroll-into-view-both h5').scrollIntoView().then(() => {
            expect(scrollTo).to.be.calledWithMatch({}, { duration: 0 })
          })
        },
        experimental: () => {
          recordScrollLefts('#scroll-into-view-both')
          cy.get('#scroll-into-view-both h5').scrollIntoView()
          expectScrolledInstantly(300)
        },
      })
    })

    it('sets axis to correct x or y', () => {
      byDriver({
        legacy: () => {
          const scrollTo = cy.spy($.fn, 'scrollTo')

          cy.get('#scroll-into-view-both h5').scrollIntoView().then(() => {
            expect(scrollTo).to.be.calledWithMatch({}, { axis: 'xy' })
          })
        },
        experimental: () => {
          cy.get('#scroll-into-view-both h5').scrollIntoView()
          readScroll('#scroll-into-view-both').then((scroll) => {
            expect(scroll).to.deep.eq({ top: 300, left: 300 })
          })
        },
      })
    })

    it('scrolling resolves after a set duration', function () {
      byDriver({
        legacy: () => {
          expect(this.scrollBoth.get(0).scrollTop).to.eq(0)
          expect(this.scrollBoth.get(0).scrollLeft).to.eq(0)

          const scrollTo = cy.spy($.fn, 'scrollTo')

          cy.get('#scroll-into-view-both h5').scrollIntoView({ duration: 500 }).then(function () {
            expect(scrollTo).to.be.calledWithMatch({}, { duration: 500 })
            expect(this.scrollBoth.get(0).scrollLeft).to.eq(300)
            expect(this.scrollBoth.get(0).scrollTop).to.eq(300)
          })
        },
        experimental: () => {
          readScroll('#scroll-into-view-both').then((scroll) => {
            expect(scroll).to.deep.eq({ top: 0, left: 0 })
          })

          recordScrollLefts('#scroll-into-view-both')
          cy.get('#scroll-into-view-both h5').scrollIntoView({ duration: 500 })
          readScroll('#scroll-into-view-both').then((scroll) => {
            expect(scroll).to.deep.eq({ top: 300, left: 300 })
          })

          expectScrolledGradually(300)
        },
      })
    })

    it('animates for a duration given as a numeric string', () => {
      byDriver({
        legacy: () => {
          const animate = cy.spy($.fn, 'animate')

          cy.get('#scroll-into-view-both h5').scrollIntoView({ duration: '500' }).then(() => {
            expect(animate).to.be.calledWithMatch({}, { duration: 500 })
          })
        },
        experimental: () => {
          recordScrollLefts('#scroll-into-view-both')
          cy.get('#scroll-into-view-both h5').scrollIntoView({ duration: '500' })
          expectScrolledGradually(300)
        },
      })
    })

    it('scrolls instantly for a duration of \'0\'', () => {
      byDriver({
        legacy: () => {
          const animate = cy.spy($.fn, 'animate')

          cy.get('#scroll-into-view-both h5').scrollIntoView({ duration: '0' }).then(() => {
            expect(animate).to.be.calledWithMatch({}, { duration: 0 })
          })
        },
        experimental: () => {
          recordScrollLefts('#scroll-into-view-both')
          cy.get('#scroll-into-view-both h5').scrollIntoView({ duration: '0' })
          expectScrolledInstantly(300)
        },
      })
    })

    it('accepts offset object option', () => {
      byDriver({
        legacy: () => {
          const scrollTo = cy.spy($.fn, 'scrollTo')

          cy.get('#scroll-into-view-both h5').scrollIntoView({ offset: { left: 500, top: 200 } }).then(() => {
            expect(scrollTo.args[0][1].offset).to.deep.eq({ left: 500, top: 200 })
          })
        },
        experimental: () => {
          // Without the offset the container would stop at the h5, at 300px on both axes. The
          // offset carries it past that, as far as the container scrolls.
          cy.get('#scroll-into-view-both h5').scrollIntoView({ offset: { left: 500, top: 200 } })
          measureScrollRange('#scroll-into-view-both').then((range) => {
            readScroll('#scroll-into-view-both').then((scroll) => {
              expect(scroll).to.deep.eq({ top: range.y, left: range.x })
            })
          })
        },
      })
    })

    it('has easing set to swing by default', () => {
      byDriver({
        legacy: () => {
          const scrollTo = cy.spy($.fn, 'scrollTo')

          cy.get('#scroll-into-view-both h5').scrollIntoView().then(() => {
            expect(scrollTo.args[0][1].easing).to.eq('swing')
          })
        },
        experimental: () => {
          // NOTE: easing only shapes an animated scroll, and the default duration is 0, so the
          // default easing has no effect in the AUT to assert. The agent scrolls with its own
          // copy of jQuery, which the spec can't spy on.
        },
      })
    })

    it('scrolling resolves after easing', function () {
      byDriver({
        legacy: () => {
          expect(this.scrollBoth.get(0).scrollTop).to.eq(0)
          expect(this.scrollBoth.get(0).scrollLeft).to.eq(0)

          const scrollTo = cy.spy($.fn, 'scrollTo')

          cy.get('#scroll-into-view-both h5').scrollIntoView({ easing: 'linear' }).then(function () {
            expect(scrollTo).to.be.calledWithMatch({}, { easing: 'linear' })
            expect(this.scrollBoth.get(0).scrollTop).to.eq(300)
            expect(this.scrollBoth.get(0).scrollLeft).to.eq(300)
          })
        },
        experimental: () => {
          readScroll('#scroll-into-view-both').then((scroll) => {
            expect(scroll).to.deep.eq({ top: 0, left: 0 })
          })

          cy.get('#scroll-into-view-both h5').scrollIntoView({ easing: 'linear' })
          readScroll('#scroll-into-view-both').then((scroll) => {
            expect(scroll).to.deep.eq({ top: 300, left: 300 })
          })
        },
      })
    })

    describe('shadow dom', () => {
      beforeEach(() => {
        cy.visit('/fixtures/shadow-dom.html')
      })

      // https://github.com/cypress-io/cypress/issues/7986
      it('does not hang', () => {
        cy.get('.shadow-1', { includeShadowDom: true }).scrollIntoView()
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
              cy.$$('#scroll-into-view-win-vertical div').addClass('scrolled')
            }))
          },
          experimental: () => {
            cy.get('#scroll-into-view-win-vertical div').evaluate(([el]) => {
              setTimeout(() => el.classList.add('scrolled'), 500)
            })
          },
        })

        cy
        .contains('scroll into view vertical')
        .scrollIntoView()
        .should('have.class', 'scrolled').then(function () {
          const { lastLog } = this

          expect(lastLog.get('name')).to.eq('assert')
          expect(lastLog.get('state')).to.eq('passed')
          expect(lastLog.get('ended')).to.be.true
        })
      })
    })

    describe('errors', {
      defaultCommandTimeout: 50,
    }, () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          this.lastLog = log

          return this.logs.push(log)
        })

        return null
      })

      context('subject errors', () => {
        it('throws when not passed DOM element as subject', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollIntoView()` failed because it requires a DOM element.')
            expect(err.message).to.include('{foo: bar}')
            expect(err.message).to.include('> `cy.noop()`')

            done()
          })

          cy.noop({ foo: 'bar' }).scrollIntoView()
        })

        it('throws when passed window object as subject', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollIntoView()` failed because it requires a DOM element.')
            expect(err.message).to.include(isExperimentalDriver() ? '<window locator: window>' : '<window>')
            expect(err.message).to.include('> `cy.window()`')

            done()
          })

          cy.window().scrollIntoView()
        })

        it('throws when passed document object as subject', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollIntoView()` failed because it requires a DOM element.')
            expect(err.message).to.include(isExperimentalDriver() ? '<document locator: document>' : '<document>')
            expect(err.message).to.include('> `cy.document()`')

            done()
          })

          cy.document().scrollIntoView()
        })

        it('throws if scrollable container is multiple elements', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollIntoView()` can only be used to scroll to 1 element, you tried to scroll to 2 elements.')
            expect(err.docsUrl).to.include('https://on.cypress.io/scrollintoview')

            done()
          })

          cy.get('button').scrollIntoView()
        })
      })

      context('argument errors', () => {
        it('throws if arg passed as non-object', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollIntoView()` can only be called with an `options` object. Your argument was: `foo`')
            expect(err.docsUrl).to.eq('https://on.cypress.io/scrollintoview')

            done()
          })

          // @ts-expect-error - testing invalid scenario
          cy.get('#scroll-into-view-both h5').scrollIntoView('foo')
        })
      })

      context('option errors', () => {
        it('throws if duration is not a number or valid string', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollIntoView()` must be called with a valid `duration`. Duration may be either a number (ms) or a string representing a number (ms). Your duration was: `foo`')
            expect(err.docsUrl).to.include('https://on.cypress.io/scrollintoview')

            done()
          })

          cy.get('#scroll-into-view-both h5').scrollIntoView({ duration: 'foo' })
        })

        it('throws if unrecognized easing', (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.scrollIntoView()` must be called with a valid `easing`. Your easing was: `flower`')
            expect(err.docsUrl).to.include('https://on.cypress.io/scrollintoview')

            done()
          })

          // @ts-expect-error - testing invalid scenario
          cy.get('#scroll-into-view-both h5').scrollIntoView({ easing: 'flower' })
        })
      })
    })

    describe('.log', () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          this.lastLog = log

          return this.logs.push(log)
        })

        return null
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('#scroll-into-view-both h5').scrollIntoView({ log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog.get('name'), 'log name').to.not.eq('scrollIntoView')
          expect(hiddenLog).to.be.undefined
        })
      })

      it('can send hidden log when protocol is enabled', function () {
        cy.state('isProtocolEnabled', true)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('#scroll-into-view-both h5').scrollIntoView({ log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog.get('name'), 'log name').to.not.eq('scrollIntoView')

          expect(hiddenLog.get('name'), 'log name').to.eq('scrollIntoView')
          expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
          expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(1)
        })
      })

      it('logs out scrollIntoView', () => {
        cy.get('#scroll-into-view-both h5').scrollIntoView().then(function () {
          const { lastLog } = this

          expect(lastLog.get('name')).to.eq('scrollIntoView')
        })
      })

      it('passes in $el', () => {
        byDriver({
          legacy: () => {
            cy.get('#scroll-into-view-both h5').scrollIntoView().then(function ($container) {
              const { lastLog } = this

              expect(lastLog.get('$el').get(0)).to.eq($container.get(0))
            })
          },
          experimental: () => {
            cy.get('#scroll-into-view-both h5').scrollIntoView().then(function ($container) {
              const { lastLog } = this

              // the log keeps the subject's locator as `remoteSubject` rather than an element in $el,
              // and chai refuses to compare locators, since equal ones can find different elements
              expect(lastLog.remoteSubject === $container).to.be.true
            })
          },
        })
      })

      it('logs duration options', () => {
        cy.get('#scroll-into-view-both h5').scrollIntoView({ duration: '1' }).then(function () {
          const { lastLog } = this

          expect(lastLog.get('message')).to.eq('{duration: 1}')
        })
      })

      it('logs easing options', () => {
        cy.get('#scroll-into-view-both h5').scrollIntoView({ easing: 'linear' }).then(function () {
          const { lastLog } = this

          expect(lastLog.get('message')).to.eq('{easing: linear}')
        })
      })

      it('logs offset options', () => {
        cy.get('#scroll-into-view-both h5').scrollIntoView({ offset: { left: 500, top: 200 } }).then(function () {
          const { lastLog } = this

          expect(lastLog.get('message')).to.eq('{offset: {left: 500, top: 200}}')
        })
      })

      it('snapshots immediately', () => {
        cy.get('#scroll-into-view-both h5').scrollIntoView().then(function () {
          const { lastLog } = this

          expect(lastLog.get('snapshots').length).to.eq(1)
          expect(lastLog.get('snapshots')[0]).to.be.an('object')
        })
      })

      it('#consoleProps', () => {
        cy.get('#scroll-into-view-both h5').scrollIntoView().then(function ($container) {
          const consoleProps = this.lastLog.invoke('consoleProps')

          expect(consoleProps.name).to.eq('scrollIntoView')
          expect(consoleProps.type).to.eq('command')
          expect(consoleProps.props['Applied To']).to.eq(isExperimentalDriver() ? '<h5>' : $container.get(0))
          expect(consoleProps.props['Scrolled Element']).to.exist
        })
      })
    })
  })
})
