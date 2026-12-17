import { assertLogLength, attachListeners, defineWindowStub, expectActedWhileAnimating, spyOnDriverSetTimeout } from '../../../support/utils'
import { byDriver } from '../../../support/driver'

const { _, $ } = Cypress

// Changes the elements a selector finds in the AUT, leaving the command log as the legacy bodies' jQuery does
const changeEls = <E extends HTMLElement>(selector: string, fn: (els: E[]) => void) => {
  cy.get(selector, { log: false }).evaluate({ log: false }, fn)
}

// Prepends a checkbox with `id` to the body, covered by a span, as the legacy bodies do with jQuery
const prependCoveredCheckbox = ({ checked = false, spanText = 'span on checkbox' } = {}) => {
  cy.get('body', { log: false }).evaluate({ args: { checked, spanText }, log: false }, ([body]: HTMLElement[], { checked, spanText }) => {
    const checkbox = document.createElement('input')

    checkbox.type = 'checkbox'
    checkbox.id = 'checkbox-covered-in-span'
    checkbox.checked = checked
    body.prepend(checkbox)

    const rect = checkbox.getBoundingClientRect()
    const span = document.createElement('span')

    span.textContent = spanText
    Object.assign(span.style, { position: 'absolute', left: `${rect.left + window.scrollX}px`, top: `${rect.top + window.scrollY}px`, padding: '5px', display: 'inline-block', backgroundColor: 'yellow' })
    body.prepend(span)
  })
}

