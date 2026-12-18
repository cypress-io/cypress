import { defineWindowStub } from '../../support/utils'
import { byDriver } from '../../support/driver'

const { $, _ } = Cypress

type Alignment = 'start' | 'end' | 'center' | 'nearest'

interface ScrollAlignment {
  block?: Alignment
  inline?: Alignment
}

// Replaces the page with a `#target` input in a container that scrolls both ways, `offset` px from
// its top-left corner, so where an action scrolls the container shows the alignment it asked for
// on each axis. An action's `scrollIntoView` runs in the agent's isolated world, where a spy in the
// page can't see it.
const buildAlignmentScroller = (offset: number) => {
  cy.get('body', { log: false }).evaluate({ args: { offset }, log: false }, ([body]: HTMLElement[], { offset }) => {
    body.innerHTML = `<div id="scroller" style="width: 300px; height: 200px; overflow: scroll"><div style="position: relative; width: 2000px; height: 2000px"><input id="target" style="position: absolute; left: ${offset}px; top: ${offset}px; width: 100px; height: 20px; box-sizing: border-box"></div></div>`
  })
}

// Where `#target` sits in the container's scrollport on each axis, by `scrollIntoView`'s names for it
const readAlignment = () => {
  return cy.get('#scroller').evaluate(([scroller]: HTMLElement[]) => {
    const port = scroller.getBoundingClientRect()
    const target = scroller.querySelector('#target')!.getBoundingClientRect()
    const align = (start: number, end: number, portStart: number, portSize: number) => {
      if (Math.abs(start - portStart) <= 1) {
        return 'start'
      }

      if (Math.abs(end - (portStart + portSize)) <= 1) {
        return 'end'
      }

      if (Math.abs(((start + end) / 2) - (portStart + (portSize / 2))) <= 1) {
        return 'center'
      }

      return 'none'
    }

    return {
      block: align(target.top, target.bottom, port.top + scroller.clientTop, scroller.clientHeight),
      inline: align(target.left, target.right, port.left + scroller.clientLeft, scroller.clientWidth),
    }
  })
}

// Where `scrollIntoView(expected)` puts a target that's below and to the right of the scrollport.
// An omitted axis takes the browser's default, `start` for block and `nearest` for inline, and
// `nearest` brings such a target to the `end` edge.
const expectAligned = (expected: ScrollAlignment) => {
  const landing = (alignment: Alignment) => alignment === 'nearest' ? 'end' : alignment

  readAlignment().should('deep.eq', {
    block: landing(expected.block ?? 'start'),
    inline: landing(expected.inline ?? 'nearest'),
  })
}

const readScrollerScroll = () => {
  return cy.get('#scroller').evaluate(([scroller]: HTMLElement[]) => ({ top: scroller.scrollTop, left: scroller.scrollLeft }))
}

// The scrollport of a container in the AUT, with the target's rect, read together so they
// describe one layout
const readPortAndTarget = (containerSelector: string, targetSelector: string) => {
  return cy.get(containerSelector).evaluate({ args: { targetSelector } }, ([container]: HTMLElement[], { targetSelector }) => {
    const { left, top } = container.getBoundingClientRect()
    const target = document.querySelector(targetSelector)!.getBoundingClientRect()

    return {
      port: {
        left: left + container.clientLeft,
        right: left + container.clientLeft + container.clientWidth,
        top: top + container.clientTop,
        bottom: top + container.clientTop + container.clientHeight,
      },
      target: { left: target.left, right: target.right, top: target.top, bottom: target.bottom },
    }
  })
}

