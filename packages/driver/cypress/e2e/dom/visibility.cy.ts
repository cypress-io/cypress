import { byDriver } from '../../support/driver'

const { $, dom } = Cypress

const appendToAut = (html: string) => {
  cy.get('body').evaluate({ args: html }, ([body]: HTMLElement[], html: string) => {
    body.insertAdjacentHTML('beforeend', html)
  })
}

// Under the experimental driver `dom.isScrollable()` runs in the agent, which `.scrollTo()` calls
// to check its subject before it scrolls
const expectScrollable = (subject: () => Cypress.Chainable, scrollable: boolean) => {
  if (scrollable) {
    subject().scrollTo('bottom', { timeout: 100 })

    return
  }

  cy.once('fail', (err) => {
    expect(err.message).to.include('failed because this element is not scrollable')
  })

  subject().scrollTo('bottom', { timeout: 100 }).then(() => {
    throw new Error('expected the subject not to be scrollable, but it scrolled')
  })
}

// Under the experimental driver `dom.getReasonIsHidden()` runs in the agent, which reports why an
// element is hidden for a failed `be.visible` assertion to show
const expectHiddenReason = (selector: string, reason: string) => {
  cy.once('fail', (err) => {
    expect(err.message).to.include(reason)
  })

  cy.get(selector, { timeout: 100 }).should('be.visible').then(() => {
    throw new Error(`expected ${selector} to be hidden`)
  })
}

// An action checks visibility without counting `opacity: 0`, and its error gives the reason
const expectActionHiddenReason = (selector: string, reason: string) => {
  cy.once('fail', (err) => {
    expect(err.message).to.include(reason)
  })

  cy.get(selector).click({ timeout: 100, multiple: true })

  cy.then(() => {
    throw new Error(`expected ${selector} to be hidden`)
  })
}