// Replaces the page with a `#target` checkbox in a container that scrolls, `offset` px down from its
// top, so where an action scrolls it shows the `block` alignment it asked for. An action's
// `scrollIntoView` runs in the agent's isolated world, where a spy in the page can't see it.
const buildScroller = (offset: number) => {
  cy.get('body', { log: false }).evaluate({ args: { offset }, log: false }, ([body]: HTMLElement[], { offset }) => {
    body.innerHTML = `<div id="scroller" style="height: 200px; overflow-y: scroll"><div style="height: ${offset}px"></div><input type="checkbox" id="target"><div style="height: 1000px"></div></div>`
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

// The center of an element in the AUT's window, where an action clicks it
const readCenter = (selector: string) => {
  return cy.get(selector, { log: false }).evaluate({ log: false }, ([el]: HTMLElement[]) => {
    const rect = el.getBoundingClientRect()

    return { x: rect.left + (rect.width / 2) + window.scrollX, y: rect.top + (rect.height / 2) + window.scrollY }
  })
}

const expectCoords = (coords: { x: number, y: number }, center: { x: number, y: number }) => {
  expect(coords.x, 'x').to.be.closeTo(center.x, 1)
  expect(coords.y, 'y').to.be.closeTo(center.y, 1)
}

describe('src/cy/commands/actions/check', () => {
  beforeEach(function () {
    cy.visit('/fixtures/dom.html')
  })

  context('#check', () => {
    it('does not change the subject', () => {
      byDriver({
        legacy: () => {
          const inputs = $('[name=colors]')

          cy.get('[name=colors]').check().then(($inputs) => {
            expect($inputs.length).to.eq(3)
            expect($inputs.toArray()).to.deep.eq(inputs.toArray())
          })
        },
        experimental: () => {
          cy.get('[name=colors]').check().should('have.length', 3).and('match', '[name=colors]')
        },
      })
    })

    it('changes the subject if specific value passed to check', () => {
      byDriver({
        legacy: () => {
          const checkboxes = $('[name=colors]')

          cy.get('[name=colors]').check(['blue', 'red']).then(($chk) => {
            expect($chk.length).to.eq(2)

            const blue = checkboxes.filter('[value=blue]')
            const red = checkboxes.filter('[value=red]')

            expect($chk.get(0)).to.eq(blue.get(0))
            expect($chk.get(1)).to.eq(red.get(0))
          })
        },
        experimental: () => {
          cy.get('[name=colors]').check(['blue', 'red']).should('have.length', 2).then(($chk) => {
            cy.wrap($chk).first().should('have.value', 'blue')
            cy.wrap($chk).last().should('have.value', 'red')
          })
        },
      })
    })

    it('filters out values which were not found', () => {
      byDriver({
        legacy: () => {
          const checkboxes = $('[name=colors]')

          cy.get('[name=colors]').check(['blue', 'purple']).then(($chk) => {
            expect($chk.length).to.eq(1)

            const blue = checkboxes.filter('[value=blue]')

            expect($chk.get(0)).to.eq(blue.get(0))
          })
        },
        experimental: () => {
          cy.get('[name=colors]').check(['blue', 'purple']).should('have.length', 1).and('have.value', 'blue')
        },
      })
    })

    it('changes the subject when matching values even if noop', () => {
      byDriver({
        legacy: () => {
          const checked = $(`<input type='checkbox' name='colors' value='blue' checked>`)

          $('[name=colors]').parent().append(checked)

          const checkboxes = $('[name=colors]')

          cy.get('[name=colors]').check('blue').then(($chk) => {
            expect($chk.length).to.eq(2)

            const blue = checkboxes.filter('[value=blue]')

            expect($chk.get(0)).to.eq(blue.get(0))
            expect($chk.get(1)).to.eq(blue.get(1))
          })
        },
        experimental: () => {
          changeEls('[name=colors]', ([checkbox]) => {
            checkbox.parentElement!.insertAdjacentHTML('beforeend', `<input type='checkbox' name='colors' value='blue' id='appended-blue' checked>`)
          })

          cy.get('[name=colors]').check('blue').should('have.length', 2).then(($chk) => {
            cy.wrap($chk).first().should('have.value', 'blue').and('not.have.id', 'appended-blue')
            cy.wrap($chk).last().should('have.id', 'appended-blue')
          })
        },
      })
    })

    it('checks a checkbox', () => {
      byDriver({
        legacy: () => {
          cy.get(':checkbox[name=\'colors\'][value=\'blue\']').check().then(($checkbox) => {
            expect($checkbox).to.be.checked
          })
        },
        experimental: () => {
          cy.get(':checkbox[name=\'colors\'][value=\'blue\']').check().should('be.checked')
        },
      })
    })

    it('checks a radio', () => {
      byDriver({
        legacy: () => {
          cy.get(':radio[name=\'gender\'][value=\'male\']').check().then(($radio) => {
            expect($radio).to.be.checked
          })
        },
        experimental: () => {
          cy.get(':radio[name=\'gender\'][value=\'male\']').check().should('be.checked')
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/19098
    it('removes indeterminate prop when checkbox is checked', () => {
      byDriver({
        legacy: () => {
          const intermediateCheckbox = $(`<input type='checkbox' name="indeterminate">`)

          intermediateCheckbox.prop('indeterminate', true)

          $('body').append(intermediateCheckbox)

          cy.get(':checkbox[name=\'indeterminate\']').check().then(($checkbox) => {
            const hasIndeterminate = $checkbox.prop('indeterminate')

            expect(hasIndeterminate).to.be.false
          })
        },
        experimental: () => {
          changeEls('body', ([body]) => {
            const checkbox = document.createElement('input')

            checkbox.type = 'checkbox'
            checkbox.name = 'indeterminate'
            checkbox.indeterminate = true
            body.append(checkbox)
          })

          cy.get(':checkbox[name=\'indeterminate\']').check().should('have.prop', 'indeterminate', false)
        },
      })
    })

    it('is a noop if already checked', () => {
      byDriver({
        legacy: () => {
          const checkbox = ':checkbox[name=\'colors\'][value=\'blue\']'

          $(checkbox).prop('checked', true)

          $(checkbox).change(() => {
            throw new Error('should not fire change event')
          })

          cy.get(checkbox).check()
        },
        experimental: () => {
          const checkbox = ':checkbox[name=\'colors\'][value=\'blue\']'

          changeEls(checkbox, ([el]: HTMLInputElement[]) => {
            el.checked = true
          })

          attachListeners(['change'])({ checkbox })

          cy.get(checkbox).check()
          cy.get(checkbox).should('be.checked')
          cy.get('@checkbox:change').should('not.be.called')
        },
      })
    })

    it('requeries if the DOM rerenders during actionability', () => {
      byDriver({
        legacy: () => {
          cy.$$('[name=colors]').first().prop('disabled', true)

          const listener = _.after(3, () => {
            cy.$$('[name=colors]').first().prop('disabled', false)

            const parent = cy.$$('[name=colors]').parent()

            parent.replaceWith(parent[0].outerHTML)
            cy.off('command:retry', listener)
          })

          cy.on('command:retry', listener)

          cy.get('[name=colors]').check().then(($inputs) => {
            $inputs.each((i, el) => {
              expect($(el)).to.be.checked
            })
          })
        },
        experimental: () => {
          changeEls('[name=colors]', ([first]: HTMLInputElement[]) => {
            first.disabled = true
            // the test can't change the AUT from a command:retry listener, so the AUT rerenders while the command retries
            setTimeout(() => {
              first.disabled = false

              const parent = first.parentElement!

              parent.replaceWith(parent.cloneNode(true))
            }, 300)
          })

          cy.get('[name=colors]').check()
          cy.get('[name=colors]:checked').should('have.length', 3)
        },
      })
    })

    // readonly should only be limited to inputs, not checkboxes
    it('can check readonly checkboxes', () => {
      byDriver({
        legacy: () => {
          cy.get('#readonly-checkbox').check().then(($checkbox) => {
            expect($checkbox).to.be.checked
          })
        },
        experimental: () => {
          cy.get('#readonly-checkbox').check().should('be.checked')
        },
      })
    })

    it('can check checkboxes with `opacity: 0`', () => {
      byDriver({
        legacy: () => {
          cy.get('[name=opacity]').check().then(($checkbox) => {
            expect($checkbox).to.be.checked
          })
        },
        experimental: () => {
          cy.get('[name=opacity]').check().should('be.checked')
        },
      })
    })

    it('does not require visibility with force: true', () => {
      byDriver({
        legacy: () => {
          const checkbox = ':checkbox[name=\'birds\']'

          $(checkbox).last().hide()

          cy.get(checkbox).check({ force: true }).then(($checkbox) => {
            expect($checkbox).to.be.checked
          })
        },
        experimental: () => {
          const checkbox = ':checkbox[name=\'birds\']'

          changeEls(checkbox, (els) => {
            els[els.length - 1].style.display = 'none'
          })

          cy.get(checkbox).check({ force: true })
          cy.get(`${checkbox}:checked`).should('have.length', 2)
        },
      })
    })

    it('can check a collection', () => {
      byDriver({
        legacy: () => {
          cy.get('[name=colors]').check().then(($inputs) => {
            $inputs.each((i, el) => {
              expect($(el)).to.be.checked
            })
          })
        },
        experimental: () => {
          cy.get('[name=colors]').check()
          cy.get('[name=colors]:checked').should('have.length', 3)
        },
      })
    })

    it('can check a specific value from a collection', () => {
      byDriver({
        legacy: () => {
          cy.get('[name=colors]').check('blue').then(($inputs) => {
            expect($inputs.filter(':checked').length).to.eq(1)
            expect($inputs.filter('[value=blue]')).to.be.checked
          })
        },
        experimental: () => {
          cy.get('[name=colors]').check('blue')
          cy.get('[name=colors]:checked').should('have.length', 1)
          cy.get('[name=colors][value=blue]').should('be.checked')
        },
      })
    })

    it('can check multiple values from a collection', () => {
      byDriver({
        legacy: () => {
          cy.get('[name=colors]').check(['blue', 'green']).then(($inputs) => {
            expect($inputs.filter(':checked').length).to.eq(2)
            expect($inputs.filter('[value=blue],[value=green]')).to.be.checked
          })
        },
        experimental: () => {
          cy.get('[name=colors]').check(['blue', 'green'])
          cy.get('[name=colors]:checked').should('have.length', 2)
          cy.get('[name=colors][value=blue]').should('be.checked')
          cy.get('[name=colors][value=green]').should('be.checked')
        },
      })
    })

    it('can forcibly click even when being covered by another element', () => {
      byDriver({
        legacy: () => {
          const checkbox = $('<input type=\'checkbox\' />').attr('id', 'checkbox-covered-in-span').prependTo($('body'))

          $('<span>span on checkbox</span>')
          .css('position', 'absolute')
          .css('left', `${checkbox.offset()?.left}px`)
          .css('top', `${checkbox.offset()?.top}px`)
          .css('padding', '5px')
          .css('display', 'inline-block')
          .css('background-color', 'yellow')
          .prependTo($('body'))

          let clicked = false

          checkbox.on('click', () => {
            clicked = true
          })

          cy.get('#checkbox-covered-in-span').check({ force: true }).then(() => {
            expect(clicked).to.be.true
          })
        },
        experimental: () => {
          prependCoveredCheckbox()
          attachListeners(['click'])({ checkbox: '#checkbox-covered-in-span' })

          cy.get('#checkbox-covered-in-span').check({ force: true })
          cy.get('@checkbox:click').should('be.called')
        },
      })
    })

    it('passes timeout and interval down to click', (done) => {
      byDriver({
        legacy: () => {
          const checkbox = $('<input type=\'checkbox\' />')
          .attr('id', 'checkbox-covered-in-span')
          .prependTo($('body'))

          $('<span>span on checkbox</span>')
          .css('position', 'absolute')
          .css('left', `${checkbox.offset()?.left}px`)
          .css('top', `${checkbox.offset()?.top}px`)
          .css('padding', '5px')
          .css('display', 'inline-block')
          .css('background-color', 'yellow')
          .prependTo($('body'))

          cy.on('command:retry', _.once((options) => {
            expect(options.timeout).to.eq(1000)
            expect(options.interval).to.eq(60)

            done()
          }))

          // @ts-expect-error: TODO: Internal types for check should accept interval
          cy.get('#checkbox-covered-in-span').check({ timeout: 1000, interval: 60 })
        },
        experimental: () => {
          prependCoveredCheckbox()

          cy.on('command:retry', _.once((options) => {
            expect(options.timeout).to.eq(1000)
            expect(options.interval).to.eq(60)

            done()
          }))

          // @ts-expect-error: TODO: Internal types for check should accept interval
          cy.get('#checkbox-covered-in-span').check({ timeout: 1000, interval: 60 })
        },
      })
    })

    it('can specify scrollBehavior in options', () => {
      byDriver({
        legacy: () => {
          cy.get(':checkbox:first').then((el) => {
            cy.spy(el[0], 'scrollIntoView')
          })

          cy.get(':checkbox:first').check({ scrollBehavior: 'bottom' })

          cy.get(':checkbox:first').then((el) => {
            expect(el[0].scrollIntoView).to.be.calledWith({ block: 'end' })
          })
        },
        experimental: () => {
          buildScroller(600)

          cy.get('#target').check({ scrollBehavior: 'bottom' })

          readTargetEdges().its('bottom').should('be.closeTo', 0, 1)
        },
      })
    })

    it('does not scroll when scrollBehavior is false in options', () => {
      byDriver({
        legacy: () => {
          cy.get(':checkbox:first').scrollIntoView()
          cy.get(':checkbox:first').then((el) => {
            cy.spy(el[0], 'scrollIntoView')
          })

          cy.get(':checkbox:first').check({ scrollBehavior: false })

          cy.get(':checkbox:first').then((el) => {
            expect(el[0].scrollIntoView).not.to.be.called
          })
        },
        experimental: () => {
          buildScroller(50)

          cy.get('#target').check({ scrollBehavior: false })

          readTargetEdges().its('scrollTop').should('eq', 0)
        },
      })
    })

    // TODO(webkit): fix+unskip
    // https://github.com/cypress-io/cypress/issues/4233
    it('can check an element behind a sticky header', { browser: '!webkit' }, () => {
      cy.viewport(400, 400)
      cy.visit('./fixtures/sticky-header.html')
      cy.get(':checkbox:first').check()
    })

    it('waits until element is no longer disabled', () => {
      byDriver({
        legacy: () => {
          const chk = $(':checkbox:first').prop('disabled', true)

          let retried = false
          let clicks = 0

          chk.on('click', () => {
            clicks += 1
          })

          cy.on('command:retry', _.after(3, () => {
            chk.prop('disabled', false)
            retried = true
          }))

          cy.get(':checkbox:first').check().then(() => {
            expect(clicks).to.eq(1)
            expect(retried).to.be.true
          })
        },
        experimental: () => {
          const retried = cy.stub()

          cy.on('command:retry', retried)

          attachListeners(['click'])({ chk: ':checkbox:first' })
          changeEls(':checkbox:first', ([chk]: HTMLInputElement[]) => {
            chk.disabled = true
            // the test can't change the AUT from a command:retry listener, so the AUT re-enables it while the command retries
            setTimeout(() => {
              chk.disabled = false
            }, 300)
          })

          cy.get(':checkbox:first').check()
          cy.get('@chk:click').should('be.calledOnce').then(() => {
            expect(retried).to.be.called
          })
        },
      })
    })

    it('can set options.waitForAnimations', () => {
      byDriver({
        legacy: () => {
          let retries = 0

          cy.on('command:retry', () => {
            retries += 1
          })

          cy.get(':checkbox:first').then(($btn) => $btn.animate({ width: '30em' }, 100)).check({ waitForAnimations: false }).then(() => {
            expect(retries).to.eq(0)
          })
        },
        experimental: () => {
          expectActedWhileAnimating(':checkbox:first', 'click', () => cy.get(':checkbox:first').check({ waitForAnimations: false }))
        },
      })
    })

    it('can set options.animationDistanceThreshold', () => {
      byDriver({
        legacy: () => {
          let retries = 0

          cy.on('command:retry', () => {
            retries += 1
          })

          cy.get(':checkbox:first').then(($btn) => $btn.animate({ width: '30em' }, 100)).check({ animationDistanceThreshold: 1000 }).then(() => {
            // One retry, because $actionability always waits for two sets of points to determine if an element is animating.
            expect(retries).to.eq(1)
          })
        },
        experimental: () => {
          expectActedWhileAnimating(':checkbox:first', 'click', () => cy.get(':checkbox:first').check({ animationDistanceThreshold: 1000 }))
        },
      })
    })

    it('delays 50ms before resolving', () => {
      byDriver({
        legacy: () => {
          let setTimeout

          cy.$$(':checkbox:first').on('change', (e) => {
            setTimeout = spyOnDriverSetTimeout()
          })

          cy.get(':checkbox:first').check().then(() => {
            expect(setTimeout).to.be.calledWith(Cypress.sinon.match.func, 50)
          })
        },
        experimental: () => {
          // NOTE: the agent checks the box in the AUT, so the driver's own setTimeout has nothing to observe
        },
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
            $(':checkbox:first').click(function () {
              _.delay(() => {
                $(this).addClass('checked')
              }, 100)
            })

            cy.get(':checkbox:first').check().should('have.class', 'checked').then(function () {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('passed')
              expect(lastLog.get('ended')).to.be.true
            })
          },
          experimental: () => {
            changeEls(':checkbox:first', ([chk]) => {
              chk.addEventListener('click', () => {
                setTimeout(() => {
                  chk.classList.add('checked')
                }, 100)
              })
            })

            cy.get(':checkbox:first').check().should('have.class', 'checked').then(function () {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('passed')
              expect(lastLog.get('ended')).to.be.true
            })
          },
        })
      })

      it('eventually passes the assertion on multiple :checkboxes', () => {
        byDriver({
          legacy: () => {
            $(':checkbox').click(function () {
              _.delay(() => {
                $(this).addClass('checked')
              }, 100)
            })

            cy.get(':checkbox').invoke('slice', 0, 2).check().should('have.class', 'checked')
          },
          experimental: () => {
            changeEls(':checkbox', (checkboxes) => {
              checkboxes.forEach((chk) => {
                chk.addEventListener('click', () => {
                  setTimeout(() => {
                    chk.classList.add('checked')
                  }, 100)
                })
              })
            })

            cy.get(':checkbox').invoke('slice', 0, 2).check().should('have.class', 'checked')
          },
        })
      })
    })

    describe('events', () => {
      it('emits click event', (done) => {
        byDriver({
          legacy: () => {
            $('[name=colors][value=blue]').click(() => {
              done()
            })

            cy.get('[name=colors]').check('blue')
          },
          experimental: () => {
            attachListeners(['click'])({ blue: '[name=colors][value=blue]' })

            cy.get('[name=colors]').check('blue')
            cy.get('@blue:click').should('be.called').then(() => done())
          },
        })
      })

      it('emits change event', (done) => {
        byDriver({
          legacy: () => {
            $('[name=colors][value=blue]').change(() => {
              done()
            })

            cy.get('[name=colors]').check('blue')
          },
          experimental: () => {
            attachListeners(['change'])({ blue: '[name=colors][value=blue]' })

            cy.get('[name=colors]').check('blue')
            cy.get('@blue:change').should('be.called').then(() => done())
          },
        })
      })

      it('emits focus event', () => {
        byDriver({
          legacy: () => {
            let focus = false

            $('[name=colors][value=blue]').focus(() => {
              focus = true
            })

            cy.get('[name=colors]')
            .check('blue')
            .then(() => {
              expect(focus).to.eq(true)
            })
          },
          experimental: () => {
            attachListeners(['focus'])({ blue: '[name=colors][value=blue]' })

            cy.get('[name=colors]')
            .check('blue')

            cy.get('@blue:focus').should('be.called')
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

        return null
      })

      it('throws when subject isnt dom', (done) => {
        cy.on('fail', () => {
          done()
        })

        cy.noop({}).check()
      })

      it('throws when subject is not in the document', (done) => {
        byDriver({
          legacy: () => {
            let checked = 0

            const checkbox = $(':checkbox:first').click((e) => {
              checked += 1
              checkbox.remove()

              return false
            })

            cy.on('fail', (err) => {
              expect(checked).to.eq(1)
              expect(err.message).to.include('`cy.check()` failed because the page updated')

              done()
            })

            cy.get(':checkbox:first').check().check()
          },
          experimental: () => {
            const checked = defineWindowStub('onCheckboxClick', 'checkbox:click')

            // a locator finds its elements again for each command, so after the checkbox is removed,
            // `:checkbox:first` would find the next checkbox, and `[name=colors][value=blue]` finds nothing
            changeEls('[name=colors][value=blue]', ([checkbox]) => {
              checkbox.addEventListener('click', (e) => {
                window['onCheckboxClick']()
                checkbox.remove()
                e.preventDefault()
              })
            })

            cy.on('fail', (err) => {
              expect(checked).to.be.calledOnce
              expect(err.message).to.include('`cy.check()` failed because it requires a DOM element')

              done()
            })

            cy.get('[name=colors][value=blue]').check().check()
          },
        })
      })

      it('throws when subject isnt a checkbox or radio', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include('`cy.check()` can only be called on `:checkbox` and `:radio`. Your subject contains a: `<form id="by-id">...</form>`')
          expect(err.docsUrl).to.include('https://on.cypress.io/check')

          done()
        })

        // this will find multiple forms
        cy.get('form').check()
      })

      it('throws when any member of the subject isnt a checkbox or radio', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include('`cy.check()` can only be called on `:checkbox` and `:radio`. Your subject contains a: `<textarea id="comments"></textarea>`')
          expect(err.docsUrl).to.include('https://on.cypress.io/check')

          done()
        })

        // find a textare which should blow up
        // the textarea is the last member of the subject
        cy.get(':checkbox,:radio,#comments').check()
      })

      it('throws when any member of the subject isnt visible', function (done) {
        byDriver({
          legacy: () => {
            const chk = $(':checkbox').first().hide()

            cy.on('fail', (err) => {
              const { lastLog } = this

              assertLogLength(this.logs, chk.length + 1)
              expect(lastLog.get('error')).to.eq(err)
              expect(err.message).to.include('`cy.check()` failed because this element is not visible')

              done()
            })

            cy.get(':checkbox:first').check()
          },
          experimental: () => {
            changeEls(':checkbox:first', ([chk]) => {
              chk.style.display = 'none'
            })

            cy.on('fail', (err) => {
              const { lastLog } = this

              assertLogLength(this.logs, 2)
              expect(lastLog.get('error')).to.eq(err)
              expect(err.message).to.include('`cy.check()` failed because this element is not visible')

              done()
            })

            cy.get(':checkbox:first').check()
          },
        })
      })

      it('throws when subject is disabled', function (done) {
        byDriver({
          legacy: () => {
            $(':checkbox:first').prop('disabled', true)

            cy.on('fail', (err) => {
              // get + type logs
              expect(this.logs.length).eq(2)
              expect(err.message).to.include('`cy.check()` failed because this element is `disabled`:\n')

              done()
            })

            cy.get(':checkbox:first').check()
          },
          experimental: () => {
            changeEls(':checkbox:first', ([chk]: HTMLInputElement[]) => {
              chk.disabled = true
            })

            cy.on('fail', (err) => {
              // get + type logs
              expect(this.logs.length).eq(2)
              expect(err.message).to.include('`cy.check()` failed because this element is `disabled`:\n')

              done()
            })

            cy.get(':checkbox:first').check()
          },
        })
      })

      it('still ensures visibility even during a noop', function (done) {
        byDriver({
          legacy: () => {
            const chk = $(':checkbox')

            chk.show().last().hide()

            cy.on('fail', (err) => {
              const { lastLog } = this

              assertLogLength(this.logs, chk.length + 1)
              expect(lastLog.get('error')).to.eq(err)
              expect(err.message).to.include('`cy.check()` failed because this element is not visible')

              done()
            })

            cy.get(':checkbox').check()
          },
          experimental: () => {
            changeEls(':checkbox', (checkboxes) => {
              checkboxes.forEach((chk) => {
                chk.style.display = ''
              })

              checkboxes[checkboxes.length - 1].style.display = 'none'
            })

            cy.get(':checkbox', { log: false }).its('length', { log: false }).then((num) => {
              cy.on('fail', (err) => {
                const { lastLog } = this

                assertLogLength(this.logs, num + 1)
                expect(lastLog.get('error')).to.eq(err)
                expect(err.message).to.include('`cy.check()` failed because this element is not visible')

                done()
              })

              cy.get(':checkbox').check()
            })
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

        cy.check()
      })

      it('throws when input cannot be clicked', function (done) {
        byDriver({
          legacy: () => {
            const checkbox = $('<input type=\'checkbox\' />').attr('id', 'checkbox-covered-in-span').prependTo($('body'))

            $('<span>span on button</span>')
            .css('position', 'absolute')
            .css('left', `${checkbox.offset()?.left}px`)
            .css('top', `${checkbox.offset()?.top}px`)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('background-color', 'yellow')
            .prependTo($('body'))

            cy.on('fail', (err) => {
              assertLogLength(this.logs, 2)
              expect(err.message).to.include('`cy.check()` failed because this element')
              expect(err.message).to.include('is being covered by another element')

              done()
            })

            cy.get('#checkbox-covered-in-span').check()
          },
          experimental: () => {
            prependCoveredCheckbox({ spanText: 'span on button' })

            cy.on('fail', (err) => {
              assertLogLength(this.logs, 2)
              expect(err.message).to.include('`cy.check()` failed because this element')
              expect(err.message).to.include('is being covered by another element')

              done()
            })

            cy.get('#checkbox-covered-in-span').check()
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

        cy.get(':checkbox:first').check().should('have.class', 'checked')
      })

      it('does not log an additional log on failure', function (done) {
        cy.on('fail', () => {
          assertLogLength(this.logs, 3)

          done()
        })

        cy.get(':checkbox:first').check().should('have.class', 'checked')
      })

      it('throws when cmd receives values but subject has no value attribute', function (done) {
        cy.get('[name=dogs]').check(['husky', 'poodle', 'on']).then(($chk) => {
          expect($chk.length).to.eq(4)
        })

        cy.on('fail', (err) => {
          expect(err.message).to.include(' cannot be checked/unchecked because it has no `value` attribute')

          done()
        })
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

        cy.get(':checkbox:first').check({ log: false })

        cy.then(function () {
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

        cy.get(':checkbox:first').check({ log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog.get('name')).to.eq('get')

          expect(hiddenLog.get('name'), 'log name').to.eq('check')
          expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
          expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(2)
        })
      })

      // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
      it('logs immediately before resolving', (done) => {
        byDriver({
          legacy: () => {
            const chk = $(':checkbox:first')

            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'check') {
                expect(log.get('state')).to.eq('pending')
                expect(log.get('$el').get(0)).to.eq(chk.get(0))

                done()
              }
            })

            cy.get(':checkbox:first').check()
          },
          experimental: () => {
            // the log keeps the subject's locator as `remoteSubject` rather than an element in $el
            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'check') {
                expect(log.get('state')).to.eq('pending')
                expect(log.remoteSubject?.selector).to.eq(':checkbox:first')

                done()
              }
            })

            cy.get(':checkbox:first').check()
          },
        })
      })

      it('snapshots before clicking', function (done) {
        byDriver({
          legacy: () => {
            $(':checkbox:first').change(() => {
              const { lastLog } = this

              expect(lastLog.get('snapshots').length).to.eq(1)
              expect(lastLog.get('snapshots')[0].name).to.eq('before')
              expect(lastLog.get('snapshots')[0].body).to.be.an('object')

              done()
            })

            cy.get(':checkbox:first').check()
          },
          experimental: () => {
            // the change handler runs in the AUT and can't read the log, so this checks the snapshot the log
            // took before the agent clicked. The server keeps the snapshot, and the log its id.
            cy.get(':checkbox:first').check().then(function () {
              const { lastLog } = this

              expect(lastLog.get('snapshots')[0].name).to.eq('before')
              expect(lastLog.get('snapshots')[0].remote).to.be.an('object')

              done()
            })
          },
        })
      })

      it('snapshots after clicking', () => {
        byDriver({
          legacy: () => {
            cy.get(':checkbox:first').check().then(function () {
              const { lastLog } = this

              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[1].name).to.eq('after')
              expect(lastLog.get('snapshots')[1].body).to.be.an('object')
            })
          },
          experimental: () => {
            cy.get(':checkbox:first').check().then(function () {
              const { lastLog } = this

              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[1].name).to.eq('after')
              expect(lastLog.get('snapshots')[1].remote).to.be.an('object')
            })
          },
        })
      })

      it('logs only 1 check event on click of 1 checkbox', () => {
        const logs: any[] = []
        const checks: any[] = []

        cy.on('log:added', (attrs, log) => {
          logs.push(log)
          if (log.get('name') === 'check') {
            checks.push(log)
          }
        })

        cy.get('[name=colors][value=blue]').check().then(() => {
          expect(logs.length).to.eq(2)
          expect(checks).to.have.length(1)
        })
      })

      it('logs only 1 check event on click of 1 radio', () => {
        const logs: any[] = []
        const radios: any[] = []

        cy.on('log:added', (attrs, log) => {
          logs.push(log)
          if (log.get('name') === 'check') {
            radios.push(log)
          }
        })

        cy.get('[name=gender][value=female]').check().then(() => {
          expect(logs.length).to.eq(2)
          expect(radios).to.have.length(1)
        })
      })

      it('logs only 1 check event on checkbox with 1 matching value arg', () => {
        const logs: any[] = []
        const checks: any[] = []

        cy.on('log:added', (attrs, log) => {
          logs.push(log)
          if (log.get('name') === 'check') {
            checks.push(log)
          }
        })

        cy.get('[name=colors]').check('blue').then(() => {
          expect(logs.length).to.eq(2)
          expect(checks).to.have.length(1)
        })
      })

      it('logs only 1 check event on radio with 1 matching value arg', () => {
        const logs: any[] = []
        const radios: any[] = []

        cy.on('log:added', (attrs, log) => {
          logs.push(log)
          if (log.get('name') === 'check') {
            radios.push(log)
          }
        })

        cy.get('[name=gender]').check('female').then(() => {
          expect(logs.length).to.eq(2)
          expect(radios).to.have.length(1)
        })
      })

      it('passes in $el', () => {
        byDriver({
          legacy: () => {
            cy.get('[name=colors][value=blue]').check().then(function ($input) {
              const { lastLog } = this

              expect(lastLog.get('$el').get(0)).to.eq($input.get(0))
            })
          },
          experimental: () => {
            cy.get('[name=colors][value=blue]').check().then(function ($input) {
              const { lastLog } = this

              // chai refuses to compare locators, since equal ones can find different elements
              expect(lastLog.remoteSubject === $input).to.be.true
            })
          },
        })
      })

      it('passes in coords', () => {
        byDriver({
          legacy: () => {
            cy.get('[name=colors][value=blue]').check().then(function ($input) {
              const { lastLog } = this
              const { fromElWindow } = Cypress.dom.getElementCoordinatesByPosition($input)

              expect(lastLog.get('coords')).to.deep.eq(fromElWindow)
            })
          },
          experimental: () => {
            cy.get('[name=colors][value=blue]').check().then(function () {
              const { lastLog } = this

              readCenter('[name=colors][value=blue]').then((center) => {
                expectCoords(lastLog.get('coords'), center)
              })
            })
          },
        })
      })

      it('ends command when checkbox is already checked', () => {
        cy.get('[name=colors][value=blue]').check().check().then(function () {
          const { lastLog } = this

          expect(lastLog.get('state')).eq('passed')
        })
      })

      it('#consoleProps', () => {
        byDriver({
          legacy: () => {
            cy.get('[name=colors][value=blue]').check().then(function ($input) {
              const { lastLog } = this

              const { fromElWindow } = Cypress.dom.getElementCoordinatesByPosition($input)
              const consoleProps = lastLog.invoke('consoleProps')

              expect(consoleProps.name).to.eq('check')
              expect(consoleProps.type).to.eq('command')
              expect(consoleProps.props['Applied To']).to.eq(lastLog.get('$el').get(0))
              expect(consoleProps.props.Elements).to.eq(1)
              expect(consoleProps.props.Coords).to.deep.eq(
                _.pick(fromElWindow, 'x', 'y'),
              )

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
          },
          experimental: () => {
            cy.get('[name=colors][value=blue]').check().then(function () {
              const { lastLog } = this
              const consoleProps = lastLog.invoke('consoleProps')

              expect(consoleProps.name).to.eq('check')
              expect(consoleProps.type).to.eq('command')
              expect(consoleProps.props['Applied To']).to.eq('<input>')
              expect(consoleProps.props.Elements).to.eq(1)

              readCenter('[name=colors][value=blue]').then((center) => {
                expectCoords(consoleProps.props.Coords, center)
              })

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
          },
        })
      })

      it('#consoleProps when checkbox is already checked', () => {
        byDriver({
          legacy: () => {
            cy.get('[name=colors][value=blue]').invoke('prop', 'checked', true).check().then(function () {
              const { lastLog } = this

              expect(lastLog.get('coords')).to.be.undefined
              expect(lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'check',
                type: 'command',
                props: {
                  'Applied To': lastLog.get('$el').get(0),
                  Elements: 1,
                  Note: 'This checkbox was already checked. No operation took place.',
                  Options: undefined,
                },
              })
            })
          },
          experimental: () => {
            changeEls('[name=colors][value=blue]', ([chk]: HTMLInputElement[]) => {
              chk.checked = true
            })

            cy.get('[name=colors][value=blue]').check().then(function () {
              const { lastLog } = this

              expect(lastLog.get('coords')).to.be.undefined
              expect(lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'check',
                type: 'command',
                props: {
                  'Applied To': '<input>',
                  Elements: 1,
                  Note: 'This checkbox was already checked. No operation took place.',
                  Options: undefined,
                },
              })
            })
          },
        })
      })

      it('#consoleProps when radio is already checked', () => {
        byDriver({
          legacy: () => {
            cy.get('[name=gender][value=male]').check().check().then(function () {
              const { lastLog } = this

              expect(lastLog.get('coords')).to.be.undefined
              expect(lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'check',
                type: 'command',
                props: {
                  'Applied To': lastLog.get('$el').get(0),
                  Elements: 1,
                  Note: 'This radio was already checked. No operation took place.',
                  Options: undefined,
                },
              })
            })
          },
          experimental: () => {
            cy.get('[name=gender][value=male]').check().check().then(function () {
              const { lastLog } = this

              expect(lastLog.get('coords')).to.be.undefined
              expect(lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'check',
                type: 'command',
                props: {
                  'Applied To': '<input>',
                  Elements: 1,
                  Note: 'This radio was already checked. No operation took place.',
                  Options: undefined,
                },
              })
            })
          },
        })
      })

      it('#consoleProps when checkbox with value is already checked', () => {
        byDriver({
          legacy: () => {
            $('[name=colors][value=blue]').prop('checked', true)

            cy.get('[name=colors]').check('blue').then(function () {
              const { lastLog } = this

              expect(lastLog.get('coords')).to.be.undefined
              expect(lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'check',
                type: 'command',
                props: {
                  'Applied To': lastLog.get('$el').get(0),
                  Elements: 1,
                  Note: 'This checkbox was already checked. No operation took place.',
                  Options: undefined,
                },
              })
            })
          },
          experimental: () => {
            changeEls('[name=colors][value=blue]', ([chk]: HTMLInputElement[]) => {
              chk.checked = true
            })

            cy.get('[name=colors]').check('blue').then(function () {
              const { lastLog } = this

              expect(lastLog.get('coords')).to.be.undefined
              expect(lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'check',
                type: 'command',
                props: {
                  'Applied To': '<input>',
                  Elements: 1,
                  Note: 'This checkbox was already checked. No operation took place.',
                  Options: undefined,
                },
              })
            })
          },
        })
      })

      it('logs deltaOptions', () => {
        cy.get('[name=colors][value=blue]').check({ force: true, timeout: 1000 }).then(function () {
          const { lastLog } = this

          expect(lastLog.get('message')).to.eq('{force: true, timeout: 1000}')
          expect(lastLog.invoke('consoleProps').props.Options).to.deep.eq({ force: true, timeout: 1000 })
        })
      })
    })
  })

  context('#uncheck', () => {
    it('does not change the subject', () => {
      byDriver({
        legacy: () => {
          const inputs = $('[name=birds]')

          cy.get('[name=birds]').uncheck().then(($inputs) => {
            expect($inputs.length).to.eq(2)
            expect($inputs.toArray()).to.deep.eq(inputs.toArray())
          })
        },
        experimental: () => {
          cy.get('[name=birds]').uncheck().should('have.length', 2).and('match', '[name=birds]')
        },
      })
    })

    it('changes the subject if specific value passed to check', () => {
      byDriver({
        legacy: () => {
          const checkboxes = $('[name=birds]')

          cy.get('[name=birds]').check(['cockatoo', 'amazon']).then(($chk) => {
            expect($chk.length).to.eq(2)

            const cockatoo = checkboxes.filter('[value=cockatoo]')
            const amazon = checkboxes.filter('[value=amazon]')

            expect($chk.get(0)).to.eq(cockatoo.get(0))
            expect($chk.get(1)).to.eq(amazon.get(0))
          })
        },
        experimental: () => {
          cy.get('[name=birds]').check(['cockatoo', 'amazon']).should('have.length', 2).then(($chk) => {
            cy.wrap($chk).first().should('have.value', 'cockatoo')
            cy.wrap($chk).last().should('have.value', 'amazon')
          })
        },
      })
    })

    it('filters out values which were not found', () => {
      byDriver({
        legacy: () => {
          const checkboxes = $('[name=birds]')

          cy.get('[name=birds]').check(['cockatoo', 'parrot']).then(($chk) => {
            expect($chk.length).to.eq(1)

            const cockatoo = checkboxes.filter('[value=cockatoo]')

            expect($chk.get(0)).to.eq(cockatoo.get(0))
          })
        },
        experimental: () => {
          cy.get('[name=birds]').check(['cockatoo', 'parrot']).should('have.length', 1).and('have.value', 'cockatoo')
        },
      })
    })

    it('changes the subject when matching values even if noop', () => {
      byDriver({
        legacy: () => {
          const checked = $('<input type=\'checkbox\' name=\'birds\' value=\'cockatoo\'>')

          $('[name=birds]').parent().append(checked)

          const checkboxes = $('[name=birds]')

          cy.get('[name=birds]').check('cockatoo').then(($chk) => {
            expect($chk.length).to.eq(2)

            const cockatoo = checkboxes.filter('[value=cockatoo]')

            expect($chk.get(0)).to.eq(cockatoo.get(0))
            expect($chk.get(1)).to.eq(cockatoo.get(1))
          })
        },
        experimental: () => {
          changeEls('[name=birds]', ([checkbox]) => {
            checkbox.parentElement!.insertAdjacentHTML('beforeend', `<input type='checkbox' name='birds' value='cockatoo' id='appended-cockatoo'>`)
          })

          cy.get('[name=birds]').check('cockatoo').should('have.length', 2).then(($chk) => {
            cy.wrap($chk).first().should('have.value', 'cockatoo').and('not.have.id', 'appended-cockatoo')
            cy.wrap($chk).last().should('have.id', 'appended-cockatoo')
          })
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/19098
    it('removes indeterminate prop when checkbox is unchecked', () => {
      byDriver({
        legacy: () => {
          const indeterminateCheckbox = $(`<input type='checkbox' name="indeterminate">`)

          indeterminateCheckbox.prop('indeterminate', true)

          $('body').append(indeterminateCheckbox)

          cy.get(':checkbox[name=\'indeterminate\']').uncheck().then(($checkbox) => {
            const hasIndeterminate = $checkbox.prop('indeterminate')

            expect(hasIndeterminate).to.be.false
          })
        },
        experimental: () => {
          changeEls('body', ([body]) => {
            const checkbox = document.createElement('input')

            checkbox.type = 'checkbox'
            checkbox.name = 'indeterminate'
            checkbox.indeterminate = true
            body.append(checkbox)
          })

          cy.get(':checkbox[name=\'indeterminate\']').uncheck().should('have.prop', 'indeterminate', false)
        },
      })
    })

    it('unchecks a checkbox', () => {
      byDriver({
        legacy: () => {
          cy.get('[name=birds][value=cockatoo]').uncheck().then(($checkbox) => {
            expect($checkbox).not.to.be.checked
          })
        },
        experimental: () => {
          cy.get('[name=birds][value=cockatoo]').uncheck().should('not.be.checked')
        },
      })
    })

    it('unchecks a checkbox by value', () => {
      byDriver({
        legacy: () => {
          cy.get('[name=birds]').uncheck('cockatoo').then(($checkbox) => {
            expect($checkbox.filter(':checked').length).to.eq(0)
            expect($checkbox.filter('[value=cockatoo]')).not.to.be.checked
          })
        },
        experimental: () => {
          cy.get('[name=birds]').uncheck('cockatoo').should('have.value', 'cockatoo').and('not.be.checked')
        },
      })
    })

    it('unchecks multiple checkboxes by values', () => {
      byDriver({
        legacy: () => {
          cy.get('[name=birds]').uncheck(['cockatoo', 'amazon']).then(($checkboxes) => {
            expect($checkboxes.filter(':checked').length).to.eq(0)
            expect($checkboxes.filter('[value=cockatoo],[value=amazon]')).not.to.be.checked
          })
        },
        experimental: () => {
          cy.get('[name=birds]').uncheck(['cockatoo', 'amazon'])
          cy.get('[name=birds]:checked').should('have.length', 0)
          cy.get('[name=birds][value=cockatoo]').should('not.be.checked')
          cy.get('[name=birds][value=amazon]').should('not.be.checked')
        },
      })
    })

    it('is a noop if already unchecked', () => {
      byDriver({
        legacy: () => {
          let checked = false
          const checkbox = '[name=birds][value=cockatoo]'

          $(checkbox).prop('checked', false).change(() => {
            checked = true
          })

          cy.get(checkbox).uncheck().then(() => {
            expect(checked).to.be.false
          })
        },
        experimental: () => {
          const checkbox = '[name=birds][value=cockatoo]'

          changeEls(checkbox, ([el]: HTMLInputElement[]) => {
            el.checked = false
          })

          attachListeners(['change'])({ checkbox })

          cy.get(checkbox).uncheck()
          cy.get(checkbox).should('not.be.checked')
          cy.get('@checkbox:change').should('not.be.called')
        },
      })
    })

    it('can forcibly click even when being covered by another element', () => {
      byDriver({
        legacy: () => {
          let clicked = false
          const checkbox = $('<input type=\'checkbox\' />').attr('id', 'checkbox-covered-in-span').prop('checked', true).prependTo($('body'))

          $('<span>span on checkbox</span>')
          .css('position', 'absolute')
          .css('left', `${checkbox.offset()?.left}px`)
          .css('top', `${checkbox.offset()?.top}px`)
          .css('padding', '5px')
          .css('display', 'inline-block')
          .css('background-color', 'yellow')
          .prependTo($('body'))

          checkbox.on('click', () => {
            clicked = true
          })

          cy.get('#checkbox-covered-in-span').uncheck({ force: true }).then(() => {
            expect(clicked).to.be.true
          })
        },
        experimental: () => {
          prependCoveredCheckbox({ checked: true })
          attachListeners(['click'])({ checkbox: '#checkbox-covered-in-span' })

          cy.get('#checkbox-covered-in-span').uncheck({ force: true })
          cy.get('@checkbox:click').should('be.called')
        },
      })
    })

    it('passes timeout and interval down to click', (done) => {
      byDriver({
        legacy: () => {
          const checkbox = $('<input type=\'checkbox\' />').attr('id', 'checkbox-covered-in-span').prop('checked', true).prependTo($('body'))

          $('<span>span on checkbox</span>')
          .css('position', 'absolute')
          .css('left', `${checkbox.offset()?.left}px`)
          .css('top', `${checkbox.offset()?.top}px`)
          .css('padding', '5px')
          .css('display', 'inline-block')
          .css('background-color', 'yellow')
          .prependTo($('body'))

          cy.on('command:retry', (options) => {
            expect(options.timeout).to.eq(1000)
            expect(options.interval).to.eq(60)

            done()
          })

          // @ts-expect-error: TODO: Internal types for uncheck should accept interval
          cy.get('#checkbox-covered-in-span').uncheck({ timeout: 1000, interval: 60 })
        },
        experimental: () => {
          prependCoveredCheckbox({ checked: true })

          cy.on('command:retry', (options) => {
            expect(options.timeout).to.eq(1000)
            expect(options.interval).to.eq(60)

            done()
          })

          // @ts-expect-error: TODO: Internal types for uncheck should accept interval
          cy.get('#checkbox-covered-in-span').uncheck({ timeout: 1000, interval: 60 })
        },
      })
    })

    it('waits until element is no longer disabled', () => {
      byDriver({
        legacy: () => {
          const chk = $(':checkbox:first').prop('checked', true).prop('disabled', true)

          let retried = false
          let clicks = 0

          chk.on('click', () => {
            clicks += 1
          })

          cy.on('command:retry', _.after(3, () => {
            chk.prop('disabled', false)
            retried = true
          }))

          cy.get(':checkbox:first').uncheck().then(() => {
            expect(clicks).to.eq(1)
            expect(retried).to.be.true
          })
        },
        experimental: () => {
          const retried = cy.stub()

          cy.on('command:retry', retried)

          attachListeners(['click'])({ chk: ':checkbox:first' })
          changeEls(':checkbox:first', ([chk]: HTMLInputElement[]) => {
            chk.checked = true
            chk.disabled = true
            // the test can't change the AUT from a command:retry listener, so the AUT re-enables it while the command retries
            setTimeout(() => {
              chk.disabled = false
            }, 300)
          })

          cy.get(':checkbox:first').uncheck()
          cy.get('@chk:click').should('be.calledOnce').then(() => {
            expect(retried).to.be.called
          })
        },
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
            $(':checkbox:first').prop('checked', true).click(function () {
              _.delay(() => {
                $(this).addClass('unchecked')
              }, 100)
            })

            cy.get(':checkbox:first').uncheck().should('have.class', 'unchecked').then(function () {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('passed')
              expect(lastLog.get('ended')).to.be.true
            })
          },
          experimental: () => {
            changeEls(':checkbox:first', ([chk]: HTMLInputElement[]) => {
              chk.checked = true
              chk.addEventListener('click', () => {
                setTimeout(() => {
                  chk.classList.add('unchecked')
                }, 100)
              })
            })

            cy.get(':checkbox:first').uncheck().should('have.class', 'unchecked').then(function () {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('passed')
              expect(lastLog.get('ended')).to.be.true
            })
          },
        })
      })
    })

    describe('events', () => {
      it('emits click event', (done) => {
        byDriver({
          legacy: () => {
            $('[name=colors][value=blue]').prop('checked', true).click(() => {
              done()
            })

            cy.get('[name=colors]').uncheck('blue')
          },
          experimental: () => {
            changeEls('[name=colors][value=blue]', ([chk]: HTMLInputElement[]) => {
              chk.checked = true
            })

            attachListeners(['click'])({ blue: '[name=colors][value=blue]' })

            cy.get('[name=colors]').uncheck('blue')
            cy.get('@blue:click').should('be.called').then(() => done())
          },
        })
      })

      it('emits change event', (done) => {
        byDriver({
          legacy: () => {
            $('[name=colors][value=blue]').prop('checked', true).change(() => {
              done()
            })

            cy.get('[name=colors]').uncheck('blue')
          },
          experimental: () => {
            changeEls('[name=colors][value=blue]', ([chk]: HTMLInputElement[]) => {
              chk.checked = true
            })

            attachListeners(['change'])({ blue: '[name=colors][value=blue]' })

            cy.get('[name=colors]').uncheck('blue')
            cy.get('@blue:change').should('be.called').then(() => done())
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

        return null
      })

      it('throws specifically on a radio', (done) => {
        cy.get(':radio').uncheck()

        cy.on('fail', (err) => {
          expect(err.message).to.include('`cy.uncheck()` can only be called on `:checkbox`.')
          expect(err.docsUrl).to.include('https://on.cypress.io/uncheck')

          done()
        })
      })

      it('throws if not a checkbox', (done) => {
        cy.noop({}).uncheck()

        cy.on('fail', () => {
          done()
        })
      })

      it('throws when any member of the subject isnt visible', function (done) {
        byDriver({
          legacy: () => {
            // grab the first 3 checkboxes.
            const chk = $(':checkbox').slice(0, 3).show()

            cy.on('fail', (err) => {
              const { lastLog } = this
              const len = (chk.length * 2) + 6

              assertLogLength(this.logs, len)
              expect(lastLog.get('error')).to.eq(err)
              expect(err.message).to.include('`cy.uncheck()` failed because this element is not visible')

              done()
            })

            cy
            .get(':checkbox').invoke('slice', 0, 3).check().last().invoke('hide')
            .get(':checkbox').invoke('slice', 0, 3).uncheck()
          },
          experimental: () => {
            // grab the first 3 checkboxes.
            changeEls(':checkbox', (checkboxes) => {
              checkboxes.slice(0, 3).forEach((chk) => {
                chk.style.display = ''
              })
            })

            cy.on('fail', (err) => {
              const { lastLog } = this
              const len = (3 * 2) + 6

              assertLogLength(this.logs, len)
              expect(lastLog.get('error')).to.eq(err)
              expect(err.message).to.include('`cy.uncheck()` failed because this element is not visible')

              done()
            })

            cy
            .get(':checkbox').invoke('slice', 0, 3).check().last().evaluate(([chk]: HTMLElement[]) => {
              chk.style.display = 'none'
            })
            .get(':checkbox').invoke('slice', 0, 3).uncheck()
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

        cy.uncheck()
      })

      it('throws when subject is not in the document', (done) => {
        byDriver({
          legacy: () => {
            let unchecked = 0

            const checkbox = $(':checkbox:first').prop('checked', true).click((e) => {
              unchecked += 1
              checkbox.prop('checked', true)
              checkbox.remove()

              return false
            })

            cy.on('fail', (err) => {
              expect(unchecked).to.eq(1)
              expect(err.message).to.include('`cy.uncheck()` failed because the page updated')

              done()
            })

            cy.get(':checkbox:first').uncheck().uncheck()
          },
          experimental: () => {
            const unchecked = defineWindowStub('onCheckboxClick', 'checkbox:click')

            // a locator finds its elements again for each command, so after the checkbox is removed,
            // `:checkbox:first` would find the next checkbox, and `[name=colors][value=blue]` finds nothing
            changeEls('[name=colors][value=blue]', ([checkbox]: HTMLInputElement[]) => {
              checkbox.checked = true
              checkbox.addEventListener('click', (e) => {
                window['onCheckboxClick']()
                checkbox.checked = true
                checkbox.remove()
                e.preventDefault()
              })
            })

            cy.on('fail', (err) => {
              expect(unchecked).to.be.calledOnce
              expect(err.message).to.include('`cy.uncheck()` failed because it requires a DOM element')

              done()
            })

            cy.get('[name=colors][value=blue]').uncheck().uncheck()
          },
        })
      })

      it('throws when input cannot be clicked', function (done) {
        byDriver({
          legacy: () => {
            const checkbox = $('<input type=\'checkbox\' />').attr('id', 'checkbox-covered-in-span').prop('checked', true).prependTo($('body'))

            $('<span>span on button</span>')
            .css('position', 'absolute')
            .css('left', `${checkbox.offset()?.left}px`)
            .css('top', `${checkbox.offset()?.top}px`)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('background-color', 'yellow')
            .prependTo($('body'))

            cy.on('fail', (err) => {
              assertLogLength(this.logs, 2)
              expect(err.message).to.include('`cy.uncheck()` failed because this element')
              expect(err.message).to.include('is being covered by another element')

              done()
            })

            cy.get('#checkbox-covered-in-span').uncheck()
          },
          experimental: () => {
            prependCoveredCheckbox({ checked: true, spanText: 'span on button' })

            cy.on('fail', (err) => {
              assertLogLength(this.logs, 2)
              expect(err.message).to.include('`cy.uncheck()` failed because this element')
              expect(err.message).to.include('is being covered by another element')

              done()
            })

            cy.get('#checkbox-covered-in-span').uncheck()
          },
        })
      })

      it('throws when subject is disabled', function (done) {
        byDriver({
          legacy: () => {
            $(':checkbox:first').prop('checked', true).prop('disabled', true)

            cy.on('fail', (err) => {
              // get + type logs
              expect(this.logs.length).eq(2)
              expect(err.message).to.include('`cy.uncheck()` failed because this element is `disabled`:\n')

              done()
            })

            cy.get(':checkbox:first').uncheck()
          },
          experimental: () => {
            changeEls(':checkbox:first', ([chk]: HTMLInputElement[]) => {
              chk.checked = true
              chk.disabled = true
            })

            cy.on('fail', (err) => {
              // get + type logs
              expect(this.logs.length).eq(2)
              expect(err.message).to.include('`cy.uncheck()` failed because this element is `disabled`:\n')

              done()
            })

            cy.get(':checkbox:first').uncheck()
          },
        })
      })

      it('eventually passes the assertion on multiple :checkboxs', () => {
        byDriver({
          legacy: () => {
            $(':checkbox').prop('checked', true).click(function () {
              _.delay(() => {
                $(this).addClass('unchecked')
              }, 100)
            })

            cy.get(':checkbox').invoke('slice', 0, 2).uncheck().should('have.class', 'unchecked')
          },
          experimental: () => {
            changeEls(':checkbox', (checkboxes: HTMLInputElement[]) => {
              checkboxes.forEach((chk) => {
                chk.checked = true
                chk.addEventListener('click', () => {
                  setTimeout(() => {
                    chk.classList.add('unchecked')
                  }, 100)
                })
              })
            })

            cy.get(':checkbox').invoke('slice', 0, 2).uncheck().should('have.class', 'unchecked')
          },
        })
      })

      it('eventually fails the assertion', function (done) {
        byDriver({
          legacy: () => {
            $(':checkbox:first').prop('checked', true)

            cy.on('fail', (err) => {
              const { lastLog } = this

              expect(err.message).to.include(lastLog.get('error').message)
              expect(err.message).not.to.include('undefined')
              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('failed')
              expect(lastLog.get('error')).to.be.an.instanceof(chai.AssertionError)

              done()
            })

            cy.get(':checkbox:first').uncheck().should('have.class', 'unchecked')
          },
          experimental: () => {
            changeEls(':checkbox:first', ([chk]: HTMLInputElement[]) => {
              chk.checked = true
            })

            cy.on('fail', (err) => {
              const { lastLog } = this

              expect(err.message).to.include(lastLog.get('error').message)
              expect(err.message).not.to.include('undefined')
              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('failed')
              expect(lastLog.get('error')).to.be.an.instanceof(chai.AssertionError)

              done()
            })

            cy.get(':checkbox:first').uncheck().should('have.class', 'unchecked')
          },
        })
      })

      it('does not log an additional log on failure', function (done) {
        cy.on('fail', () => {
          assertLogLength(this.logs, 3)

          done()
        })

        cy.get(':checkbox:first').uncheck().should('have.class', 'unchecked')
      })

      it('throws when cmd receives values but subject has no value attribute', function (done) {
        cy.get('[name=dogs]').uncheck(['husky', 'poodle', 'on']).then(($chk) => {
          expect($chk.length).to.eq(4)
        })

        cy.on('fail', (err) => {
          expect(err.message).to.include(' cannot be checked/unchecked because it has no `value` attribute')

          done()
        })
      })
    })

    describe('.log', () => {
      beforeEach(function () {
        byDriver({
          legacy: () => {
            $('[name=colors][value=blue]').prop('checked', true)

            cy.on('log:added', (attrs, log) => {
              this.lastLog = log
            })
          },
          experimental: () => {
            changeEls('[name=colors][value=blue]', ([chk]: HTMLInputElement[]) => {
              chk.checked = true
            })

            cy.on('log:added', (attrs, log) => {
              this.lastLog = log
            })
          },
        })
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get(':checkbox:first').check().uncheck({ log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog.get('name'), 'log name').to.not.eq('uncheck')
          expect(hiddenLog).to.be.undefined
        })
      })

      it('can send hidden log when protocol is enabled', function () {
        cy.state('isProtocolEnabled', true)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get(':checkbox:first').check().uncheck({ log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog.get('name'), 'log name').to.not.eq('uncheck')
          expect(hiddenLog.get('name'), 'log name').to.eq('uncheck')
          expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
          expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(2)
        })
      })

      // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
      it('logs immediately before resolving', (done) => {
        byDriver({
          legacy: () => {
            const chk = $(':checkbox:first')

            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'uncheck') {
                expect(log.get('state')).to.eq('pending')
                expect(log.get('$el').get(0)).to.eq(chk.get(0))

                done()
              }
            })

            cy.get(':checkbox:first').check().uncheck()
          },
          experimental: () => {
            // the log keeps the subject's locator as `remoteSubject` rather than an element in $el
            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'uncheck') {
                expect(log.get('state')).to.eq('pending')
                expect(log.remoteSubject?.selector).to.eq(':checkbox:first')

                done()
              }
            })

            cy.get(':checkbox:first').check().uncheck()
          },
        })
      })

      it('snapshots before unchecking', function (done) {
        byDriver({
          legacy: () => {
            $(':checkbox:first').change(() => {
              const { lastLog } = this

              expect(lastLog.get('snapshots').length).to.eq(1)
              expect(lastLog.get('snapshots')[0].name).to.eq('before')
              expect(lastLog.get('snapshots')[0].body).to.be.an('object')

              done()
            })

            cy.get(':checkbox:first').invoke('prop', 'checked', true).uncheck()
          },
          experimental: () => {
            changeEls(':checkbox:first', ([chk]: HTMLInputElement[]) => {
              chk.checked = true
            })

            // the change handler runs in the AUT and can't read the log, so this checks the snapshot the log
            // took before the agent clicked. The server keeps the snapshot, and the log its id.
            cy.get(':checkbox:first').uncheck().then(function () {
              const { lastLog } = this

              expect(lastLog.get('snapshots')[0].name).to.eq('before')
              expect(lastLog.get('snapshots')[0].remote).to.be.an('object')

              done()
            })
          },
        })
      })

      it('snapshots after unchecking', () => {
        byDriver({
          legacy: () => {
            cy.get(':checkbox:first').invoke('prop', 'checked', true).uncheck().then(function () {
              const { lastLog } = this

              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[1].name).to.eq('after')
              expect(lastLog.get('snapshots')[1].body).to.be.an('object')
            })
          },
          experimental: () => {
            changeEls(':checkbox:first', ([chk]: HTMLInputElement[]) => {
              chk.checked = true
            })

            cy.get(':checkbox:first').uncheck().then(function () {
              const { lastLog } = this

              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[1].name).to.eq('after')
              expect(lastLog.get('snapshots')[1].remote).to.be.an('object')
            })
          },
        })
      })

      it('logs only 1 uncheck event', () => {
        const logs: any[] = []
        const unchecks: any[] = []

        cy.on('log:added', (attrs, log) => {
          logs.push(log)
          if (log.get('name') === 'uncheck') {
            unchecks.push(log)
          }
        })

        cy.get('[name=colors][value=blue]').uncheck().then(() => {
          expect(logs.length).to.eq(2)
          expect(unchecks).to.have.length(1)
        })
      })

      it('logs only 1 uncheck event on uncheck with 1 matching value arg', () => {
        const logs: any[] = []
        const unchecks: any[] = []

        cy.on('log:added', (attrs, log) => {
          logs.push(log)
          if (log.get('name') === 'uncheck') {
            unchecks.push(log)
          }
        })

        cy.get('[name=colors]').uncheck('blue').then(() => {
          expect(logs.length).to.eq(2)
          expect(unchecks).to.have.length(1)
        })
      })

      it('passes in $el', () => {
        byDriver({
          legacy: () => {
            cy.get('[name=colors][value=blue]').uncheck().then(function ($input) {
              const { lastLog } = this

              expect(lastLog.get('$el').get(0)).to.eq($input.get(0))
            })
          },
          experimental: () => {
            cy.get('[name=colors][value=blue]').uncheck().then(function ($input) {
              const { lastLog } = this

              // chai refuses to compare locators, since equal ones can find different elements
              expect(lastLog.remoteSubject === $input).to.be.true
            })
          },
        })
      })

      it('ends command when checkbox is already unchecked', () => {
        byDriver({
          legacy: () => {
            cy.get('[name=colors][value=blue]').invoke('prop', 'checked', false).uncheck().then(function () {
              const { lastLog } = this

              expect(lastLog.get('state')).eq('passed')
            })
          },
          experimental: () => {
            changeEls('[name=colors][value=blue]', ([chk]: HTMLInputElement[]) => {
              chk.checked = false
            })

            cy.get('[name=colors][value=blue]').uncheck().then(function () {
              const { lastLog } = this

              expect(lastLog.get('state')).eq('passed')
            })
          },
        })
      })

      it('#consoleProps', () => {
        byDriver({
          legacy: () => {
            cy.get('[name=colors][value=blue]').uncheck().then(function ($input) {
              const { lastLog } = this
              const { fromElWindow } = Cypress.dom.getElementCoordinatesByPosition($input)
              const consoleProps = lastLog.invoke('consoleProps')

              expect(consoleProps.name).to.eq('uncheck')
              expect(consoleProps.type).to.eq('command')
              expect(consoleProps.props['Applied To']).to.eq(lastLog.get('$el').get(0))
              expect(consoleProps.props.Elements).to.eq(1)
              expect(consoleProps.props.Coords).to.deep.eq(
                _.pick(fromElWindow, 'x', 'y'),
              )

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
          },
          experimental: () => {
            cy.get('[name=colors][value=blue]').uncheck().then(function () {
              const { lastLog } = this
              const consoleProps = lastLog.invoke('consoleProps')

              expect(consoleProps.name).to.eq('uncheck')
              expect(consoleProps.type).to.eq('command')
              expect(consoleProps.props['Applied To']).to.eq('<input>')
              expect(consoleProps.props.Elements).to.eq(1)

              readCenter('[name=colors][value=blue]').then((center) => {
                expectCoords(consoleProps.props.Coords, center)
              })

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
          },
        })
      })

      it('#consoleProps when checkbox is already unchecked', () => {
        byDriver({
          legacy: () => {
            cy.get('[name=colors][value=blue]').invoke('prop', 'checked', false).uncheck().then(function () {
              const { lastLog } = this

              expect(lastLog.get('coords')).to.be.undefined
              expect(lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'uncheck',
                type: 'command',
                props: {
                  'Applied To': lastLog.get('$el').get(0),
                  Elements: 1,
                  Note: 'This checkbox was already unchecked. No operation took place.',
                  Options: undefined,
                },
              })
            })
          },
          experimental: () => {
            changeEls('[name=colors][value=blue]', ([chk]: HTMLInputElement[]) => {
              chk.checked = false
            })

            cy.get('[name=colors][value=blue]').uncheck().then(function () {
              const { lastLog } = this

              expect(lastLog.get('coords')).to.be.undefined
              expect(lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'uncheck',
                type: 'command',
                props: {
                  'Applied To': '<input>',
                  Elements: 1,
                  Note: 'This checkbox was already unchecked. No operation took place.',
                  Options: undefined,
                },
              })
            })
          },
        })
      })

      it('#consoleProps when checkbox with value is already unchecked', () => {
        byDriver({
          legacy: () => {
            cy.get('[name=colors][value=blue]').invoke('prop', 'checked', false)
            cy.get('[name=colors]').uncheck('blue').then(function () {
              const { lastLog } = this

              expect(lastLog.get('coords')).to.be.undefined
              expect(lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'uncheck',
                type: 'command',
                props: {
                  'Applied To': lastLog.get('$el').get(0),
                  Elements: 1,
                  Note: 'This checkbox was already unchecked. No operation took place.',
                  Options: undefined,
                },
              })
            })
          },
          experimental: () => {
            changeEls('[name=colors][value=blue]', ([chk]: HTMLInputElement[]) => {
              chk.checked = false
            })

            cy.get('[name=colors]').uncheck('blue').then(function () {
              const { lastLog } = this

              expect(lastLog.get('coords')).to.be.undefined
              expect(lastLog.invoke('consoleProps')).to.deep.eq({
                name: 'uncheck',
                type: 'command',
                props: {
                  'Applied To': '<input>',
                  Elements: 1,
                  Note: 'This checkbox was already unchecked. No operation took place.',
                  Options: undefined,
                },
              })
            })
          },
        })
      })

      it('logs deltaOptions', () => {
        cy.get('[name=colors][value=blue]').check().uncheck({ force: true, timeout: 1000 }).then(function () {
          const { lastLog } = this

          expect(lastLog.get('message')).to.eq('{force: true, timeout: 1000}')
          expect(lastLog.invoke('consoleProps').props.Options).to.deep.eq({ force: true, timeout: 1000 })
        })
      })
    })
  })
})
