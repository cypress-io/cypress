import $coordinates from '../../../src/dom/coordinates'
import $elements from '../../../src/dom/elements'
import { byDriver } from '../../support/driver'
import { attachMouseClickListeners } from '../../support/utils'

const { $ } = Cypress

const BUTTON = '<button style=\'position: absolute; top: 25px; left: 50px; width: 100px; line-height: 50px; padding: 10px; margin: 10px; border: 10px solid black\'>foo</button>'

// Under the experimental driver `getElementCoordinatesByPosition()` runs in the agent, which clicks
// at the coordinates it gives, so the click's event reports them
const expectCoordsByPosition = (legacy: () => { x: number, y: number }, position: Cypress.PositionType | undefined, { x, y }: { x: number, y: number }) => {
  byDriver({
    legacy: () => {
      const obj = legacy()

      expect(obj.x).to.eq(x)
      expect(obj.y).to.eq(y)
    },
    experimental: () => {
      attachMouseClickListeners({ button: '#coords-button' })

      cy.get('#coords-button').click(position ?? 'center', { scrollBehavior: false })
      cy.get('@button:click').should('be.calledWithMatch', { clientX: x, clientY: y })
    },
  })
}

describe('src/dom/coordinates', () => {
  beforeEach(function () {
    byDriver({
      legacy: () => {
        cy.visit('/fixtures/generic.html').then(() => {
          this.$button = $('<button style=\'position: absolute; top: 25px; left: 50px; width: 100px; line-height: 50px; padding: 10px; margin: 10px; border: 10px solid black\'>foo</button>')
          .appendTo(cy.$$('body'))
        })
      },
      experimental: () => {
        cy.visit('/fixtures/generic.html')

        cy.get('body').evaluate({ args: BUTTON }, ([body]: HTMLElement[], html: string) => {
          body.insertAdjacentHTML('beforeend', html)
          body.lastElementChild!.id = 'coords-button'
        })

        cy.then(() => {
          // the AUT's button can't be stubbed from the test, so the tests that stub its rects and the
          // window's scroll position run against the same button in the spec's own document
          $(document.body).find('[data-coords-button]').remove()
          this.$button = $(BUTTON).attr('data-coords-button', '').appendTo(document.body)
        })
      },
    })
  })

  // this is necessary so that document.elementFromPoint
  // does not miss elements
  context('.getElementPositioning', () => {
    it('returns the leftCenter and topCenter normalized', function () {
      const win = Cypress.dom.getWindowByElement(this.$button.get(0))

      const scrollY = Object.getOwnPropertyDescriptor(win, 'scrollY')!
      const scrollX = Object.getOwnPropertyDescriptor(win, 'scrollX')!

      Object.defineProperty(win, 'scrollY', {
        value: 10,
      })

      Object.defineProperty(win, 'scrollX', {
        value: 20,
      })

      cy.stub(this.$button.get(0), 'getClientRects').returns([{
        top: 100.9,
        left: 60.9,
        width: 50,
        height: 40,
      }])

      const { fromElViewport, fromElWindow } = Cypress.dom.getElementPositioning(this.$button)

      expect(fromElViewport.topCenter).to.eq(120)
      expect(fromElViewport.leftCenter).to.eq(85)

      expect(fromElWindow.topCenter).to.eq(130)
      expect(fromElWindow.leftCenter).to.eq(105)

      Object.defineProperty(win, 'scrollY', scrollY)
      Object.defineProperty(win, 'scrollX', scrollX)
    })

    it('accepts a native element as an argument', function () {
      const setupGlobalOverrides = () => {
        const win = Cypress.dom.getWindowByElement(this.$button.get(0))

        const scrollY = Object.getOwnPropertyDescriptor(win, 'scrollY')!
        const scrollX = Object.getOwnPropertyDescriptor(win, 'scrollX')!

        Object.defineProperty(win, 'scrollY', {
          value: 10,
        })

        Object.defineProperty(win, 'scrollX', {
          value: 20,
        })

        return () => {
          Object.defineProperty(win, 'scrollY', scrollY)
          Object.defineProperty(win, 'scrollX', scrollX)
        }
      }

      const teardownGlobalOverrides = setupGlobalOverrides()

      try {
        cy.stub(this.$button.get(0), 'getClientRects').returns([{
          top: 10,
          left: 10,
          width: 100,
          height: 100,
        }])

        const { fromElViewport } = Cypress.dom.getElementPositioning(this.$button.get(0))

        expect(fromElViewport.top).to.eq(10)
        expect(fromElViewport.left).to.eq(10)
      } finally {
        teardownGlobalOverrides()
      }
    })
  })

  context('.getCoordsByPosition', () => {
    it('rounds down x and y values to object', () => {
      expect(Cypress.dom.getCoordsByPosition(5.96, 7.68)).to.deep.eq({ x: 5, y: 7 })
    })
  })

  context('.getElementAtPointFromViewport', () => {
    it('returns same element based on x/y coords', function () {
      byDriver({
        legacy: () => {
          expect(Cypress.dom.getElementAtPointFromViewport(cy.state('document'), 100, 60)).to.eq(this.$button.get(0))
        },
        experimental: () => {
          // the agent checks the element at the point a click targets is the subject or inside it
          attachMouseClickListeners({ button: '#coords-button' })

          cy.get('html').click(100, 60, { scrollBehavior: false })
          cy.get('@button:click').should('be.called')
        },
      })
    })

    it('does not return if element is hidden', function () {
      byDriver({
        legacy: () => {
          this.$button.hide()

          expect(Cypress.dom.getElementAtPointFromViewport(cy.state('document'), 100, 60)).not.to.eq(this.$button.get(0))
        },
        experimental: () => {
          attachMouseClickListeners({ button: '#coords-button', body: 'body' })

          cy.get('#coords-button').evaluate(([button]) => {
            button.style.display = 'none'
          })

          cy.get('html').click(100, 60, { scrollBehavior: false })
          cy.get('@body:click').should('be.called')
          cy.get('@button:click').should('not.be.called')
        },
      })
    })

    it('returns null if no element was found', function () {
      byDriver({
        legacy: () => {
          expect(Cypress.dom.getElementAtPointFromViewport(cy.state('document'), 1e9, 1e9)).to.be.null
        },
        experimental: () => {
          // NOTE: a click can't target a point outside the viewport, so nothing asks the agent for the element at one
        },
      })
    })
  })

  context('.getElementCoordinatesByPosition', () => {
    beforeEach(function () {
      this.fromElWindowPos = (pos) => {
        return Cypress.dom.getElementCoordinatesByPosition(this.$button, pos)
        .fromElWindow
      }
    })

    describe('topLeft', () => {
      it('returns top left x/y including padding + border', function () {
        // padding is added to the line-height but width includes the padding
        expectCoordsByPosition(() => this.fromElWindowPos('topLeft'), 'topLeft', { x: 60, y: 35 })
      })
    })

    describe('top', () => {
      it('returns top center x/y including padding + border', function () {
        // padding is added to the line-height but width includes the padding
        expectCoordsByPosition(() => this.fromElWindowPos('top'), 'top', { x: 110, y: 35 })
      })
    })

    describe('topRight', () => {
      it('returns top right x/y including padding + border', function () {
        // padding is added to the line-height but width includes the padding
        expectCoordsByPosition(() => this.fromElWindowPos('topRight'), 'topRight', { x: 159, y: 35 })
      })
    })

    describe('left', () => {
      it('returns center left x/y including padding + border', function () {
        // padding is added to the line-height but width includes the padding
        expectCoordsByPosition(() => this.fromElWindowPos('left'), 'left', { x: 60, y: 80 })
      })
    })

    describe('center', () => {
      it('returns center x/y including padding + border', function () {
        // padding is added to the line-height but width includes the padding
        expectCoordsByPosition(() => this.fromElWindowPos(), undefined, { x: 110, y: 80 })
      })

      it('returns width / height factoring in rotation transforms', function () {
        // normally our outerWidth is 100 and outerHeight is 70
        // after we've been rotated these are reversed and our previous
        // calculation would be wrong. using getBoundingClientRect passes this test
        byDriver({
          legacy: () => {
            this.$button.css({ transform: 'rotate(90deg)' })
          },
          experimental: () => {
            cy.get('#coords-button').evaluate(([button]) => {
              button.style.transform = 'rotate(90deg)'
            })
          },
        })

        // padding is added to the line-height but width includes the padding
        expectCoordsByPosition(() => this.fromElWindowPos(), undefined, { x: 110, y: 80 })
      })
    })

    describe('right', () => {
      it('returns center right x/y including padding + border', function () {
        // padding is added to the line-height but width includes the padding
        expectCoordsByPosition(() => this.fromElWindowPos('right'), 'right', { x: 159, y: 80 })
      })
    })

    describe('bottomLeft', () => {
      it('returns bottom left x/y including padding + border', function () {
        // padding is added to the line-height but width includes the padding
        expectCoordsByPosition(() => this.fromElWindowPos('bottomLeft'), 'bottomLeft', { x: 60, y: 124 })
      })
    })

    context('bottom', () => {
      it('returns bottom center x/y including padding + border', function () {
        // padding is added to the line-height but width includes the padding
        expectCoordsByPosition(() => this.fromElWindowPos('bottom'), 'bottom', { x: 110, y: 124 })
      })
    })

    context('bottomRight', () => {
      it('returns bottom right x/y including padding + border', function () {
        // padding is added to the line-height but width includes the padding
        expectCoordsByPosition(() => this.fromElWindowPos('bottomRight'), 'bottomRight', { x: 159, y: 124 })
      })
    })
  })

  context('isAUTFrame', () => {
    const { isAUTFrame } = $coordinates

    // our test for a window is that it has a `window` that refers
    // to itself
    const getWindowLikeObject = () => {
      const win = { parent: {} as any }

      win.parent.window = win.parent

      return win
    }

    it('returns true if parent is a window and not an iframe', () => {
      byDriver({
        legacy: () => {
          const win = cy.state('window')

          expect(isAUTFrame(win)).to.be.true
        },
        experimental: () => {
          // NOTE: the AUT's window is cross-origin to the spec, so it can't be passed to the helper
        },
      })
    })

    it('returns true if parent is a window and getting its frameElement property throws a cross-origin error', () => {
      const win = getWindowLikeObject()
      const err = new Error('cross-origin error')

      err.name = 'SecurityError'

      cy.stub($elements, 'getNativeProp').throws(err)

      expect(isAUTFrame(win)).to.be.true
    })

    it('returns false if parent is not a window', () => {
      const win = { parent: {} }

      expect(isAUTFrame(win)).to.be.false
    })

    it('returns false if parent is an iframe', () => {
      const win = getWindowLikeObject()

      cy.stub($elements, 'getNativeProp').returns(true)

      expect(isAUTFrame(win)).to.be.false
    })
  })

  context('span spanning multiple lines', () => {
    it('gets first dom rect in multiline text', () => {
      byDriver({
        legacy: () => {
          $(`\
    <div style="width:150px; margin-top:100px"> \
    this is some long text with a single <span id="multiple" style="color:darkblue"> span that spans lines</span> making it tricky to click \
    </div>\
    `).appendTo($('body'))

          const $el = cy.$$('#multiple')
          const el = $el[0]

          cy.stub(el, 'getClientRects').callsFake(() => {
            return [
              {
                top: 100,
                left: 100,
                width: 50,
                height: 40,
              },
              {
                top: 200,
                left: 50,
                width: 10,
                height: 10,
              },
            ]
          }).as('getClientRects')

          const obj = Cypress.dom.getElementCoordinatesByPosition($el, 'center').fromElViewport

          expect({ x: obj.x, y: obj.y }).to.deep.eq({ x: 125, y: 120 })
        },
        experimental: () => {
          // the AUT's span can't be stubbed from the test, so this uses the same markup in the spec's own document
          const $div = $(`\
          <div style="width:150px; margin-top:100px"> \
          this is some long text with a single <span id="multiple" style="color:darkblue"> span that spans lines</span> making it tricky to click \
          </div>\
          `).appendTo(document.body)

          const $el = $div.find('#multiple')
          const el = $el[0]

          cy.stub(el, 'getClientRects').callsFake(() => {
            return [
              {
                top: 100,
                left: 100,
                width: 50,
                height: 40,
              },
              {
                top: 200,
                left: 50,
                width: 10,
                height: 10,
              },
            ]
          }).as('getClientRects')

          const obj = Cypress.dom.getElementCoordinatesByPosition($el, 'center').fromElViewport

          expect({ x: obj.x, y: obj.y }).to.deep.eq({ x: 125, y: 120 })

          $div.remove()
        },
      })
    })
  })
})