describe('src/cy/actionability', () => {
  beforeEach(() => {
    cy.visit('/fixtures/dom.html')
  })

  describe('scrollBehavior', () => {
    // mirrors the alignment table in `src/cy/actionability.ts`. An axis missing
    // from the expectation is left out of the call so `scrollIntoView` applies
    // its own default.
    const alignments = {
      top: { block: 'start' },
      bottom: { block: 'end' },
      start: { block: 'start', inline: 'start' },
      end: { block: 'end', inline: 'end' },
      center: { block: 'center', inline: 'center' },
      nearest: { block: 'nearest', inline: 'nearest' },
    }

    describe('alignments', () => {
      _.each(alignments, (expected, alignment) => {
        it(`resolves '${alignment}' in options`, () => {
          byDriver({
            legacy: () => {
              cy.get('input:first').then((el) => {
                cy.spy(el[0], 'scrollIntoView')
              })

              cy.get('input:first').click({ scrollBehavior: alignment as any })

              cy.get('input:first').then((el) => {
                expect(el[0].scrollIntoView).calledWith(expected)
              })
            },
            experimental: () => {
              buildAlignmentScroller(900)

              cy.get('#target').click({ scrollBehavior: alignment as any })

              expectAligned(expected as ScrollAlignment)
            },
          })
        })

        it(`resolves '${alignment}' in config`, { scrollBehavior: alignment as any }, () => {
          byDriver({
            legacy: () => {
              cy.get('input:first').then((el) => {
                cy.spy(el[0], 'scrollIntoView')
              })

              cy.get('input:first').click()

              cy.get('input:first').then((el) => {
                expect(el[0].scrollIntoView).calledWith(expected)
              })
            },
            experimental: () => {
              buildAlignmentScroller(900)

              cy.get('#target').click()

              expectAligned(expected as ScrollAlignment)
            },
          })
        })
      })
    })

    it('does not scroll when scrollBehavior is false in options', () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').then((el) => {
            cy.spy(el[0], 'scrollIntoView')
          })

          cy.get('input:first').click({ scrollBehavior: false })

          cy.get('input:first').then((el) => {
            expect(el[0].scrollIntoView).not.to.be.called
          })
        },
        experimental: () => {
          // the target is in view but not at any edge, so any alignment would scroll the container
          buildAlignmentScroller(20)

          cy.get('#target').click({ scrollBehavior: false })

          readScrollerScroll().should('deep.eq', { top: 0, left: 0 })
        },
      })
    })

    it('does not scroll when scrollBehavior is false in config', { scrollBehavior: false }, () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').then((el) => {
            cy.spy(el[0], 'scrollIntoView')
          })

          cy.get('input:first').click()

          cy.get('input:first').then((el) => {
            expect(el[0].scrollIntoView).not.to.be.called
          })
        },
        experimental: () => {
          // the target is in view but not at any edge, so any alignment would scroll the container
          buildAlignmentScroller(20)

          cy.get('#target').click()

          readScrollerScroll().should('deep.eq', { top: 0, left: 0 })
        },
      })
    })

    it('calls scrollIntoView by default', () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').then((el) => {
            cy.spy(el[0], 'scrollIntoView')
          })

          cy.get('input:first').click()

          cy.get('input:first').then((el) => {
            expect(el[0].scrollIntoView).to.be.calledWith({ block: 'start' })
          })
        },
        experimental: () => {
          buildAlignmentScroller(900)

          cy.get('#target').click()

          expectAligned({ block: 'start' })
        },
      })
    })

    it('can specify each scrollBehavior axis in options', () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').then((el) => {
            cy.spy(el[0], 'scrollIntoView')
          })

          cy.get('input:first').click({ scrollBehavior: { block: 'end', inline: 'start' } })

          cy.get('input:first').then((el) => {
            expect(el[0].scrollIntoView).calledWith({ block: 'end', inline: 'start' })
          })
        },
        experimental: () => {
          buildAlignmentScroller(900)

          cy.get('#target').click({ scrollBehavior: { block: 'end', inline: 'start' } })

          expectAligned({ block: 'end', inline: 'start' })
        },
      })
    })

    it('can specify each scrollBehavior axis in config', { scrollBehavior: { block: 'center', inline: 'start' } }, () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').then((el) => {
            cy.spy(el[0], 'scrollIntoView')
          })

          cy.get('input:first').click()

          cy.get('input:first').then((el) => {
            expect(el[0].scrollIntoView).calledWith({ block: 'center', inline: 'start' })
          })
        },
        experimental: () => {
          buildAlignmentScroller(900)

          cy.get('#target').click()

          expectAligned({ block: 'center', inline: 'start' })
        },
      })
    })

    it('replaces the configured behavior rather than merging with it', { scrollBehavior: 'bottom' }, () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').then((el) => {
            cy.spy(el[0], 'scrollIntoView')
          })

          cy.get('input:first').click({ scrollBehavior: { inline: 'start' } })

          // the configured block alignment is dropped, not inherited
          cy.get('input:first').then((el) => {
            expect(el[0].scrollIntoView).calledWith({ inline: 'start' })
          })
        },
        experimental: () => {
          buildAlignmentScroller(900)

          cy.get('#target').click({ scrollBehavior: { inline: 'start' } })

          expectAligned({ inline: 'start' })
        },
      })
    })

    it('lets a single value in options replace both axes of a per-axis config', { scrollBehavior: { block: 'center' } }, () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').then((el) => {
            cy.spy(el[0], 'scrollIntoView')
          })

          cy.get('input:first').click({ scrollBehavior: 'top' })

          cy.get('input:first').then((el) => {
            expect(el[0].scrollIntoView).calledWith({ block: 'start' })
          })
        },
        experimental: () => {
          buildAlignmentScroller(900)

          cy.get('#target').click({ scrollBehavior: 'top' })

          expectAligned({ block: 'start' })
        },
      })
    })

    it('omits axes missing from the config so the browser default applies', { scrollBehavior: { inline: 'start' } }, () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').then((el) => {
            cy.spy(el[0], 'scrollIntoView')
          })

          cy.get('input:first').click()

          cy.get('input:first').then((el) => {
            expect(el[0].scrollIntoView).calledWith({ inline: 'start' })
          })
        },
        experimental: () => {
          buildAlignmentScroller(900)

          cy.get('#target').click()

          expectAligned({ inline: 'start' })
        },
      })
    })

    it('omits axes when scrollBehavior is false in config and only inline is specified', { scrollBehavior: false }, () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').then((el) => {
            cy.spy(el[0], 'scrollIntoView')
          })

          cy.get('input:first').click({ scrollBehavior: { inline: 'start' } })

          cy.get('input:first').then((el) => {
            expect(el[0].scrollIntoView).calledWith({ inline: 'start' })
          })
        },
        experimental: () => {
          buildAlignmentScroller(900)

          cy.get('#target').click({ scrollBehavior: { inline: 'start' } })

          expectAligned({ inline: 'start' })
        },
      })
    })

    // an omitted `block` relies on `scrollIntoView` defaulting it to `start`
    it('aligns the block axis to the top when only inline is specified', () => {
      byDriver({
        legacy: () => {
          cy.viewport(600, 400)

          const $body = cy.$$('body')

          $body.children().remove()

          $('<div></div>').css({ height: '800px' }).appendTo($body)

          const $target = $('<input id="below-fold" />').appendTo($body)

          $('<div></div>').css({ height: '800px' }).appendTo($body)

          cy.get('#below-fold').click({ scrollBehavior: { inline: 'nearest' } })

          cy.then(() => {
            expect($target[0].getBoundingClientRect().top, 'target top').to.be.closeTo(0, 5)
          })
        },
        experimental: () => {
          cy.viewport(600, 400)

          cy.get('body').evaluate(([body]: HTMLElement[]) => {
            body.innerHTML = '<div style="height: 800px"></div><input id="below-fold" /><div style="height: 800px"></div>'
          })

          cy.get('#below-fold').click({ scrollBehavior: { inline: 'nearest' } })
          cy.get('#below-fold').invoke('getBoundingClientRect').its('top').should('be.closeTo', 0, 5)
        },
      })
    })

    it('can horizontally scroll an element away from a right-floating sticky element with inline: start', () => {
      byDriver({
        legacy: () => {
          cy.viewport(800, 400)

          const $body = cy.$$('body')

          $body.children().remove()

          const $container = $('<div></div>')
          .css({
            width: '512px',
            height: '128px',
            overflowX: 'scroll',
          })
          .appendTo($body)

          const $row = $('<div></div>')
          .css({
            width: '2048px',
            height: '128px',
            display: 'flex',
          })
          .appendTo($container)

          // spacer pushing the target to the right of the container's viewport
          $('<div></div>').css({ width: '512px', height: '128px' }).appendTo($row)

          const $target = $('<div></div>')
          .attr('id', 'target')
          .css({ width: '128px', height: '128px', background: 'green' })
          .appendTo($row)

          $('<div></div>').css({ width: '512px', height: '128px' }).appendTo($row)

          // a sticky element floating on the right edge of the scrollable container
          $('<div></div>')
          .attr('id', 'right-sticky')
          .css({
            position: 'sticky',
            right: '0',
            width: '256px',
            height: '128px',
            background: 'yellow',
          })
          .appendTo($row)

          const clicked = cy.stub()

          $target.on('click', clicked)

          // the default leaves the inline axis at `nearest`, which parks the target
          // under the right-sticky element where the click cannot reach it
          cy.get('#target').click({ scrollBehavior: 'start' })
          cy.then(() => {
            expect(clicked).to.be.calledOnce
          })
        },
        experimental: () => {
          cy.viewport(800, 400)

          defineWindowStub('onTargetClick', 'target:click')

          cy.get('body').evaluate(([body]: HTMLElement[]) => {
            body.innerHTML = `
              <div style="width: 512px; height: 128px; overflow-x: scroll">
                <div style="width: 2048px; height: 128px; display: flex">
                  <div style="width: 512px; height: 128px"></div>
                  <div id="target" style="width: 128px; height: 128px; background: green"></div>
                  <div style="width: 512px; height: 128px"></div>
                  <div id="right-sticky" style="position: sticky; right: 0; width: 256px; height: 128px; background: yellow"></div>
                </div>
              </div>
            `

            document.querySelector('#target')!.addEventListener('click', () => window['onTargetClick']())
          })

          // the default leaves the inline axis at `nearest`, which parks the target
          // under the right-sticky element where the click cannot reach it
          cy.get('#target').click({ scrollBehavior: 'start' })
          cy.get('@target:click').should('be.calledOnce')
        },
      })
    })

    // the scrollport of a container, asserted against instead of pixel counts
    // since the offsets are subpixel-dependent across browsers
    const scrollPort = ($container) => {
      const el = $container[0]
      const { left, top } = el.getBoundingClientRect()

      return {
        left: left + el.clientLeft,
        right: left + el.clientLeft + el.clientWidth,
        top: top + el.clientTop,
        bottom: top + el.clientTop + el.clientHeight,
      }
    }

    describe('inline axis', () => {
      // a carousel-style container: it clips horizontally and positions its
      // slides itself, so a horizontal scroll leaves the layout broken
      const buildCarousel = () => {
        const $body = cy.$$('body')

        $body.children().remove()

        const $container = $('<div></div>')
        .attr('id', 'carousel')
        .css({ width: '400px', height: '128px', overflow: 'hidden' })
        .appendTo($body)

        const $row = $('<div></div>')
        .css({ width: '1600px', height: '128px', display: 'flex' })
        .appendTo($container)

        _.times(4, (i) => {
          const $slide = $('<div></div>')
          .css({ width: '400px', height: '128px', boxSizing: 'border-box', padding: '30px' })
          .appendTo($row)

          $(`<button id="slide-btn-${i}">slide ${i}</button>`).appendTo($slide)
        })

        return $container
      }

      it('leaves the container alone when the element is already horizontally visible', () => {
        byDriver({
          legacy: () => {
            const $container = buildCarousel()

            cy.get('#slide-btn-0').click()

            cy.then(() => {
              expect($container[0].scrollLeft, 'container scrollLeft').to.eq(0)
            })
          },
          experimental: () => {
            cy.get('body').evaluate(([body]: HTMLElement[]) => {
              const slides = [0, 1, 2, 3].map((i) => `<div style="width: 400px; height: 128px; box-sizing: border-box; padding: 30px"><button id="slide-btn-${i}">slide ${i}</button></div>`).join('')

              body.innerHTML = `<div id="carousel" style="width: 400px; height: 128px; overflow: hidden"><div style="width: 1600px; height: 128px; display: flex">${slides}</div></div>`
            })

            cy.get('#slide-btn-0').click()
            cy.get('#carousel').should('have.prop', 'scrollLeft', 0)
          },
        })
      })

      // the exact offset is subpixel-dependent across browsers, so only the
      // fact that the container moved matters here
      it('scrolls the container when the inline axis is aligned explicitly', () => {
        byDriver({
          legacy: () => {
            const $container = buildCarousel()

            cy.get('#slide-btn-0').click({ scrollBehavior: { inline: 'start' } })

            cy.then(() => {
              expect($container[0].scrollLeft, 'container scrollLeft').to.be.greaterThan(0)
            })
          },
          experimental: () => {
            cy.get('body').evaluate(([body]: HTMLElement[]) => {
              const slides = [0, 1, 2, 3].map((i) => `<div style="width: 400px; height: 128px; box-sizing: border-box; padding: 30px"><button id="slide-btn-${i}">slide ${i}</button></div>`).join('')

              body.innerHTML = `<div id="carousel" style="width: 400px; height: 128px; overflow: hidden"><div style="width: 1600px; height: 128px; display: flex">${slides}</div></div>`
            })

            cy.get('#slide-btn-0').click({ scrollBehavior: { inline: 'start' } })
            cy.get('#carousel').its('scrollLeft').should('be.greaterThan', 0)
          },
        })
      })

      // a target off screen to the right of a scrollable container, so each inline
      // position lands it somewhere different
      const buildScroller = () => {
        const $body = cy.$$('body')

        $body.children().remove()

        const $container = $('<div></div>')
        .attr('id', 'scroller')
        .css({ width: '400px', height: '120px', overflowX: 'scroll' })
        .appendTo($body)

        const $row = $('<div></div>')
        .css({ width: '1600px', height: '90px', display: 'flex' })
        .appendTo($container)

        $('<div></div>').css({ width: '600px', flex: '0 0 600px' }).appendTo($row)

        const $target = $('<button id="scroller-target">target</button>')
        .css({ width: '100px', flex: '0 0 100px' })
        .appendTo($row)

        $('<div></div>').css({ width: '900px', flex: '0 0 900px' }).appendTo($row)

        return { $container, $target }
      }

      it('inline: \'start\' aligns the target\'s left edge to the container', () => {
        byDriver({
          legacy: () => {
            const { $container, $target } = buildScroller()

            cy.get('#scroller-target').click({ scrollBehavior: { inline: 'start' } })

            cy.then(() => {
              expect($target[0].getBoundingClientRect().left, 'target left').to.be.closeTo(scrollPort($container).left, 5)
            })
          },
          experimental: () => {
            cy.get('body').evaluate(([body]: HTMLElement[]) => {
              body.innerHTML = `<div id="scroller" style="width: 400px; height: 120px; overflow-x: scroll"><div style="width: 1600px; height: 90px; display: flex"><div style="width: 600px; flex: 0 0 600px"></div><button id="scroller-target" style="width: 100px; flex: 0 0 100px">target</button><div style="width: 900px; flex: 0 0 900px"></div></div></div>`
            })

            cy.get('#scroller-target').click({ scrollBehavior: { inline: 'start' } })

            readPortAndTarget('#scroller', '#scroller-target').then(({ port, target }) => {
              expect(target.left, 'target left').to.be.closeTo(port.left, 5)
            })
          },
        })
      })

      it('inline: \'end\' aligns the target\'s right edge to the container', () => {
        byDriver({
          legacy: () => {
            const { $container, $target } = buildScroller()

            cy.get('#scroller-target').click({ scrollBehavior: { inline: 'end' } })

            cy.then(() => {
              expect($target[0].getBoundingClientRect().right, 'target right').to.be.closeTo(scrollPort($container).right, 5)
            })
          },
          experimental: () => {
            cy.get('body').evaluate(([body]: HTMLElement[]) => {
              body.innerHTML = `<div id="scroller" style="width: 400px; height: 120px; overflow-x: scroll"><div style="width: 1600px; height: 90px; display: flex"><div style="width: 600px; flex: 0 0 600px"></div><button id="scroller-target" style="width: 100px; flex: 0 0 100px">target</button><div style="width: 900px; flex: 0 0 900px"></div></div></div>`
            })

            cy.get('#scroller-target').click({ scrollBehavior: { inline: 'end' } })

            readPortAndTarget('#scroller', '#scroller-target').then(({ port, target }) => {
              expect(target.right, 'target right').to.be.closeTo(port.right, 5)
            })
          },
        })
      })

      it('inline: \'center\' centers the target in the container', () => {
        byDriver({
          legacy: () => {
            const { $container, $target } = buildScroller()

            cy.get('#scroller-target').click({ scrollBehavior: { inline: 'center' } })

            cy.then(() => {
              const rect = $target[0].getBoundingClientRect()
              const { left, right } = scrollPort($container)

              expect((rect.left + rect.right) / 2, 'target center').to.be.closeTo((left + right) / 2, 5)
            })
          },
          experimental: () => {
            cy.get('body').evaluate(([body]: HTMLElement[]) => {
              body.innerHTML = `<div id="scroller" style="width: 400px; height: 120px; overflow-x: scroll"><div style="width: 1600px; height: 90px; display: flex"><div style="width: 600px; flex: 0 0 600px"></div><button id="scroller-target" style="width: 100px; flex: 0 0 100px">target</button><div style="width: 900px; flex: 0 0 900px"></div></div></div>`
            })

            cy.get('#scroller-target').click({ scrollBehavior: { inline: 'center' } })

            readPortAndTarget('#scroller', '#scroller-target').then(({ port, target }) => {
              expect((target.left + target.right) / 2, 'target center').to.be.closeTo((port.left + port.right) / 2, 5)
            })
          },
        })
      })

      it('inline: \'nearest\' scrolls an off-screen target the minimum amount', () => {
        byDriver({
          legacy: () => {
            const { $container, $target } = buildScroller()

            // the target is off screen to the right, so the minimum scroll brings its
            // right edge to the container's right edge
            cy.get('#scroller-target').click({ scrollBehavior: { inline: 'nearest' } })
            cy.then(() => {
              expect($target[0].getBoundingClientRect().right, 'target right').to.be.closeTo(scrollPort($container).right, 5)
            })
          },
          experimental: () => {
            cy.get('body').evaluate(([body]: HTMLElement[]) => {
              body.innerHTML = `<div id="scroller" style="width: 400px; height: 120px; overflow-x: scroll"><div style="width: 1600px; height: 90px; display: flex"><div style="width: 600px; flex: 0 0 600px"></div><button id="scroller-target" style="width: 100px; flex: 0 0 100px">target</button><div style="width: 900px; flex: 0 0 900px"></div></div></div>`
            })

            cy.get('#scroller-target').click({ scrollBehavior: { inline: 'nearest' } })

            readPortAndTarget('#scroller', '#scroller-target').then(({ port, target }) => {
              expect(target.right, 'target right').to.be.closeTo(port.right, 5)
            })
          },
        })
      })
    })

    describe('block axis', () => {
      // a target below the fold of a scrollable container, so each block position
      // lands it somewhere different
      const buildScroller = () => {
        const $body = cy.$$('body')

        $body.children().remove()

        const $container = $('<div></div>')
        .attr('id', 'v-scroller')
        .css({ width: '300px', height: '300px', overflowY: 'scroll' })
        .appendTo($body)

        $('<div></div>').css({ height: '600px' }).appendTo($container)

        const $target = $('<button id="v-scroller-target">target</button>')
        .css({ display: 'block', height: '40px' })
        .appendTo($container)

        $('<div></div>').css({ height: '900px' }).appendTo($container)

        return { $container, $target }
      }

      it('the default aligns the target\'s top edge to the container', () => {
        byDriver({
          legacy: () => {
            const { $container, $target } = buildScroller()

            cy.get('#v-scroller-target').click()

            cy.then(() => {
              expect($target[0].getBoundingClientRect().top, 'target top').to.be.closeTo(scrollPort($container).top, 5)
            })
          },
          experimental: () => {
            cy.get('body').evaluate(([body]: HTMLElement[]) => {
              body.innerHTML = `<div id="v-scroller" style="width: 300px; height: 300px; overflow-y: scroll"><div style="height: 600px"></div><button id="v-scroller-target" style="display: block; height: 40px">target</button><div style="height: 900px"></div></div>`
            })

            cy.get('#v-scroller-target').click()

            readPortAndTarget('#v-scroller', '#v-scroller-target').then(({ port, target }) => {
              expect(target.top, 'target top').to.be.closeTo(port.top, 5)
            })
          },
        })
      })

      it('block: \'start\' aligns the target\'s top edge to the container', () => {
        byDriver({
          legacy: () => {
            const { $container, $target } = buildScroller()

            cy.get('#v-scroller-target').click({ scrollBehavior: { block: 'start' } })

            cy.then(() => {
              expect($target[0].getBoundingClientRect().top, 'target top').to.be.closeTo(scrollPort($container).top, 5)
            })
          },
          experimental: () => {
            cy.get('body').evaluate(([body]: HTMLElement[]) => {
              body.innerHTML = `<div id="v-scroller" style="width: 300px; height: 300px; overflow-y: scroll"><div style="height: 600px"></div><button id="v-scroller-target" style="display: block; height: 40px">target</button><div style="height: 900px"></div></div>`
            })

            cy.get('#v-scroller-target').click({ scrollBehavior: { block: 'start' } })

            readPortAndTarget('#v-scroller', '#v-scroller-target').then(({ port, target }) => {
              expect(target.top, 'target top').to.be.closeTo(port.top, 5)
            })
          },
        })
      })

      it('block: \'end\' aligns the target\'s bottom edge to the container', () => {
        byDriver({
          legacy: () => {
            const { $container, $target } = buildScroller()

            cy.get('#v-scroller-target').click({ scrollBehavior: { block: 'end' } })

            cy.then(() => {
              expect($target[0].getBoundingClientRect().bottom, 'target bottom').to.be.closeTo(scrollPort($container).bottom, 5)
            })
          },
          experimental: () => {
            cy.get('body').evaluate(([body]: HTMLElement[]) => {
              body.innerHTML = `<div id="v-scroller" style="width: 300px; height: 300px; overflow-y: scroll"><div style="height: 600px"></div><button id="v-scroller-target" style="display: block; height: 40px">target</button><div style="height: 900px"></div></div>`
            })

            cy.get('#v-scroller-target').click({ scrollBehavior: { block: 'end' } })

            readPortAndTarget('#v-scroller', '#v-scroller-target').then(({ port, target }) => {
              expect(target.bottom, 'target bottom').to.be.closeTo(port.bottom, 5)
            })
          },
        })
      })

      it('block: \'center\' centers the target in the container', () => {
        byDriver({
          legacy: () => {
            const { $container, $target } = buildScroller()

            cy.get('#v-scroller-target').click({ scrollBehavior: { block: 'center' } })

            cy.then(() => {
              const rect = $target[0].getBoundingClientRect()
              const { top, bottom } = scrollPort($container)

              expect((rect.top + rect.bottom) / 2, 'target center').to.be.closeTo((top + bottom) / 2, 5)
            })
          },
          experimental: () => {
            cy.get('body').evaluate(([body]: HTMLElement[]) => {
              body.innerHTML = `<div id="v-scroller" style="width: 300px; height: 300px; overflow-y: scroll"><div style="height: 600px"></div><button id="v-scroller-target" style="display: block; height: 40px">target</button><div style="height: 900px"></div></div>`
            })

            cy.get('#v-scroller-target').click({ scrollBehavior: { block: 'center' } })

            readPortAndTarget('#v-scroller', '#v-scroller-target').then(({ port, target }) => {
              expect((target.top + target.bottom) / 2, 'target center').to.be.closeTo((port.top + port.bottom) / 2, 5)
            })
          },
        })
      })

      it('block: \'nearest\' scrolls an off-screen target the minimum amount', () => {
        byDriver({
          legacy: () => {
            const { $container, $target } = buildScroller()

            // the target is below the fold, so the minimum scroll brings its bottom
            // edge to the container's bottom edge
            cy.get('#v-scroller-target').click({ scrollBehavior: { block: 'nearest' } })
            cy.then(() => {
              expect($target[0].getBoundingClientRect().bottom, 'target bottom').to.be.closeTo(scrollPort($container).bottom, 5)
            })
          },
          experimental: () => {
            cy.get('body').evaluate(([body]: HTMLElement[]) => {
              body.innerHTML = `<div id="v-scroller" style="width: 300px; height: 300px; overflow-y: scroll"><div style="height: 600px"></div><button id="v-scroller-target" style="display: block; height: 40px">target</button><div style="height: 900px"></div></div>`
            })

            cy.get('#v-scroller-target').click({ scrollBehavior: { block: 'nearest' } })

            readPortAndTarget('#v-scroller', '#v-scroller-target').then(({ port, target }) => {
              expect(target.bottom, 'target bottom').to.be.closeTo(port.bottom, 5)
            })
          },
        })
      })
    })

    describe('Cypress.config', () => {
      afterEach(() => {
        Cypress.config('scrollBehavior', 'top')
      })

      it('accepts a per-axis value at runtime', () => {
        byDriver({
          legacy: () => {
            Cypress.config('scrollBehavior', { block: 'center', inline: 'start' })

            expect(Cypress.config('scrollBehavior')).to.deep.eq({ block: 'center', inline: 'start' })

            cy.get('input:first').then((el) => {
              cy.spy(el[0], 'scrollIntoView')
            })

            cy.get('input:first').click()

            cy.get('input:first').then((el) => {
              expect(el[0].scrollIntoView).calledWith({ block: 'center', inline: 'start' })
            })
          },
          experimental: () => {
            Cypress.config('scrollBehavior', { block: 'center', inline: 'start' })

            expect(Cypress.config('scrollBehavior')).to.deep.eq({ block: 'center', inline: 'start' })

            buildAlignmentScroller(900)

            cy.get('#target').click()

            expectAligned({ block: 'center', inline: 'start' })
          },
        })
      })

      // cast because the types already reject this; the assertion is that the
      // runtime validation rejects it too
      it('rejects a block alignment on an axis', () => {
        expect(() => Cypress.config('scrollBehavior', { block: 'top' } as any))
        .to.throw('Expected `scrollBehavior.block` to be one of these values: "center", "start", "end", "nearest" (use "start" instead of "top")')
      })
    })

    it('errors when scrollBehavior is false and element is out of view and is clicked', (done) => {
      byDriver({
        legacy: () => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.click()` failed because the center of this element is hidden from view')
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

          cy.get('input:first').click({ scrollBehavior: false, timeout: 200 })
        },
        experimental: () => {
          const scrolled = defineWindowStub('onWindowScroll', 'window:scroll')

          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.click()` failed because the center of this element is hidden from view')
            expect(scrolled).not.to.be.called

            done()
          })

          // make sure the input is out of view
          cy.get('body').evaluate(([body]: HTMLElement[]) => {
            body.insertAdjacentHTML('afterbegin', '<div style="height: 500px; border: 1px solid red; margin-top: 10px; width: 100%">Long block 5</div>')
            window.addEventListener('scroll', () => window['onWindowScroll']())
          })

          cy.get('input:first').click({ scrollBehavior: false, timeout: 200 })
        },
      })
    })
  })
})
