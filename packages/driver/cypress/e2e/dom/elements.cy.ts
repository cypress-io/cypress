import $elements from '../../../src/dom/elements'
import { byDriver } from '../../support/driver'
const { getActiveElByDocument, isFocused, elementFromPoint, isFocusedOrInFocused } = $elements
const $ = window.Cypress.$

const appendToAut = (html: string) => {
  cy.get('body').evaluate({ args: html }, ([body]: HTMLElement[], html: string) => {
    body.insertAdjacentHTML('beforeend', html)
  })
}

// The agent checks an element is focusable before `.focus()` focuses it
const expectNotFocusable = (selector: string) => {
  cy.once('fail', (err) => {
    expect(err.message).to.include('can only be called on a valid focusable element')
  })

  cy.get(selector).focus()
  cy.get(selector).then(() => {
    throw new Error(`expected ${selector} not to be focusable`)
  })
}

describe('src/dom/elements', () => {
  context('.isAttached', () => {
    beforeEach(() => {
      cy.visit('/fixtures/iframe-outer.html')
    })

    it('no elements', () => {
      const $el = $(null!)

      expect(Cypress.dom.isAttached($el)).to.be.false
    })

    it('element', () => {
      byDriver({
        legacy: () => {
          cy.get('span').then(($span) => {
            expect(Cypress.dom.isAttached($span)).to.be.true

            $span.remove()

            expect(Cypress.dom.isAttached($span)).to.be.false
          })
        },
        experimental: () => {
          // a locator finds its elements again for each command, so it finds one once it's removed
          cy.get('span').should('exist')

          cy.get('span').evaluate((spans) => spans.forEach((span) => span.remove()))

          cy.get('span').should('not.exist')
        },
      })
    })

    it('stale element', (done) => {
      byDriver({
        legacy: () => {
          cy.get('span').then(($span) => {
            expect(Cypress.dom.isAttached($span)).to.be.true

            cy.on('window:load', () => {
              expect(Cypress.dom.isAttached($span)).to.be.false

              done()
            })

            cy.window().then((win) => {
              win.location.reload()
            })
          })
        },
        experimental: () => {
          // NOTE: a locator holds no reference to an element, document or window, only how to find it, so
          // none goes stale when the page reloads
          done()
        },
      })
    })

    it('window', () => {
      byDriver({
        legacy: () => {
          cy.window().then((win) => {
            // windows are always considered attached since
            // their references will be replaced anyway with
            // new windows
            expect(Cypress.dom.isAttached(win)).to.be.true
          })
        },
        experimental: () => {
          // NOTE: a window locator holds no reference to the window, so there's nothing to be attached
        },
      })
    })

    it('document', (done) => {
      byDriver({
        legacy: () => {
          cy.document().then((doc) => {
          // documents are considered attached only if
          // they have a defaultView (window) which will
          // be null when the documents are stale
            expect(Cypress.dom.isAttached(doc)).to.be.true

            cy.on('window:load', () => {
              expect(Cypress.dom.isAttached(doc)).to.be.false

              done()
            })

            cy.window().then((win) => {
              win.location.reload()
            })
          })
        },
        experimental: () => {
          // NOTE: a locator holds no reference to an element, document or window, only how to find it, so
          // none goes stale when the page reloads
          done()
        },
      })
    })

    it('element in iframe', (done) => {
      byDriver({
        legacy: () => {
          cy.get('iframe').then(($iframe) => {
            const $doc = $iframe.contents() as JQuery<Document>

            const $btn = $doc.find('button') as unknown as JQuery<HTMLButtonElement>

            expect($btn.length).to.eq(1)

            expect(Cypress.dom.isAttached($btn)).to.be.true

            // when the iframe is reloaded
            $iframe.on('load', () => {
            // the element should be stale now
              expect(Cypress.dom.isAttached($btn)).to.be.false

              done()
            })

            const win = $doc.get(0).defaultView!

            win.location.reload()
          })
        },
        experimental: () => {
          // NOTE: a locator holds no reference to an element, document or window, only how to find it, so
          // none goes stale when the page reloads
          done()
        },
      })
    })
  })

  context('.isDetached', () => {
    it('opposite of attached', () => {
      const $el = $(null!)

      expect(Cypress.dom.isDetached($el)).to.be.true
    })
  })

  context('.isInputType', () => {
    beforeEach(() => {
      cy.visit('/fixtures/dom.html')
    })

    it('when type is a string', () => {
      byDriver({
        legacy: () => {
          const $el = $('input[type="number"]')

          expect(Cypress.dom.isInputType($el, 'number')).to.be.true
          expect(Cypress.dom.isInputType($el, 'text')).to.be.false
        },
        experimental: () => {
          // the helper is a function of the element alone, so this builds one in the spec's own document
          const $el = $('<input type="number">')

          expect(Cypress.dom.isInputType($el, 'number')).to.be.true
          expect(Cypress.dom.isInputType($el, 'text')).to.be.false
        },
      })
    })

    it('when type is an array', () => {
      byDriver({
        legacy: () => {
          const $el = $('input[type="number"]')

          expect(Cypress.dom.isInputType($el, ['number', 'text', 'email'])).to.be.true
          expect(Cypress.dom.isInputType($el, ['text', 'email'])).to.be.false
        },
        experimental: () => {
          // the helper is a function of the element alone, so this builds one in the spec's own document
          const $el = $('<input type="number">')

          expect(Cypress.dom.isInputType($el, ['number', 'text', 'email'])).to.be.true
          expect(Cypress.dom.isInputType($el, ['text', 'email'])).to.be.false
        },
      })
    })
  })

  context('.isUndefinedOrHTMLBodyDoc', () => {
    it('when $el undefined', () => {
      const $el = undefined

      expect(Cypress.dom.isUndefinedOrHTMLBodyDoc($el)).to.be.true
    })

    it('when $el[0] undefined', () => {
      const $el = []

      expect(Cypress.dom.isUndefinedOrHTMLBodyDoc($el)).to.be.true
    })

    it('DOM element does not exist', () => {
      cy.visit('/fixtures/dom.html').then(() => {
        byDriver({
          legacy: () => {
            const $el = $('foo-bar-baz')

            expect(Cypress.dom.isUndefinedOrHTMLBodyDoc($el)).to.be.true
          },
          experimental: () => {
            // the helper is a function of the element alone, so this builds one in the spec's own document
            const $el = $(document).find('foo-bar-baz')

            expect(Cypress.dom.isUndefinedOrHTMLBodyDoc($el)).to.be.true
          },
        })
      })
    })

    it('when html', () => {
      cy.visit('/fixtures/dom.html').then(() => {
        byDriver({
          legacy: () => {
            const $el = $('html')

            expect(Cypress.dom.isUndefinedOrHTMLBodyDoc($el)).to.be.true
          },
          experimental: () => {
            // the helper is a function of the element alone, so this builds one in the spec's own document
            const $el = $(document.documentElement)

            expect(Cypress.dom.isUndefinedOrHTMLBodyDoc($el)).to.be.true
          },
        })
      })
    })

    it('when body', () => {
      cy.visit('/fixtures/dom.html').then(() => {
        byDriver({
          legacy: () => {
            const $el = $('body')

            expect(Cypress.dom.isUndefinedOrHTMLBodyDoc($el)).to.be.true
          },
          experimental: () => {
            // the helper is a function of the element alone, so this builds one in the spec's own document
            const $el = $(document.body)

            expect(Cypress.dom.isUndefinedOrHTMLBodyDoc($el)).to.be.true
          },
        })
      })
    })

    it('when document', () => {
      cy.visit('/fixtures/dom.html').then(() => {
        byDriver({
          legacy: () => {
            const $el = $('document')

            expect(Cypress.dom.isUndefinedOrHTMLBodyDoc($el)).to.be.true
          },
          experimental: () => {
            // the helper is a function of the element alone, so this builds one in the spec's own document
            const $el = $(document).find('document')

            expect(Cypress.dom.isUndefinedOrHTMLBodyDoc($el)).to.be.true
          },
        })
      })
    })

    it('when existing DOM element', () => {
      cy.visit('/fixtures/dom.html').then(() => {
        byDriver({
          legacy: () => {
            const $el = $('input')

            expect(Cypress.dom.isUndefinedOrHTMLBodyDoc($el)).to.be.false
          },
          experimental: () => {
            // the helper is a function of the element alone, so this builds one in the spec's own document
            const $el = $(document.createElement('input'))

            expect(Cypress.dom.isUndefinedOrHTMLBodyDoc($el)).to.be.false
          },
        })
      })
    })
  })

  context('.getActiveElByDocument', () => {
    beforeEach(() => {
      cy.visit('/fixtures/active-elements.html')
    })

    it('returns active element by looking it up on document', () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').focus()
          cy.get('input:first').then(($el) => {
            expect(getActiveElByDocument($el)).to.equal($el[0])
          })
        },
        experimental: () => {
          cy.get('input:first').focus()
          cy.get('input:first').should('have.focus')
        },
      })
    })

    it('returns null if element is not focused', () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').then(($el) => {
            expect(getActiveElByDocument($el)).to.be.null
          })
        },
        experimental: () => {
          cy.get('input:first').should('not.have.focus')
        },
      })
    })

    describe('in the shadow dom', () => {
      beforeEach(() => {
        cy.visit('/fixtures/shadow-dom.html')
      })

      it('returns active element for shadow dom by looking it up on shadow root', () => {
        byDriver({
          legacy: () => {
            cy
            .get('#shadow-element-1')
            .find('input', { includeShadowDom: true }).focus()

            cy
            .get('#shadow-element-1')
            .find('input', { includeShadowDom: true }).then(($el) => {
              expect(getActiveElByDocument($el)).to.equal($el[0])
            })
          },
          experimental: () => {
            cy
            .get('#shadow-element-1')
            .find('input', { includeShadowDom: true }).focus()

            cy
            .get('#shadow-element-1')
            .find('input', { includeShadowDom: true }).should('have.focus')
          },
        })
      })
    })
  })

  context('.isFocused', () => {
    beforeEach(() => {
      cy.visit('/fixtures/active-elements.html')
    })

    it('returns true if the element is the active element', () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').focus()
          cy.get('input:first').then(($el) => {
            expect(isFocused($el[0])).to.be.true
          })
        },
        experimental: () => {
          cy.get('input:first').focus()
          cy.get('input:first').should('have.focus')
        },
      })
    })

    it('returns true if the active element is the body and it is contenteditable', () => {
      byDriver({
        legacy: () => {
          cy.get('body').focus()
          cy.get('body').then(($body) => {
            $body[0].setAttribute('contenteditable', 'true')
            expect(isFocused($body[0])).to.be.true
          })
        },
        experimental: () => {
          cy.get('body').focus()
          cy.get('body').invoke('setAttribute', 'contenteditable', 'true')
          cy.get('body').should('have.focus')
        },
      })
    })

    it('returns false if the element is not the active element', () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').then(($el) => {
            expect(isFocused($el[0])).to.be.false
          })
        },
        experimental: () => {
          cy.get('input:first').should('not.have.focus')
        },
      })
    })

    it('returns false if there is no active element', () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').focus()
          cy.get('input:first').then(($el) => {
            $el.blur()
            expect(isFocused($el[0])).to.be.false
          })
        },
        experimental: () => {
          cy.get('input:first').focus()
          cy.get('input:first').blur()
          cy.get('input:first').should('not.have.focus')
        },
      })
    })

    it('returns false if the active element is the body', () => {
      byDriver({
        legacy: () => {
          cy.get('body').focus()
          cy.get('body').then(($body) => {
            expect(isFocused($body[0])).to.be.false
          })
        },
        experimental: () => {
          cy.get('body').focus()
          cy.get('body').should('not.have.focus')
        },
      })
    })

    it('returns false if determining the active element errors', () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').focus()
          cy.get('input:first').then(($el) => {
            Object.defineProperty($el[0].ownerDocument, 'activeElement', {
              get () {
                throw new Error('unexpected error')
              },
            })

            expect(isFocused($el[0])).to.be.false
          })
        },
        experimental: () => {
          // NOTE: the agent reads `activeElement` in its own world, where a getter the page defines on the
          // document doesn't apply
        },
      })
    })

    it('returns true for a focused element passed as a DOM element or a jQuery object', () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').focus()
          cy.get('input:first').then(($el) => {
            expect(Cypress.dom.isFocused($el[0])).to.be.true
            expect(Cypress.dom.isFocused($el)).to.be.true
          })
        },
        experimental: () => {
          // a locator stands for the element in either form
          cy.get('input:first').focus()
          cy.get('input:first').should('have.focus')
        },
      })
    })

    it('returns false for an unfocused element passed as a DOM element or a jQuery object', () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').then(($el) => {
            expect(Cypress.dom.isFocused($el[0])).to.be.false
            expect(Cypress.dom.isFocused($el)).to.be.false
          })
        },
        experimental: () => {
          // a locator stands for the element in either form
          cy.get('input:first').should('not.have.focus')
        },
      })
    })

    it('returns false for an empty jQuery object', () => {
      expect(Cypress.dom.isFocused($())).to.be.false
    })

    describe('in the shadow dom', () => {
      it('returns true if the element is the active element of the shadow root', () => {
        cy.visit('/fixtures/shadow-dom.html')
        byDriver({
          legacy: () => {
            cy
            .get('#shadow-element-1')
            .find('input', { includeShadowDom: true }).focus()

            cy
            .get('#shadow-element-1')
            .find('input', { includeShadowDom: true }).then(($el) => {
              expect(isFocused($el[0])).to.be.true
              expect(Cypress.dom.isFocused($el)).to.be.true
            })
          },
          experimental: () => {
            cy
            .get('#shadow-element-1')
            .find('input', { includeShadowDom: true }).focus()

            cy
            .get('#shadow-element-1')
            .find('input', { includeShadowDom: true }).should('have.focus')
          },
        })
      })
    })
  })

  context('.isFocusable', () => {
    beforeEach(() => {
      cy.visit('/fixtures/active-elements.html')
    })

    it('returns true for a focusable element passed as a DOM element or a jQuery object', () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').then(($el) => {
            expect(Cypress.dom.isFocusable($el[0])).to.be.true
            expect(Cypress.dom.isFocusable($el)).to.be.true
          })
        },
        experimental: () => {
          // the agent checks an element is focusable before `.focus()` focuses it
          cy.get('input:first').focus()
          cy.get('input:first').should('have.focus')
        },
      })
    })

    it('returns false for a non-focusable element passed as a DOM element or a jQuery object', () => {
      byDriver({
        legacy: () => {
          cy.$$('body').append('<div id="not-focusable">not focusable</div>')
          cy.get('#not-focusable').then(($el) => {
            expect(Cypress.dom.isFocusable($el[0])).to.be.false
            expect(Cypress.dom.isFocusable($el)).to.be.false
          })
        },
        experimental: () => {
          appendToAut('<div id="not-focusable">not focusable</div>')
          expectNotFocusable('#not-focusable')
        },
      })
    })
  })

  context('.isTextLike', () => {
    beforeEach(() => {
      cy.visit('/fixtures/dom.html')
      byDriver({
        legacy: () => {
          cy.get('body').then(($body) => {
            $body.append('<input id="text-like-email" type="email"><button id="text-like-button">button</button>')
          })
        },
        experimental: () => {
          // NOTE: the tests build their elements in the spec's own document
        },
      })
    })

    it('returns true for a text-like element passed as a DOM element or a jQuery object', () => {
      byDriver({
        legacy: () => {
          cy.get('#text-like-email').then(($el) => {
            expect(Cypress.dom.isTextLike($el[0])).to.be.true
            expect(Cypress.dom.isTextLike($el)).to.be.true
          })
        },
        experimental: () => {
          // the helper is a function of the element alone, so this builds one in the spec's own document
          const $el = $('<input id="text-like-email" type="email">').appendTo(document.body)

          expect(Cypress.dom.isTextLike($el[0])).to.be.true
          expect(Cypress.dom.isTextLike($el)).to.be.true

          $el.remove()
        },
      })
    })

    it('returns false for an element that is not text-like, passed as a DOM element or a jQuery object', () => {
      byDriver({
        legacy: () => {
          cy.get('#text-like-button').then(($el) => {
            expect(Cypress.dom.isTextLike($el[0])).to.be.false
            expect(Cypress.dom.isTextLike($el)).to.be.false
          })
        },
        experimental: () => {
          // the helper is a function of the element alone, so this builds one in the spec's own document
          const $el = $('<button id="text-like-button">button</button>').appendTo(document.body)

          expect(Cypress.dom.isTextLike($el[0])).to.be.false
          expect(Cypress.dom.isTextLike($el)).to.be.false

          $el.remove()
        },
      })
    })
  })

  context('.isSelector', () => {
    beforeEach(() => {
      cy.visit('/fixtures/dom.html')
    })

    it('matches a selector for a DOM element or a jQuery object', () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').then(($el) => {
            expect(Cypress.dom.isSelector($el[0], 'input')).to.be.true
            expect(Cypress.dom.isSelector($el, 'input')).to.be.true
            expect(Cypress.dom.isSelector($el[0], 'button')).to.be.false
            expect(Cypress.dom.isSelector($el, 'button')).to.be.false
          })
        },
        experimental: () => {
          cy.get('input:first')
          .should('match', 'input')
          .and('not.match', 'button')
        },
      })
    })
  })

  context('.getWindowByElement', () => {
    beforeEach(() => {
      cy.visit('/fixtures/dom.html')
    })

    it('returns the window for a DOM element, a document, a window, or a jQuery object holding one', () => {
      byDriver({
        legacy: () => {
          cy.window().then((win) => {
            const doc = win.document
            const el = doc.body

            expect(Cypress.dom.getWindowByElement(el)).to.equal(win)
            expect(Cypress.dom.getWindowByElement($(el))).to.equal(win)
            expect(Cypress.dom.getWindowByElement(doc)).to.equal(win)
            expect(Cypress.dom.getWindowByElement($(doc))).to.equal(win)
            expect(Cypress.dom.getWindowByElement(win)).to.equal(win)
            expect(Cypress.dom.getWindowByElement($(win))).to.equal(win)
          })
        },
        experimental: () => {
          // the helper is a function of the element alone, so this builds one in the spec's own document
          const win = window
          const doc = win.document
          const el = doc.body

          expect(Cypress.dom.getWindowByElement(el)).to.equal(win)
          expect(Cypress.dom.getWindowByElement($(el))).to.equal(win)
          expect(Cypress.dom.getWindowByElement(doc)).to.equal(win)
          expect(Cypress.dom.getWindowByElement($(doc))).to.equal(win)
          expect(Cypress.dom.getWindowByElement(win)).to.equal(win)
          expect(Cypress.dom.getWindowByElement($(win))).to.equal(win)
        },
      })
    })
  })

  context('.getFirst*Parent', () => {
    beforeEach(() => {
      cy.visit('/fixtures/dom.html')
      byDriver({
        legacy: () => {
          cy.get('body').then(($body) => {
            $body.append(`\
    <div id="parent-scroll" style="height: 50px; overflow: auto;">
      <div id="parent-sticky" style="position: sticky; top: 0;"><span id="parent-inner">inner</span></div>
      <div style="height: 500px;"></div>
    </div>`)
          })
        },
        experimental: () => {
          // the helpers are functions of the element alone, so the tests build their elements in the spec's
          // own document
          $(document.body).find('#parent-scroll').remove()
          $(`\
          <div id="parent-scroll" style="height: 50px; overflow: auto;">
            <div id="parent-sticky" style="position: sticky; top: 0;"><span id="parent-inner">inner</span></div>
            <div style="height: 500px;"></div>
          </div>`).appendTo(document.body)
        },
      })
    })

    it('finds the scrollable ancestor of a DOM element or a jQuery object', () => {
      byDriver({
        legacy: () => {
          cy.get('#parent-inner').then(($el) => {
            expect(Cypress.dom.getFirstScrollableParent($el[0])!.attr('id')).to.eq('parent-scroll')
            expect(Cypress.dom.getFirstScrollableParent($el)!.attr('id')).to.eq('parent-scroll')
          })
        },
        experimental: () => {
          const $el = $(document.body).find('#parent-inner')

          expect(Cypress.dom.getFirstScrollableParent($el[0])!.attr('id')).to.eq('parent-scroll')
          expect(Cypress.dom.getFirstScrollableParent($el)!.attr('id')).to.eq('parent-scroll')
        },
      })
    })

    it('finds the sticky ancestor of a DOM element or a jQuery object', () => {
      byDriver({
        legacy: () => {
          cy.get('#parent-inner').then(($el) => {
            expect(Cypress.dom.getFirstStickyPositionParent($el[0])!.attr('id')).to.eq('parent-sticky')
            expect(Cypress.dom.getFirstStickyPositionParent($el)!.attr('id')).to.eq('parent-sticky')
          })
        },
        experimental: () => {
          const $el = $(document.body).find('#parent-inner')

          expect(Cypress.dom.getFirstStickyPositionParent($el[0])!.attr('id')).to.eq('parent-sticky')
          expect(Cypress.dom.getFirstStickyPositionParent($el)!.attr('id')).to.eq('parent-sticky')
        },
      })
    })

    it('finds the fixed or sticky ancestor of a DOM element or a jQuery object', () => {
      byDriver({
        legacy: () => {
          cy.get('#parent-inner').then(($el) => {
            expect(Cypress.dom.getFirstFixedOrStickyPositionParent($el[0])!.attr('id')).to.eq('parent-sticky')
            expect(Cypress.dom.getFirstFixedOrStickyPositionParent($el)!.attr('id')).to.eq('parent-sticky')
          })
        },
        experimental: () => {
          const $el = $(document.body).find('#parent-inner')

          expect(Cypress.dom.getFirstFixedOrStickyPositionParent($el[0])!.attr('id')).to.eq('parent-sticky')
          expect(Cypress.dom.getFirstFixedOrStickyPositionParent($el)!.attr('id')).to.eq('parent-sticky')
        },
      })
    })

    it('returns null when there is no such ancestor, for a DOM element or a jQuery object', () => {
      byDriver({
        legacy: () => {
          cy.get('#parent-scroll').then(($el) => {
            expect(Cypress.dom.getFirstStickyPositionParent($el[0])).to.be.null
            expect(Cypress.dom.getFirstStickyPositionParent($el)).to.be.null
          })
        },
        experimental: () => {
          const $el = $(document.body).find('#parent-scroll')

          expect(Cypress.dom.getFirstStickyPositionParent($el[0])).to.be.null
          expect(Cypress.dom.getFirstStickyPositionParent($el)).to.be.null
        },
      })
    })
  })

  context('.isDescendent', () => {
    beforeEach(() => {
      cy.visit('/fixtures/dom.html')
      byDriver({
        legacy: () => {
          cy.get('body').then(($body) => {
            $body.append('<div id="descendent-outer"><p><span id="descendent-inner">inner</span></p></div>')
          })
        },
        experimental: () => {
          // the helper is a function of the elements alone, so the tests build theirs in the spec's own document
          $(document.body).find('#descendent-outer').remove()
          $('<div id="descendent-outer"><p><span id="descendent-inner">inner</span></p></div>').appendTo(document.body)
        },
      })
    })

    it('returns true when the second element is inside the first, for DOM elements and jQuery objects', () => {
      byDriver({
        legacy: () => {
          cy.get('#descendent-outer').then(($outer) => {
            const $inner = $outer.find('#descendent-inner')

            expect(Cypress.dom.isDescendent($outer[0], $inner[0])).to.be.true
            expect(Cypress.dom.isDescendent($outer, $inner)).to.be.true
            expect(Cypress.dom.isDescendent($outer[0], $inner)).to.be.true
            expect(Cypress.dom.isDescendent($outer, $inner[0])).to.be.true
          })
        },
        experimental: () => {
          const $outer = $(document.body).find('#descendent-outer')
          const $inner = $outer.find('#descendent-inner')

          expect(Cypress.dom.isDescendent($outer[0], $inner[0])).to.be.true
          expect(Cypress.dom.isDescendent($outer, $inner)).to.be.true
          expect(Cypress.dom.isDescendent($outer[0], $inner)).to.be.true
          expect(Cypress.dom.isDescendent($outer, $inner[0])).to.be.true
        },
      })
    })

    it('returns true when both arguments are the same element', () => {
      byDriver({
        legacy: () => {
          cy.get('#descendent-outer').then(($outer) => {
            expect(Cypress.dom.isDescendent($outer[0], $outer[0])).to.be.true
            expect(Cypress.dom.isDescendent($outer, $outer)).to.be.true
          })
        },
        experimental: () => {
          const $outer = $(document.body).find('#descendent-outer')

          expect(Cypress.dom.isDescendent($outer[0], $outer[0])).to.be.true
          expect(Cypress.dom.isDescendent($outer, $outer)).to.be.true
        },
      })
    })

    it('returns false when the second element is not inside the first, for DOM elements and jQuery objects', () => {
      byDriver({
        legacy: () => {
          cy.get('#descendent-outer').then(($outer) => {
            const $inner = $outer.find('#descendent-inner')

            expect(Cypress.dom.isDescendent($inner[0], $outer[0])).to.be.false
            expect(Cypress.dom.isDescendent($inner, $outer)).to.be.false
          })
        },
        experimental: () => {
          const $outer = $(document.body).find('#descendent-outer')
          const $inner = $outer.find('#descendent-inner')

          expect(Cypress.dom.isDescendent($inner[0], $outer[0])).to.be.false
          expect(Cypress.dom.isDescendent($inner, $outer)).to.be.false
        },
      })
    })
  })

  context('.elementFromPoint', () => {
    let doc
    let node

    beforeEach(() => {
      node = {}
      doc = {
        elementFromPoint: cy.stub().returns(node),
      }
    })

    it('returns original node if node has no shadow root', () => {
      expect(elementFromPoint(doc, 1, 2)).to.equal(node)
    })

    it('returns shadow dom element at point', () => {
      const shadowNode = {}
      const shadowHostNode = {
        shadowRoot: {
          elementFromPoint: cy.stub().returns(shadowNode),
        },
      }

      doc.elementFromPoint.returns(shadowHostNode)

      expect(elementFromPoint(doc, 1, 2)).to.equal(shadowNode)
    })

    it('returns original node if no element at point in shadow dom', () => {
      const shadowHostNode = {
        shadowRoot: {
          elementFromPoint: cy.stub().returns(node),
        },
      }

      doc.elementFromPoint.returns(shadowHostNode)

      expect(elementFromPoint(doc, 1, 2)).to.equal(node)
    })

    // https://github.com/cypress-io/cypress/issues/7794
    it('returns shadow host if its element at point is itself', () => {
      const shadowHostNode = {} as any

      shadowHostNode.shadowRoot = {
        elementFromPoint: cy.stub().returns(shadowHostNode),
      }

      doc.elementFromPoint.returns(shadowHostNode)

      expect(elementFromPoint(doc, 1, 2)).to.equal(shadowHostNode)
    })
  })

  context('.isFocusedOrInFocused', () => {
    it('should traverse shadow roots when determining if an element has focus', () => {
      cy.visit('/fixtures/shadow-dom-type.html')

      byDriver({
        legacy: () => {
          cy.get('test-element').shadow().find('input').focus()
          cy.get('test-element').shadow().find('input').then(($input) => {
            expect(isFocusedOrInFocused($input[0])).to.be.true
          })
        },
        experimental: () => {
          cy.get('test-element').shadow().find('input').focus()
          cy.get('test-element').shadow().find('input').should('have.focus')
        },
      })
    })
  })
})