describe('src/cypress/dom/visibility', {
  slowTestThreshold: 500,
}, () => {
  function assertVisibilityForEl (el: HTMLElement) {
    const breakingChangeExpectedProp = Cypress.config('visibilityStrategy') === 'modern' ? 'cy-modern-expect' : 'cy-legacy-expect'
    const expected = el.getAttribute('cy-expect') ?? el.getAttribute(breakingChangeExpectedProp)

    if (!expected) {
      throw new Error(`Expected attribute 'cy-expect' or 'cy-legacy-expect' not found on test case_ element ${el.outerHTML}`)
    }

    expect(
      $(el).is(`:${expected}`),
      `${el.getAttribute('cy-label') ?? el.textContent ?? 'empty text content'} should be ${expected}`,
    ).to.be.true

    expect(el).to.be[expected]

    cy.wrap(el).should(`be.${expected}`)

    const opposite = expected === 'hidden' ? 'visible' : 'hidden'

    expect(
      $(el).is(`:${opposite}`),
      `${el.getAttribute('cy-label') ?? el.textContent ?? 'empty text content'} should not be ${opposite}`,
    ).to.be.false

    expect(el).to.not.be[opposite]

    cy.wrap(el).should(`not.be.${opposite}`)
  }

  // Asserts each element `selector` finds is visible or hidden, as its `cy-expect` attribute says, by
  // the same checks as `assertVisibilityForEl()`: `match` answers `:visible` and `:hidden` in the AUT
  function assertVisibilityForSelector (selector: string) {
    const breakingChangeExpectedProp = Cypress.config('visibilityStrategy') === 'modern' ? 'cy-modern-expect' : 'cy-legacy-expect'

    cy.get(selector).evaluate({ args: breakingChangeExpectedProp }, (els: HTMLElement[], prop: string) => {
      return els.map((el) => ({ expected: el.getAttribute('cy-expect') ?? el.getAttribute(prop), html: el.outerHTML }))
    }).then((cases) => {
      cases.forEach(({ expected, html }, index) => {
        if (!expected) {
          throw new Error(`Expected attribute 'cy-expect' or 'cy-legacy-expect' not found on test case_ element ${html}`)
        }

        const opposite = expected === 'hidden' ? 'visible' : 'hidden'

        cy.get(selector).eq(index)
        .should('match', `:${expected}`)
        .and(`be.${expected}`)
        .and('not.match', `:${opposite}`)
        .and(`not.be.${opposite}`)
      })
    })
  }

  function prepareFixtureSection (section: string) {
    byDriver({
      legacy: () => {
        cy.get('.test-section').each((el) => el.removeClass('active'))
        cy.get(`[cy-section="${section}"]`).then((el) => el.addClass('active'))
      },
      experimental: () => {
        cy.get('.test-section').evaluate((els) => els.forEach((el) => el.classList.remove('active')))
        cy.get(`[cy-section="${section}"]`).evaluate((els) => els.forEach((el) => el.classList.add('active')))
      },
    })

    cy.get(`[cy-section="${section}"]`).scrollIntoView()
  }

  function assertVisibilityForSections (sections: (string | undefined)[]) {
    for (const section of sections) {
      if (!section) {
        continue
      }

      it(`detects visibility for ${section} test cases`, () => {
        prepareFixtureSection(section)
        byDriver({
          legacy: () => {
            cy.get(`[cy-section="${section}"] .testCase`).then((els) => {
              els.get().forEach(assertVisibilityForEl)
            })
          },
          experimental: () => {
            assertVisibilityForSelector(`[cy-section="${section}"] .testCase`)
          },
        })
      })
    }
  }

  const modes: ('modern' | 'legacy')[] = ['modern', 'legacy']

  for (const mode of modes) {
    describe(`${mode}`, {
      visibilityStrategy: mode,
    }, () => {
      beforeEach(() => {
        cy.visit('/fixtures/generic.html')
      })

      context('isHidden', () => {
        it('exposes isHidden', () => {
          expect(dom.isHidden).to.be.a('function')
        })

        it('throws when not passed a DOM element', () => {
          const fn = () => {
            dom.isHidden(null!)
          }

          expect(fn).to.throw('`Cypress.dom.isHidden()` failed because it requires a DOM element. The subject received was: `null`')
        })
      })

      context('isVisible', () => {
        it('exposes isVisible', () => {
          expect(dom.isVisible).to.be.a('function')
        })

        it('throws when not passed a DOM element', () => {
          const fn = () => {
            // @ts-expect-error - deliberately passes a selector string instead of a DOM element
            dom.isVisible('form')
          }

          expect(fn).to.throw('`Cypress.dom.isVisible()` failed because it requires a DOM element. The subject received was: `form`')
        })
      })

      context('#isScrollable', () => {
        beforeEach(function () {
          byDriver({
            legacy: () => {
              this.add = (el) => {
                return $(el).appendTo(cy.$$('body'))
              }
            },
            experimental: () => {
              // NOTE: the tests append to the AUT's body through `appendToAut()` instead
            },
          })
        })

        it('returns true if window and body > window height', function () {
          byDriver({
            legacy: () => {
              this.add('<div style="height: 1000px; width: 10px;" />')
              const win = cy.state('window')

              const fn = () => {
                return dom.isScrollable(win)
              }

              expect(fn()).to.be.true
            },
            experimental: () => {
              appendToAut('<div style="height: 1000px; width: 10px;"></div>')

              expectScrollable(() => cy.window(), true)
            },
          })
        })

        it('returns true for a scrollable window passed directly or wrapped in jQuery', function () {
          byDriver({
            legacy: () => {
              this.add('<div style="height: 1000px; width: 10px;" />')
              const win = cy.state('window')

              expect(dom.isScrollable(win)).to.be.true
              expect(dom.isScrollable($(win))).to.be.true
            },
            experimental: () => {
              appendToAut('<div style="height: 1000px; width: 10px;"></div>')

              // the window locator stands for the window in either form
              expectScrollable(() => cy.window(), true)
            },
          })
        })

        it('returns false if window and body < window height', () => {
          byDriver({
            legacy: () => {
              cy.$$('body').html('<div>foo</div>')

              const win = cy.state('window')

              const fn = () => {
                return dom.isScrollable(win)
              }

              expect(fn()).to.be.false
            },
            experimental: () => {
              cy.get('body').evaluate(([body]) => {
                body.innerHTML = '<div>foo</div>'
              })

              expectScrollable(() => cy.window(), false)
            },
          })
        })

        it('returns true if document element and body > window height', function () {
          byDriver({
            legacy: () => {
              this.add('<div style="height: 1000px; width: 10px;" />')
              const documentElement = Cypress.dom.wrap(cy.state('document').documentElement)

              const fn = () => {
                return dom.isScrollable(documentElement)
              }

              expect(fn()).to.be.true
            },
            experimental: () => {
              appendToAut('<div style="height: 1000px; width: 10px;"></div>')

              expectScrollable(() => cy.get('html'), true)
            },
          })
        })

        it('returns false if document element and body < window height', () => {
          byDriver({
            legacy: () => {
              cy.$$('body').html('<div>foo</div>')

              const documentElement = Cypress.dom.wrap(cy.state('document').documentElement)

              const fn = () => {
                return dom.isScrollable(documentElement)
              }

              expect(fn()).to.be.false
            },
            experimental: () => {
              cy.get('body').evaluate(([body]) => {
                body.innerHTML = '<div>foo</div>'
              })

              expectScrollable(() => cy.get('html'), false)
            },
          })
        })

        it('returns false el is not scrollable', function () {
          byDriver({
            legacy: () => {
              const noScroll = this.add(`\
    <div style="height: 100px; overflow: auto;">
      <div>No Scroll</div>
    </div>\
    `)

              const fn = () => {
                return dom.isScrollable(noScroll)
              }

              expect(fn()).to.be.false
            },
            experimental: () => {
              appendToAut(`\
              <div data-cy="scroll-case" style="height: 100px; overflow: auto;">
                <div>No Scroll</div>
              </div>\
              `)

              expectScrollable(() => cy.get('[data-cy=scroll-case]'), false)
            },
          })
        })

        it('returns false el has no overflow', function () {
          byDriver({
            legacy: () => {
              const noOverflow = this.add(`\
    <div style="height: 100px; width: 100px; border: 1px solid green;">
      <div style="height: 150px;">
        No Overflow Vivamus sagittis lacus vel augue laoreet rutrum faucibus dolor auctor. Aenean lacinia bibendum nulla sed consectetur. Fusce dapibus, tellus ac cursus commodo, tortor mauris condimentum nibh, ut fermentum massa justo sit amet risus. Vivamus sagittis lacus vel augue laoreet rutrum faucibus dolor auctor. Etiam porta sem malesuada magna mollis euismod.
      </div>
    </div>\
    `)

              const fn = () => {
                return dom.isScrollable(noOverflow)
              }

              expect(fn()).to.be.false
            },
            experimental: () => {
              appendToAut(`\
              <div data-cy="scroll-case" style="height: 100px; width: 100px; border: 1px solid green;">
                <div style="height: 150px;">
                  No Overflow Vivamus sagittis lacus vel augue laoreet rutrum faucibus dolor auctor. Aenean lacinia bibendum nulla sed consectetur. Fusce dapibus, tellus ac cursus commodo, tortor mauris condimentum nibh, ut fermentum massa justo sit amet risus. Vivamus sagittis lacus vel augue laoreet rutrum faucibus dolor auctor. Etiam porta sem malesuada magna mollis euismod.
                </div>
              </div>\
              `)

              expectScrollable(() => cy.get('[data-cy=scroll-case]'), false)
            },
          })
        })

        it('returns true when vertically scrollable', function () {
          byDriver({
            legacy: () => {
              const vertScrollable = this.add(`\
    <div style="height: 100px; width: 100px; overflow: auto;">
      <div style="height: 150px;">Vertical Scroll</div>
    </div>\
    `)

              const fn = () => {
                return dom.isScrollable(vertScrollable)
              }

              expect(fn()).to.be.true
            },
            experimental: () => {
              appendToAut(`\
              <div data-cy="scroll-case" style="height: 100px; width: 100px; overflow: auto;">
                <div style="height: 150px;">Vertical Scroll</div>
              </div>\
              `)

              expectScrollable(() => cy.get('[data-cy=scroll-case]'), true)
            },
          })
        })

        it('returns true when horizontal scrollable', function () {
          byDriver({
            legacy: () => {
              const horizScrollable = this.add(`\
    <div style="height: 100px; width: 100px; overflow: auto; ">
      <div style="height: 150px;">Horizontal Scroll</div>
    </div>\
    `)

              const fn = () => {
                return dom.isScrollable(horizScrollable)
              }

              expect(fn()).to.be.true
            },
            experimental: () => {
              appendToAut(`\
              <div data-cy="scroll-case" style="height: 100px; width: 100px; overflow: auto; ">
                <div style="height: 150px;">Horizontal Scroll</div>
              </div>\
              `)

              expectScrollable(() => cy.get('[data-cy=scroll-case]'), true)
            },
          })
        })

        it('returns true when overflow scroll forced and content larger', function () {
          byDriver({
            legacy: () => {
              const forcedScroll = this.add(`\
    <div style="height: 100px; width: 100px; overflow: scroll; border: 1px solid yellow;">
      <div style="height: 300px; width: 300px;">Forced Scroll</div>
    </div>\
    `)

              const fn = () => {
                return dom.isScrollable(forcedScroll)
              }

              expect(fn()).to.be.true
            },
            experimental: () => {
              appendToAut(`\
              <div data-cy="scroll-case" style="height: 100px; width: 100px; overflow: scroll; border: 1px solid yellow;">
                <div style="height: 300px; width: 300px;">Forced Scroll</div>
              </div>\
              `)

              expectScrollable(() => cy.get('[data-cy=scroll-case]'), true)
            },
          })
        })

        it('returns true for a scrollable element passed as a DOM element or a jQuery object', function () {
          byDriver({
            legacy: () => {
              const $scrollable = this.add(`\
    <div style="height: 100px; width: 100px; overflow: auto;">
      <div style="height: 150px;">Vertical Scroll</div>
    </div>\
    `)

              expect(dom.isScrollable($scrollable[0])).to.be.true
              expect(dom.isScrollable($scrollable)).to.be.true
            },
            experimental: () => {
              appendToAut(`\
              <div data-cy="scroll-case" style="height: 100px; width: 100px; overflow: auto;">
                <div style="height: 150px;">Vertical Scroll</div>
              </div>\
              `)

              // a locator stands for the element in either form
              expectScrollable(() => cy.get('[data-cy=scroll-case]'), true)
            },
          })
        })

        it('returns false for a non-scrollable element passed as a DOM element or a jQuery object', function () {
          byDriver({
            legacy: () => {
              const $noScroll = this.add(`\
    <div style="height: 100px; overflow: auto;">
      <div>No Scroll</div>
    </div>\
    `)

              expect(dom.isScrollable($noScroll[0])).to.be.false
              expect(dom.isScrollable($noScroll)).to.be.false
            },
            experimental: () => {
              appendToAut(`\
              <div data-cy="scroll-case" style="height: 100px; overflow: auto;">
                <div>No Scroll</div>
              </div>\
              `)

              // a locator stands for the element in either form
              expectScrollable(() => cy.get('[data-cy=scroll-case]'), false)
            },
          })
        })

        it('checks a <select> passed as a DOM element itself, not its first option', function () {
          byDriver({
            legacy: () => {
              const $select = this.add(`\
    <select size="2" style="height: 30px; overflow: auto;">
      <option>one</option><option>two</option><option>three</option><option>four</option>
    </select>\
    `)

              expect(dom.isScrollable($select)).to.be.true
              expect(dom.isScrollable($select[0])).to.be.true
            },
            experimental: () => {
              appendToAut(`\
              <select data-cy="scroll-case" size="2" style="height: 30px; overflow: auto;">
                <option>one</option><option>two</option><option>three</option><option>four</option>
              </select>\
              `)

              expectScrollable(() => cy.get('[data-cy=scroll-case]'), true)
            },
          })
        })
      })

      describe('visibility scenarios', () => {
        // The legacy strategy always treats <html>/<body> as visible. The modern
        // strategy does not special-case them: they obey checkVisibility and the
        // 0-dimension rule like any other element.
        describe('html and body overrides', () => {
          const rootExpectation = mode === 'legacy' ? 'visible' : 'hidden'

          const assertRoot = (selector: 'html' | 'body', expected: 'visible' | 'hidden') => {
            const opposite = expected === 'visible' ? 'hidden' : 'visible'

            byDriver({
              legacy: () => {
                expect(cy.$$(selector).is(`:${expected}`), `${selector} should be :${expected}`).to.be.true
                expect(cy.$$(selector).is(`:${opposite}`), `${selector} should not be :${opposite}`).to.be.false

                expect(cy.$$(selector)).to.be[expected]
                expect(cy.$$(selector)).to.not.be[opposite]

                cy.wrap(cy.$$(selector)).should(`be.${expected}`)
                cy.wrap(cy.$$(selector)).should(`not.be.${opposite}`)
              },
              experimental: () => {
                cy.get(selector)
                .should('match', `:${expected}`)
                .and('not.match', `:${opposite}`)
                .and(`be.${expected}`)
                .and(`not.be.${opposite}`)
              },
            })
          }

          beforeEach(() => {
            cy.visit('/fixtures/empty.html')
          })

          describe('when display none', () => {
            beforeEach(() => {
              byDriver({
                legacy: () => {
                  cy.get('html').then(($el) => {
                    $el.css('display', 'none')
                  })

                  cy.get('body').then(($el) => {
                    $el.css('display', 'none')
                  })
                },
                experimental: () => {
                  cy.get('html').evaluate(([el]) => {
                    el.style.display = 'none'
                  })

                  cy.get('body').evaluate(([el]) => {
                    el.style.display = 'none'
                  })
                },
              })
            })

            it(`is ${rootExpectation}`, () => {
              assertRoot('html', rootExpectation)
              assertRoot('body', rootExpectation)
            })
          })

          describe('when empty', () => {
            it(`body is ${rootExpectation}`, () => {
              assertRoot('body', rootExpectation)
            })
          })

          describe('when it has rendered dimensions', () => {
            beforeEach(() => {
              byDriver({
                legacy: () => {
                  cy.get('body').invoke('html', '<div style="width: 100px; height: 100px;">content</div>')
                },
                experimental: () => {
                  cy.get('body').evaluate(([body]) => {
                    body.innerHTML = '<div style="width: 100px; height: 100px;">content</div>'
                  })
                },
              })
            })

            it('is visible', () => {
              assertRoot('html', 'visible')
              assertRoot('body', 'visible')
            })
          })
        })

        describe('basic CSS properties', () => {
          beforeEach(() => {
            cy.visit('/fixtures/visibility/basic-css-properties.html')
          })

          assertVisibilityForSections([
            'visibility-property',
            'display-property',
            'opacity-property',
            'table-elements',
            'box-interactions',
          ])
        })

        describe('form elements', () => {
          beforeEach(() => {
            cy.visit('/fixtures/visibility/form-elements.html')
          })

          assertVisibilityForSections([
            'select-and-option-elements',
            'optgroup-elements',
            'options-outside-select',
            'hidden-options-within-visible-select',
            'input-elements',
          ])
        })

        describe('overflow', () => {
          beforeEach(() => {
            cy.visit('/fixtures/visibility/overflow.html')
          })

          assertVisibilityForSections([
            'zero-dimensions-with-overflow-hidden',
            'text-content-with-zero-dimensions',
            'positive-dimensions-with-overflow-hidden',
            'overflow-auto-with-zero-dimensions',
            'mixed-dimension-scenarios',
            'overflow-hidden',
            'overflow-y-hidden',
            'overflow-x-hidden',
            'overflow-auto-scenarios',
            'overflow-scroll-scenarios',
            'overflow-relative-positioning',
            'overflow-flex-container',
            'overflow-complex-scenarios',
            'clip-path-scenarios',
          ])
        })

        describe('positioning', () => {
          beforeEach(() => {
            cy.visit('/fixtures/visibility/positioning.html')
          })

          assertVisibilityForSections([
            'position-fixed-element-covered-by-another',
            'static-ancestor-fixed-descendant',
            'static-parent-fixed-child',
            'positioning-with-zero-dimensions',
            'fixed-positioning-with-zero-dimensions',
            'position-absolute-scenarios',
            'position-sticky-scenarios',
          ])
        })

        describe('transforms', () => {
          beforeEach(() => {
            cy.visit('/fixtures/visibility/transforms.html')
          })

          assertVisibilityForSections([
            'scaling',
            'translation',
            'rotation',
            'skew',
            'matrix',
            'perspective',
            'multiple',
            'multiple-3d',
            'backface-visibility',
          ])
        })

        describe('edge cases', () => {
          const isModern = mode === 'modern'

          beforeEach(() => {
            cy.visit('/fixtures/empty.html')
          })

          it('`display: contents` element is hidden in both modes', () => {
            // Per spec the element has no layout box; legacy's dim check and modern's
            // checkVisibility() both report it hidden.
            byDriver({
              legacy: () => {
                cy.$$('body').append('<div id="contents-el" style="display: contents;">contents</div>')
              },
              experimental: () => {
                appendToAut('<div id="contents-el" style="display: contents;">contents</div>')
              },
            })

            cy.get('#contents-el').should('be.hidden')
          })

          it('child of `display: contents` parent is visible in both modes', () => {
            byDriver({
              legacy: () => {
                cy.$$('body').append('<div style="display: contents;"><span class="contents-child">child</span></div>')
              },
              experimental: () => {
                appendToAut('<div style="display: contents;"><span class="contents-child">child</span></div>')
              },
            })

            cy.get('.contents-child').should('be.visible')
          })

          it('`content-visibility: hidden`', () => {
            // Modern catches this via checkVisibility(); legacy doesn't model content-visibility.
            byDriver({
              legacy: () => {
                cy.$$('body').append('<div id="cv-hidden" style="content-visibility: hidden;">cv hidden</div>')
              },
              experimental: () => {
                appendToAut('<div id="cv-hidden" style="content-visibility: hidden;">cv hidden</div>')
              },
            })

            cy.get('#cv-hidden').should(isModern ? 'be.hidden' : 'be.visible')
          })

          it('element inside a <template> fragment is hidden in both modes', () => {
            byDriver({
              legacy: () => {
                const tmpl = cy.$$('body').get(0).ownerDocument.createElement('template')

                tmpl.innerHTML = '<div id="in-template">never rendered</div>'
                cy.$$('body').get(0).appendChild(tmpl)
                const inTemplate = tmpl.content.querySelector('#in-template') as HTMLElement

                // Element lives in a detached document fragment with no layout box.
                expect(Cypress.dom.isHidden(inTemplate)).to.be.true
              },
              experimental: () => {
                // a template's content isn't in the document, so no query finds it in the AUT. The spec's own
                // document gives the same detached fragment.
                const tmpl = document.createElement('template')

                tmpl.innerHTML = '<div id="in-template">never rendered</div>'
                document.body.appendChild(tmpl)
                const inTemplate = tmpl.content.querySelector('#in-template') as HTMLElement

                expect(Cypress.dom.isHidden(inTemplate)).to.be.true

                tmpl.remove()
              },
            })
          })

          it('single-axis zero (`width: 0; height: 100px`) with overflowing text', () => {
            // Legacy preserves visibility because text overflows the zero-width box.
            // Modern hides it via the dim guard regardless of overflowing content.
            byDriver({
              legacy: () => {
                cy.$$('body').append('<div id="single-axis-zero" style="width: 0; height: 100px;">overflowing text</div>')
              },
              experimental: () => {
                appendToAut('<div id="single-axis-zero" style="width: 0; height: 100px;">overflowing text</div>')
              },
            })

            cy.get('#single-axis-zero').should(isModern ? 'be.hidden' : 'be.visible')
          })

          it('`inert` element is visible (affects interactivity, not layout)', () => {
            byDriver({
              legacy: () => {
                cy.$$('body').append('<div id="inert-el" inert style="width: 100px; height: 100px;">inert</div>')
              },
              experimental: () => {
                appendToAut('<div id="inert-el" inert style="width: 100px; height: 100px;">inert</div>')
              },
            })

            cy.get('#inert-el').should('be.visible')
          })

          it('`aria-hidden="true"` element is visible (semantics, not rendering)', () => {
            byDriver({
              legacy: () => {
                cy.$$('body').append('<div id="aria-hidden-el" aria-hidden="true" style="width: 100px; height: 100px;">aria</div>')
              },
              experimental: () => {
                appendToAut('<div id="aria-hidden-el" aria-hidden="true" style="width: 100px; height: 100px;">aria</div>')
              },
            })

            cy.get('#aria-hidden-el').should('be.visible')
          })
        })
      })
    })
  }

  context('#getReasonIsHidden (legacy)', { visibilityStrategy: 'legacy' }, () => {
    const reasonIs = ($el: JQuery, str: string) => {
      expect(dom.getReasonIsHidden($el)).to.eq(str)
      expect(dom.getReasonIsHidden($el[0])).to.eq(str)
    }

    describe('basic css / box model', () => {
      beforeEach(() => {
        cy.visit('/fixtures/visibility/basic-css-properties.html')
      })

      it('has `display: none`', function () {
        prepareFixtureSection('display-property')
        byDriver({
          legacy: () => {
            cy.get('[cy-section="display-property"] .testCase[cy-expect="hidden"]:first').then(($el) => {
              reasonIs($el, 'This element `<div.testCase>` is not visible because it has CSS property: `display: none`')
            })
          },
          experimental: () => {
            expectHiddenReason('[cy-section="display-property"] .testCase[cy-expect="hidden"]:first', 'This element `<div.testCase>` is not visible because it has CSS property: `display: none`')
          },
        })
      })

      it('has a parent with `display: none`', function () {
        cy.visit('/fixtures/visibility/basic-css-properties.html')
        prepareFixtureSection('display-property')
        byDriver({
          legacy: () => {
            cy.get('[cy-section="display-property"] .testCase[cy-expect="hidden"] span').then(($el) => {
              reasonIs($el, 'This element `<span.testCase>` is not visible because its parent `<div.testCase>` has CSS property: `display: none`')
            })
          },
          experimental: () => {
            expectHiddenReason('[cy-section="display-property"] .testCase[cy-expect="hidden"] span', 'This element `<span.testCase>` is not visible because its parent `<div.testCase>` has CSS property: `display: none`')
          },
        })
      })

      it('has `visibility: hidden`', function () {
        prepareFixtureSection('visibility-property')
        byDriver({
          legacy: () => {
            cy.get('[cy-section="visibility-property"] .testCase[cy-expect="hidden"]').then((el) => {
              reasonIs($(el).first(), 'This element `<div.testCase>` is not visible because it has CSS property: `visibility: hidden`')
            })
          },
          experimental: () => {
            expectHiddenReason('[cy-section="visibility-property"] .testCase[cy-expect="hidden"]:first', 'This element `<div.testCase>` is not visible because it has CSS property: `visibility: hidden`')
          },
        })
      })

      it('has parent with `visibility: hidden`', function () {
        prepareFixtureSection('visibility-property')
        byDriver({
          legacy: () => {
            cy.get('[cy-section="visibility-property"] .testCase[cy-expect="hidden"] button').then((el) => {
              reasonIs($(el).first(), 'This element `<button.testCase>` is not visible because its parent `<div.testCase>` has CSS property: `visibility: hidden`')
            })
          },
          experimental: () => {
            expectHiddenReason('[cy-section="visibility-property"] .testCase[cy-expect="hidden"] button:first', 'This element `<button.testCase>` is not visible because its parent `<div.testCase>` has CSS property: `visibility: hidden`')
          },
        })
      })

      it('has `visibility: collapse`', function () {
        prepareFixtureSection('table-elements')
        byDriver({
          legacy: () => {
            cy.get('[cy-section="table-elements"] td[style*="visibility: collapse"]').then(($el) => {
              reasonIs($el, 'This element `<td.testCase>` is not visible because it has CSS property: `visibility: collapse`')
            })
          },
          experimental: () => {
            expectHiddenReason('[cy-section="table-elements"] td[style*="visibility: collapse"]', 'This element `<td.testCase>` is not visible because it has CSS property: `visibility: collapse`')
          },
        })
      })

      it('has parent with `visibility: collapse`', function () {
        prepareFixtureSection('table-elements')
        byDriver({
          legacy: () => {
            cy.get('[cy-section="table-elements"] tr[style*="visibility: collapse"] td').then(($el) => {
              reasonIs($el, 'This element `<td.testCase>` is not visible because its parent `<tr.testCase>` has CSS property: `visibility: collapse`')
            })
          },
          experimental: () => {
            expectHiddenReason('[cy-section="table-elements"] tr[style*="visibility: collapse"] td', 'This element `<td.testCase>` is not visible because its parent `<tr.testCase>` has CSS property: `visibility: collapse`')
          },
        })
      })

      it('has `opacity: 0`', function () {
        prepareFixtureSection('opacity-property')
        byDriver({
          legacy: () => {
            cy.get('[cy-section="opacity-property"] .testCase[cy-expect="hidden"]').then(($el) => {
              reasonIs($($el).first(), 'This element `<div.testCase>` is not visible because it has CSS property: `opacity: 0`')
            })
          },
          experimental: () => {
            expectHiddenReason('[cy-section="opacity-property"] .testCase[cy-expect="hidden"]:first', 'This element `<div.testCase>` is not visible because it has CSS property: `opacity: 0`')
          },
        })
      })

      it('has parent with `opacity: 0`', function () {
        prepareFixtureSection('opacity-property')
        byDriver({
          legacy: () => {
            cy.get('[cy-section="opacity-property"] .testCase[cy-expect="hidden"] button').then(($el) => {
              reasonIs($el, 'This element `<button.testCase>` is not visible because its parent `<div.testCase>` has CSS property: `opacity: 0`')
            })
          },
          experimental: () => {
            expectHiddenReason('[cy-section="opacity-property"] .testCase[cy-expect="hidden"] button', 'This element `<button.testCase>` is not visible because its parent `<div.testCase>` has CSS property: `opacity: 0`')
          },
        })
      })
    })

    it('is detached from the DOM', function () {
      const divDetached = $('<div>Detached</div>')

      reasonIs(divDetached, 'This element `<div>` is not visible because it is detached from the DOM')
    })

    describe('overflow-related', () => {
      beforeEach(() => {
        cy.visit('/fixtures/visibility/overflow.html')
      })

      it('has effective zero width', function () {
        prepareFixtureSection('zero-dimensions-with-overflow-hidden')
        byDriver({
          legacy: () => {
            cy.get('[cy-section="zero-dimensions-with-overflow-hidden"] .testCase[cy-label="Zero width ancestor, parent, self"]').then(($el) => {
              reasonIs($el, 'This element `<div.testCase>` is not visible because it has an effective width and height of: `0 x 100` pixels.')
            })
          },
          experimental: () => {
            expectHiddenReason('[cy-section="zero-dimensions-with-overflow-hidden"] .testCase[cy-label="Zero width ancestor, parent, self"]', 'This element `<div.testCase>` is not visible because it has an effective width and height of: `0 x 100` pixels.')
          },
        })
      })

      it('has effective zero height', function () {
        prepareFixtureSection('zero-dimensions-with-overflow-hidden')
        byDriver({
          legacy: () => {
            cy.get('[cy-section="zero-dimensions-with-overflow-hidden"] .testCase[cy-label="Zero height ancestor, parent, self"]').then(($el) => {
              reasonIs($el, 'This element `<div.testCase>` is not visible because it has an effective width and height of: `100 x 0` pixels.')
            })
          },
          experimental: () => {
            expectHiddenReason('[cy-section="zero-dimensions-with-overflow-hidden"] .testCase[cy-label="Zero height ancestor, parent, self"]', 'This element `<div.testCase>` is not visible because it has an effective width and height of: `100 x 0` pixels.')
          },
        })
      })

      it('has a parent with an effective zero width and overflow: hidden', function () {
        prepareFixtureSection('zero-dimensions-with-overflow-hidden')
        byDriver({
          legacy: () => {
            cy.get('[cy-section="zero-dimensions-with-overflow-hidden"] .testCase[cy-label="Zero height ancestor, parent, self"] span').then(($el) => {
              reasonIs($el, 'This element `<span.testCase>` is not visible because its parent `<div.testCase>` has CSS property: `overflow: hidden` and an effective width and height of: `100 x 0` pixels.')
            })
          },
          experimental: () => {
            expectHiddenReason('[cy-section="zero-dimensions-with-overflow-hidden"] .testCase[cy-label="Zero height ancestor, parent, self"] span', 'This element `<span.testCase>` is not visible because its parent `<div.testCase>` has CSS property: `overflow: hidden` and an effective width and height of: `100 x 0` pixels.')
          },
        })
      })

      it('element sits outside boundaries of parent with overflow clipping', function () {
        prepareFixtureSection('overflow-hidden')
        byDriver({
          legacy: () => {
            cy.get('[cy-section="overflow-hidden"] .testCase[cy-label="Element out of bounds right"]').then(($el) => {
              reasonIs($el, 'This element `<div.testCase>` is not visible because its content is being clipped by one of its parent elements, which has a CSS property of overflow: `hidden`, `clip`, `scroll` or `auto`')
            })
          },
          experimental: () => {
            expectHiddenReason('[cy-section="overflow-hidden"] .testCase[cy-label="Element out of bounds right"]', 'This element `<div.testCase>` is not visible because its content is being clipped by one of its parent elements, which has a CSS property of overflow: `hidden`, `clip`, `scroll` or `auto`')
          },
        })
      })
    })

    it('is hidden because it is backface', function () {
      cy.visit('/fixtures/visibility/transforms.html')
      prepareFixtureSection('backface-visibility')
      byDriver({
        legacy: () => {
          cy.get('[cy-section="backface-visibility"] .testCase[cy-label="RotateX 180deg with hidden backface"]').then(($el) => {
            reasonIs($el, 'This element `<div.testCase>` is not visible because it is rotated and its backface is hidden.')
          })
        },
        experimental: () => {
          expectHiddenReason('[cy-section="backface-visibility"] .testCase[cy-label="RotateX 180deg with hidden backface"]', 'This element `<div.testCase>` is not visible because it is rotated and its backface is hidden.')
        },
      })
    })

    it('is hidden by transform', function () {
      cy.visit('/fixtures/visibility/transforms.html')
      prepareFixtureSection('scaling')
      byDriver({
        legacy: () => {
          cy.get('[cy-section="scaling"] .testCase[cy-label="ScaleX to zero"]').then(($el) => {
            reasonIs($el, 'This element `<div.testCase>` is not visible because it is hidden by transform.')
          })
        },
        experimental: () => {
          expectHiddenReason('[cy-section="scaling"] .testCase[cy-label="ScaleX to zero"]', 'This element `<div.testCase>` is not visible because it is hidden by transform.')
        },
      })
    })

    it('element is fixed and being covered', function () {
      cy.visit('/fixtures/visibility/positioning.html')
      prepareFixtureSection('position-fixed-element-covered-by-another')
      byDriver({
        legacy: () => {
          cy.get('[cy-section="position-fixed-element-covered-by-another"] .testCase[cy-label="Fixed positioned element covered by another"]').then(($el) => {
            reasonIs($el, 'This element `<div.testCase>` is not visible because it has CSS property: `position: fixed` and it\'s being covered by another element:\n\n`<div class="testCase" cy-expect="visible" cy-label="Element covering fixed positioned element" style="position: fixed; bottom: 0; left: 0; background: lightskyblue; width: 100px; height: 100px;">on top</div>`')
          })
        },
        experimental: () => {
          expectHiddenReason('[cy-section="position-fixed-element-covered-by-another"] .testCase[cy-label="Fixed positioned element covered by another"]', 'This element `<div.testCase>` is not visible because it has CSS property: `position: fixed` and it\'s being covered by another element:\n\n`<div class="testCase" cy-expect="visible" cy-label="Element covering fixed positioned element" style="position: fixed; bottom: 0; left: 0; background: lightskyblue; width: 100px; height: 100px;">on top</div>`')
        },
      })
    })

    it('needs scroll', function () {
      cy.visit('/fixtures/visibility/empty.html')
      const el = cy.$$('body').append(`
          <div style="position: fixed; top: 0; right: 0; bottom: 0; left: 0; overflow-x: hidden; overflow-y: auto;">
            <div style="height: 800px">Big Element</div>
            <button id="needsScroll">MyButton</button>
          </div>
        `)

      reasonIs(el.find('#needsScroll'), `This element \`<button#needsScroll>\` is not visible because its ancestor has \`position: fixed\` CSS property and it is overflowed by other elements. How about scrolling to the element with \`cy.scrollIntoView()\`?`)
    })

    it('cannot determine why element is not visible', function () {
      // this element is actually visible
      // but used here as an example that does not match any of the above
      const visible = cy.$$('<div>Visible</div>')

      cy.$$('body').append(visible)
      reasonIs(visible, 'This element `<div>` is not visible.')
    })
  })

  context('#getReasonIsHidden (modern)', { visibilityStrategy: 'modern' }, () => {
    beforeEach(() => {
      cy.visit('/fixtures/visibility/basic-css-properties.html')
    })

    it('returns the generic checkVisibility message with computed values', () => {
      prepareFixtureSection('display-property')
      byDriver({
        legacy: () => {
          cy.get('[cy-section="display-property"] .testCase[cy-expect="hidden"]:first').then(($el) => {
            const reason = dom.getReasonIsHidden($el)

            expect(reason).to.eq('This element `<div.testCase>` is not visible per `Element.checkVisibility()`. Computed: `display: none`, `visibility: visible`, `opacity: 1`, `content-visibility: visible`.')
          })
        },
        experimental: () => {
          expectHiddenReason('[cy-section="display-property"] .testCase[cy-expect="hidden"]:first', 'This element `<div.testCase>` is not visible per `Element.checkVisibility()`. Computed: `display: none`, `visibility: visible`, `opacity: 1`, `content-visibility: visible`.')
        },
      })
    })

    it('returns the same reason for a DOM element as for a jQuery object', () => {
      prepareFixtureSection('display-property')
      byDriver({
        legacy: () => {
          cy.get('[cy-section="display-property"] .testCase[cy-expect="hidden"]:first').then(($el) => {
            expect(dom.getReasonIsHidden($el[0])).to.eq(dom.getReasonIsHidden($el))
            expect(dom.getReasonIsHidden($el[0])).to.contain('`display: none`')
          })
        },
        experimental: () => {
          // a locator stands for the element in either form
          expectHiddenReason('[cy-section="display-property"] .testCase[cy-expect="hidden"]:first', '`display: none`')
        },
      })
    })

    it('passes opacityProperty: true to checkVisibility by default', () => {
      byDriver({
        legacy: () => {
          cy.get('h1').then(($el) => {
            const spy = cy.spy($el[0], 'checkVisibility')

            dom.getReasonIsHidden($el)

            expect(spy).to.be.calledWith(Cypress.sinon.match({ opacityProperty: true }))
          })
        },
        experimental: () => {
          // the agent calls `checkVisibility()` in its own world, out of a spy's reach, so this checks its
          // effect: an assertion counts `opacity: 0` as hidden
          cy.get('h1').evaluate(([h1]) => {
            h1.style.opacity = '0'
          })

          cy.get('h1').should('be.hidden')
        },
      })
    })

    it('passes opacityProperty: false to checkVisibility when checkOpacity is false', () => {
      byDriver({
        legacy: () => {
          cy.get('h1').then(($el) => {
            const spy = cy.spy($el[0], 'checkVisibility')

            dom.getReasonIsHidden($el, { checkOpacity: false })

            expect(spy).to.be.calledWith(Cypress.sinon.match({ opacityProperty: false }))
          })
        },
        experimental: () => {
          // the agent calls `checkVisibility()` in its own world, out of a spy's reach, so this checks its
          // effect: an action, which checks visibility with `checkOpacity: false`, acts on an `opacity: 0` element
          cy.get('h1').evaluate(([h1]) => {
            h1.style.opacity = '0'
          })

          cy.get('h1').click()
        },
      })
    })

    it('reports the computed opacity value even when checkOpacity: false', () => {
      // checkOpacity: false excludes opacity from the hidden decision, but when the element is
      // hidden for another reason the message still reports the actual computed opacity.
      byDriver({
        legacy: () => {
          cy.$$('body').append('<div id="display-and-opacity" style="display: none; opacity: 0;">hidden</div>')
          cy.get('#display-and-opacity').then(($el) => {
            const reason = dom.getReasonIsHidden($el, { checkOpacity: false })

            expect(reason).to.eq('This element `<div#display-and-opacity>` is not visible per `Element.checkVisibility()`. Computed: `display: none`, `visibility: visible`, `opacity: 0`, `content-visibility: visible`.')
          })
        },
        experimental: () => {
          appendToAut('<div id="display-and-opacity" style="display: none; opacity: 0;">hidden</div>')

          // an action checks visibility with `checkOpacity: false`
          expectActionHiddenReason('#display-and-opacity', 'This element `<div#display-and-opacity>` is not visible per `Element.checkVisibility()`. Computed: `display: none`, `visibility: visible`, `opacity: 0`, `content-visibility: visible`.')
        },
      })
    })

    it('does not branch on specific css properties (always generic)', () => {
      prepareFixtureSection('opacity-property')
      byDriver({
        legacy: () => {
          cy.get('[cy-section="opacity-property"] .testCase[cy-expect="hidden"]:first').then(($el) => {
            const reason = dom.getReasonIsHidden($el)

            expect(reason).to.eq('This element `<div.testCase>` is not visible per `Element.checkVisibility()`. Computed: `display: block`, `visibility: visible`, `opacity: 0`, `content-visibility: visible`.')
          })
        },
        experimental: () => {
          expectHiddenReason('[cy-section="opacity-property"] .testCase[cy-expect="hidden"]:first', 'This element `<div.testCase>` is not visible per `Element.checkVisibility()`. Computed: `display: block`, `visibility: visible`, `opacity: 0`, `content-visibility: visible`.')
        },
      })
    })

    it('attributes zero-dimension elements to the dimension guard, not checkVisibility', () => {
      byDriver({
        legacy: () => {
          cy.$$('body').append('<div id="zero-dim" style="width: 0; height: 0;">zero</div>')
          cy.get('#zero-dim').then(($el) => {
            const reason = dom.getReasonIsHidden($el)

            expect(reason).to.eq('This element `<div#zero-dim>` is not visible because it has an effective width and height of: `0 x 0` pixels.')
          })
        },
        experimental: () => {
          appendToAut('<div id="zero-dim" style="width: 0; height: 0;">zero</div>')
          expectHiddenReason('#zero-dim', 'This element `<div#zero-dim>` is not visible because it has an effective width and height of: `0 x 0` pixels.')
        },
      })
    })

    it('describes the first hidden element in a multi-element jQuery subject', () => {
      // modernIsHidden returns true if *any* element in the jQuery subject is hidden, so the
      // message must describe the element that actually tripped.
      byDriver({
        legacy: () => {
          cy.$$('body').append('<div id="multi-visible" style="width: 100px; height: 20px;">visible</div>')
          cy.$$('body').append('<div id="multi-hidden" style="display: none;">hidden</div>')
          cy.then(() => {
            const $els = Cypress.$('#multi-visible, #multi-hidden')
            const reason = dom.getReasonIsHidden($els)

            expect(reason).to.eq('This element `<div#multi-hidden>` is not visible per `Element.checkVisibility()`. Computed: `display: none`, `visibility: visible`, `opacity: 1`, `content-visibility: visible`.')
          })
        },
        experimental: () => {
          appendToAut('<div id="multi-visible" style="width: 100px; height: 20px;">visible</div>')
          appendToAut('<div id="multi-hidden" style="display: none;">hidden</div>')
          // a visibility assertion passes when any element is visible, so the reason shows when an action
// finds one of them hidden
expectActionHiddenReason('#multi-visible, #multi-hidden', 'This element `<div#multi-hidden>` is not visible per `Element.checkVisibility()`. Computed: `display: none`, `visibility: visible`, `opacity: 1`, `content-visibility: visible`.')
        },
      })
    })

    it('surfaces the detached cause instead of the generic checkVisibility message', () => {
      // detached elements fail `Element.checkVisibility()`, which would otherwise produce
      // an unhelpful generic message. The reason should call out the structural cause.
      const $detached = Cypress.$('<div id="detached-el">detached</div>')
      const reason = dom.getReasonIsHidden($detached)

      expect(reason).to.eq('This element `<div#detached-el>` is not visible because it is detached from the DOM')
    })

    it('falls back to the generic message when modernIsHidden checks all pass', () => {
      // If neither checkVisibility nor the zero-dimension guard rejects the element, the
      // function falls back to the legacy generic "not visible." string rather than emitting
      // a misleading dimension message.
      byDriver({
        legacy: () => {
          cy.$$('body').append('<div id="actually-visible" style="width: 100px; height: 20px;">visible</div>')
          cy.get('#actually-visible').then(($el) => {
            const reason = dom.getReasonIsHidden($el)

            expect(reason).to.eq('This element `<div#actually-visible>` is not visible.')
          })
        },
        experimental: () => {
          // NOTE: the agent only reports why an element is hidden for one it finds hidden, so the generic
          // message for a visible element never reaches the test
        },
      })
    })
  })
})
