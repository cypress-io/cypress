import {
  assertLogLength,
  SETUP_TIMEOUT,
  clickCommandLog,
  attachListeners,
  attachFocusListeners,
  attachMouseClickListeners,
  attachMouseHoverListeners,
  defineWindowStub,
  expectActedWhileAnimating,
  focusEvents,
  isFirefox,
  isWebKit,
  shouldBeCalledWithCount,
  shouldBeCalled,
  shouldBeCalledOnce,
  mouseClickEvents,
  mouseHoverEvents,
  shouldNotBeCalled,
  spyOnDriverSetTimeout,
} from '../../../support/utils'
import { byDriver } from '../../../support/driver'

const { _, $ } = Cypress

const fail = function (str) {
  throw new Error(str)
}

const overlayStyle = { position: 'fixed', top: 0, width: '100%', height: '100%', opacity: 0.5 }

const isChromium116OrLater = Cypress.isBrowser({ family: 'chromium' }) && Cypress.browserMajorVersion() >= 116

const expectCaret = (start: number) => {
  return ($el) => {
    const end = start

    expect(Cypress.dom.getSelectionBounds($el.get(0))).to.deep.eq({ start, end })
  }
}

const overlayCss = 'position: fixed; top: 0px; width: 100%; height: 100%; opacity: 0.5;'

interface RecordArgs {
  eventNames: string[]
  name: string
  once: boolean
}

// Runs in the AUT, so it can't close over anything in the spec. An Event doesn't survive JSON,
// so the stub gets its primitive fields and what the page can tell about its target.
const listen = (subject: EventTarget | EventTarget[], args: RecordArgs) => {
  const targets = Array.isArray(subject) ? subject : [subject]

  targets.forEach((target) => {
    args.eventNames.forEach((eventName) => {
      target.addEventListener(eventName, (e: any) => {
        const fields: Record<string, unknown> = {}

        for (const key in e) {
          const value = e[key]

          if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
            fields[key] = value
          }
        }

        const el = e.target
        const rect = el && typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null

        fields.isTarget = e.target === target
        fields.isView = e.view === window
        fields.targetCenter = rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null
        fields.scrollX = window.scrollX
        fields.scrollY = window.scrollY

        window[args.name](fields)
      }, { once: args.once })
    })
  })
}

// Reports each of the space-separated events on the target (a selector or 'window') to one stub
// aliased `alias`, which it returns
const recordEvents = (target: string, eventNames: string, alias: string, { once = false } = {}) => {
  const args: RecordArgs = { eventNames: eventNames.split(' '), name: `__recordEvents_${alias}`, once }
  const stub = defineWindowStub(args.name, alias)

  if (target === 'window') {
    cy.window({ log: false }).evaluate({ args, log: false }, listen)
  } else {
    cy.get(target, { log: false }).evaluate({ args, log: false }, listen)
  }

  return stub
}

// Defines stubs aliased `<name>:<event>` for the focus, click and hover events, and
// `window.__cyRecord(el, name)` in the AUT, which reports those events on `el` to them. It's for
// elements a test's own `.evaluate()` creates, which a selector can't reach before they're in the page.
const defineRecorder = (...names: string[]) => {
  const events = [...focusEvents, ...mouseClickEvents, ...mouseHoverEvents]

  names.forEach((name) => {
    events.forEach((eventName) => defineWindowStub(`__cyRecord_${name}_${eventName}`, `${name}:${eventName}`))
  })

  cy.window({ log: false }).evaluate({ args: { events }, log: false }, (win: Window, args) => {
    win['__cyRecord'] = (el: HTMLElement, name: string) => {
      args.events.forEach((eventName) => {
        el.addEventListener(eventName, (e) => {
          const fields: Record<string, unknown> = {}

          for (const key in e) {
            const value = e[key]

            if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
              fields[key] = value
            }
          }

          win[`__cyRecord_${name}_${eventName}`](fields)
        })
      })
    }
  })
}

// Calls a stub aliased `alias` `wait`ms after the first `eventName` event on the elements, once for
// the events in that time, as `_.throttle(stub, wait, { leading: false })` does. One call per
// element shows they were acted on one at a time. The throttle runs in the AUT, since calls reach a
// stub in the test asynchronously.
const recordThrottledEvents = (selector: string, eventName: string, alias: string, wait: number) => {
  const name = `__throttled_${alias}`

  defineWindowStub(name, alias)
  cy.get(selector).evaluate({ args: { eventName, name, wait } }, (els: HTMLElement[], args) => {
    let timer: ReturnType<typeof setTimeout> | undefined

    els.forEach((el) => {
      el.addEventListener(args.eventName, () => {
        if (timer) {
          return
        }

        timer = setTimeout(() => {
          timer = undefined
          window[args.name]()
        }, args.wait)
      })
    })
  })
}

const insertHtml = (selector: string, position: InsertPosition, html: string) => {
  cy.get(selector, { log: false }).evaluate({ args: { position, html }, log: false }, ([el]: HTMLElement[], args) => {
    el.insertAdjacentHTML(args.position, args.html)
  })
}

const preventDefault = (selector: string, eventName: string) => {
  cy.get(selector).evaluate({ args: { eventName } }, ([el]: HTMLElement[], args) => {
    el.addEventListener(args.eventName, (e) => e.preventDefault())
  })
}

// what the legacy tests do with `.css(overlayStyle)`
const applyOverlay = (selector: string) => {
  cy.get(selector).evaluate({ args: { overlayCss } }, ([el]: HTMLElement[], args) => {
    el.style.cssText += args.overlayCss
  })
}

const applyOverlayOn = (selector: string, eventName: string, overlaySelector: string) => {
  cy.get(selector).evaluate({ args: { eventName, overlaySelector, overlayCss } }, ([el]: HTMLElement[], args) => {
    el.addEventListener(args.eventName, () => {
      document.querySelector<HTMLElement>(args.overlaySelector)!.style.cssText += args.overlayCss
    })
  })
}

// what a jQuery handler that returns false does: prevent the default and stop propagation
const cancelEvent = (selector: string, eventName: string) => {
  cy.get(selector).evaluate({ args: { eventName } }, ([el]: HTMLElement[], args) => {
    el.addEventListener(args.eventName, (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
  })
}

// what Cypress.dom.getElementCoordinatesByPosition($el).fromElWindow gives for the element in the AUT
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

// the #btn and #cover elements that the mouse state tests build with jQuery
const btnHtml = (text = '') => `<button id="btn" style="float: left; display: block; width: 250px; height: 30px;">${text}</button>`

const coverHtml = (color: string, text = '') => `<div id="cover" style="background-color: ${color}; position: relative; height: 50px; width: 300px;">${text}</div>`

// hides or disables the target element when the event fires on the element
const onEventDo = (selector: string, eventName: string, targetSelector: string, action: 'hide' | 'disable') => {
  cy.get(selector).evaluate({ args: { eventName, targetSelector, action } }, ([el]: HTMLElement[], args) => {
    el.addEventListener(args.eventName, () => {
      const target = document.querySelector<HTMLButtonElement>(args.targetSelector)!

      if (args.action === 'hide') {
        target.style.display = 'none'
      } else {
        target.disabled = true
      }
    })
  })
}

const setValue = (selector: string, value: string) => {
  cy.get(selector).evaluate({ args: { value } }, ([el]: HTMLInputElement[], args) => {
    el.value = args.value
  })
}

const setHtml = (selector: string, html: string) => {
  cy.get(selector).evaluate({ args: { html } }, ([el]: HTMLElement[], args) => {
    el.innerHTML = args.html
  })
}

// what Cypress.dom.getSelectionBounds() reads for a [contenteditable]
const caretBounds = (selector: string) => {
  return cy.get(selector).evaluate(([el]: HTMLElement[]) => {
    const sel = document.getSelection()

    if (!sel || !sel.rangeCount) {
      return { start: 0, end: 0 }
    }

    const range = sel.getRangeAt(0)
    const preCaretRange = range.cloneRange()

    preCaretRange.selectNodeContents(el)
    preCaretRange.setEnd(range.endContainer, range.endOffset)

    const end = preCaretRange.toString().length

    preCaretRange.selectNodeContents(el)
    preCaretRange.setEnd(range.startContainer, range.startOffset)

    return { start: preCaretRange.toString().length, end }
  })
}

const setStyle = (selector: string, property: string, value: string) => {
  cy.get(selector).evaluate({ args: { property, value } }, ([el]: HTMLElement[], args) => {
    el.style[args.property] = args.value
  })
}

// the button and the span over it that the legacy tests build with jQuery
const coverButtonWithSpan = (spanCss: string) => {
  cy.get('body', { log: false }).evaluate({ args: { spanCss }, log: false }, ([body]: HTMLBodyElement[], args) => {
    const button = document.createElement('button')

    button.id = 'button-covered-in-span'
    button.textContent = 'button covered'
    body.prepend(button)

    const rect = button.getBoundingClientRect()

    body.insertAdjacentHTML('afterbegin', `<span id="span-covering-button" style="position: absolute; left: ${rect.left + window.scrollX}px; top: ${rect.top + window.scrollY}px; padding: 5px; display: inline-block; ${args.spanCss}">span on button</span>`)
  })
}

// a 100px button at the top of the body with a span inside it, positioned `dx`, `dy` from the button's corner
const buttonWithSpan = (dx: number, dy: number) => {
  cy.get('body').evaluate({ args: { dx, dy } }, ([body]: HTMLBodyElement[], args) => {
    const button = document.createElement('button')

    button.id = 'button-covered-in-span'
    button.textContent = 'button covered'
    button.style.height = '100px'
    button.style.width = '100px'
    body.prepend(button)

    const rect = button.getBoundingClientRect()

    button.insertAdjacentHTML('beforeend', `<span style="position: absolute; left: ${rect.left + window.scrollX + args.dx}px; top: ${rect.top + window.scrollY + args.dy}px; padding: 5px; display: inline-block; background-color: yellow;">span</span>`)
  })
}

// Moves the first button steadily right for a second, faster than the default distance threshold,
// and reports its clicks to a stub aliased `click`, with whether it was still animating
const animateButton = () => {
  cy.get('button:first', { timeout: SETUP_TIMEOUT }).evaluate({ timeout: SETUP_TIMEOUT }, ([button]: HTMLButtonElement[]) => {
    button.animate([{ transform: 'translateX(0px)' }, { transform: 'translateX(800px)' }], { duration: 1000, easing: 'linear' })
  })

  const click = defineWindowStub('__animatedClick', 'click')

  cy.get('button:first', { timeout: SETUP_TIMEOUT }).evaluate({ timeout: SETUP_TIMEOUT }, ([button]: HTMLButtonElement[]) => {
    button.addEventListener('click', () => {
      window['__animatedClick']({ animating: button.getAnimations().some((animation) => animation.playState === 'running') })
    })
  })

  return click
}

describe('src/cy/commands/actions/click', () => {
  beforeEach(() => {
    cy.visit('/fixtures/dom.html')
  })

  context('#click', () => {
    it('receives native click event', (done) => {
      byDriver({
        legacy: () => {
          const $btn = cy.$$('#button')

          $btn.on('click', (e) => {
            const { fromElViewport } = Cypress.dom.getElementCoordinatesByPosition($btn)

            const obj = _.pick(e.originalEvent, 'bubbles', 'cancelable', 'view', 'button', 'buttons', 'which', 'relatedTarget', 'altKey', 'ctrlKey', 'shiftKey', 'metaKey', 'detail', 'type')

            expect(obj).to.deep.eq({
              bubbles: true,
              cancelable: true,
              view: cy.state('window'),
              button: 0,
              buttons: 0,
              which: 1,
              relatedTarget: null,
              altKey: false,
              ctrlKey: false,
              shiftKey: false,
              metaKey: false,
              detail: 1,
              type: 'click',
            })

            expect(e.clientX).to.be.closeTo(fromElViewport.x, 1)
            expect(e.clientY).to.be.closeTo(fromElViewport.y, 1)

            done()
          })

          cy.get('#button').click()
        },
        experimental: () => {
          recordEvents('#button', 'click', 'click')

          cy.get('#button').click()

          cy.get('@click').should('be.calledOnce').its('firstCall.args.0').then((e) => {
            const obj = _.pick(e, 'bubbles', 'cancelable', 'isView', 'button', 'buttons', 'which', 'relatedTarget', 'altKey', 'ctrlKey', 'shiftKey', 'metaKey', 'detail', 'type')

            expect(obj).to.deep.eq({
              bubbles: true,
              cancelable: true,
              isView: true,
              button: 0,
              buttons: 0,
              which: 1,
              relatedTarget: null,
              altKey: false,
              ctrlKey: false,
              shiftKey: false,
              metaKey: false,
              detail: 1,
              type: 'click',
            })

            expect(e.clientX).to.be.closeTo(e.targetCenter.x, 1)
            expect(e.clientY).to.be.closeTo(e.targetCenter.y, 1)

            done()
          })
        },
      })
    })

    it('bubbles up native click event', (done) => {
      byDriver({
        legacy: () => {
          const click = () => {
            cy.state('window').removeEventListener('click', click)

            done()
          }

          cy.state('window').addEventListener('click', click)

          cy.get('#button').click()
        },
        experimental: () => {
          recordEvents('window', 'click', 'win:click', { once: true })

          cy.get('#button').click()
          cy.get('@win:click').should('be.calledOnce').then(() => done())
        },
      })
    })

    it('sends native mousedown event', (done) => {
      byDriver({
        legacy: () => {
          const $btn = cy.$$('#button')

          const win = cy.state('window')

          $btn.get(0).addEventListener('mousedown', (e) => {
            // calculate after scrolling
            const { fromElViewport } = Cypress.dom.getElementCoordinatesByPosition($btn)

            const obj = _.pick(e, 'bubbles', 'cancelable', 'view', 'button', 'buttons', 'which', 'relatedTarget', 'altKey', 'ctrlKey', 'shiftKey', 'metaKey', 'detail', 'type')

            expect(obj).to.deep.eq({
              bubbles: true,
              cancelable: true,
              view: win,
              button: 0,
              buttons: 1,
              which: 1,
              relatedTarget: null,
              altKey: false,
              ctrlKey: false,
              shiftKey: false,
              metaKey: false,
              detail: 1,
              type: 'mousedown',
            })

            expect(e.clientX).to.be.closeTo(fromElViewport.x, 1)
            expect(e.clientY).to.be.closeTo(fromElViewport.y, 1)

            done()
          })

          cy.get('#button').click()
        },
        experimental: () => {
          recordEvents('#button', 'mousedown', 'mousedown')

          cy.get('#button').click()

          cy.get('@mousedown').should('be.calledOnce').its('firstCall.args.0').then((e) => {
            const obj = _.pick(e, 'bubbles', 'cancelable', 'isView', 'button', 'buttons', 'which', 'relatedTarget', 'altKey', 'ctrlKey', 'shiftKey', 'metaKey', 'detail', 'type')

            expect(obj).to.deep.eq({
              bubbles: true,
              cancelable: true,
              isView: true,
              button: 0,
              buttons: 1,
              which: 1,
              relatedTarget: null,
              altKey: false,
              ctrlKey: false,
              shiftKey: false,
              metaKey: false,
              detail: 1,
              type: 'mousedown',
            })

            expect(e.clientX).to.be.closeTo(e.targetCenter.x, 1)
            expect(e.clientY).to.be.closeTo(e.targetCenter.y, 1)

            done()
          })
        },
      })
    })

    it('sends native mouseup event', (done) => {
      byDriver({
        legacy: () => {
          const $btn = cy.$$('#button')

          const win = cy.state('window')

          $btn.get(0).addEventListener('mouseup', (e) => {
            const { fromElViewport } = Cypress.dom.getElementCoordinatesByPosition($btn)

            const obj = _.pick(e, 'bubbles', 'cancelable', 'view', 'button', 'buttons', 'which', 'relatedTarget', 'altKey', 'ctrlKey', 'shiftKey', 'metaKey', 'detail', 'type')

            expect(obj).to.deep.eq({
              bubbles: true,
              cancelable: true,
              view: win,
              button: 0,
              buttons: 0,
              which: 1,
              relatedTarget: null,
              altKey: false,
              ctrlKey: false,
              shiftKey: false,
              metaKey: false,
              detail: 1,
              type: 'mouseup',
            })

            expect(e.clientX).to.be.closeTo(fromElViewport.x, 1)
            expect(e.clientY).to.be.closeTo(fromElViewport.y, 1)

            done()
          })

          cy.get('#button').click()
        },
        experimental: () => {
          recordEvents('#button', 'mouseup', 'mouseup')

          cy.get('#button').click()

          cy.get('@mouseup').should('be.calledOnce').its('firstCall.args.0').then((e) => {
            const obj = _.pick(e, 'bubbles', 'cancelable', 'isView', 'button', 'buttons', 'which', 'relatedTarget', 'altKey', 'ctrlKey', 'shiftKey', 'metaKey', 'detail', 'type')

            expect(obj).to.deep.eq({
              bubbles: true,
              cancelable: true,
              isView: true,
              button: 0,
              buttons: 0,
              which: 1,
              relatedTarget: null,
              altKey: false,
              ctrlKey: false,
              shiftKey: false,
              metaKey: false,
              detail: 1,
              type: 'mouseup',
            })

            expect(e.clientX).to.be.closeTo(e.targetCenter.x, 1)
            expect(e.clientY).to.be.closeTo(e.targetCenter.y, 1)

            done()
          })
        },
      })
    })

    it('sends mousedown, mouseup, click events in order', () => {
      byDriver({
        legacy: () => {
          const events: any[] = []

          const $btn = cy.$$('#button')

          _.each('mousedown mouseup click'.split(' '), (event) => {
            $btn.get(0).addEventListener(event, () => {
              events.push(event)
            })
          })

          cy.get('#button').click().then(() => {
            expect(events).to.deep.eq(['mousedown', 'mouseup', 'click'])
          })
        },
        experimental: () => {
          recordEvents('#button', 'mousedown mouseup click', 'events')

          cy.get('#button').click()

          cy.get('@events').should('have.callCount', 3).its('args').then((args) => {
            expect(_.map(args, '0.type')).to.deep.eq(['mousedown', 'mouseup', 'click'])
          })
        },
      })
    })

    it('sends pointer and mouse events in order', () => {
      byDriver({
        legacy: () => {
          const events: any[] = []
          const $btn = cy.$$('#button')

          _.each('pointerdown mousedown pointerup mouseup click'.split(' '), (event) => {
            $btn.get(0).addEventListener(event, () => {
              events.push(event)
            })
          })

          cy.get('#button').click().then(() => {
            expect(events).to.deep.eq(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
          })
        },
        experimental: () => {
          recordEvents('#button', 'pointerdown mousedown pointerup mouseup click', 'events')

          cy.get('#button').click()

          cy.get('@events').should('have.callCount', 5).its('args').then((args) => {
            expect(_.map(args, '0.type')).to.deep.eq(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
          })
        },
      })
    })

    it('records correct clientX when el scrolled', (done) => {
      byDriver({
        legacy: () => {
          const $btn = $(`<button id='scrolledBtn' style='position: absolute; top: 1600px; left: 1200px; width: 100px;'>foo</button>`).appendTo(cy.$$('body'))

          const win = cy.state('window')

          $btn.get(0).addEventListener('click', (e) => {
            const { fromElViewport } = Cypress.dom.getElementCoordinatesByPosition($btn)

            expect(win.scrollX).to.be.gt(0)
            expect(e.clientX).to.be.closeTo(fromElViewport.x, 1)

            done()
          })

          cy.get('#scrolledBtn').click()
        },
        experimental: () => {
          insertHtml('body', 'beforeend', `<button id='scrolledBtn' style='position: absolute; top: 1600px; left: 1200px; width: 100px;'>foo</button>`)
          recordEvents('#scrolledBtn', 'click', 'click')

          cy.get('#scrolledBtn').click()

          cy.get('@click').should('be.calledOnce').its('firstCall.args.0').then((e) => {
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
          const $btn = $(`<button id='scrolledBtn' style='position: absolute; top: 1600px; left: 1200px; width: 100px;'>foo</button>`).appendTo(cy.$$('body'))

          const win = cy.state('window')

          $btn.get(0).addEventListener('click', (e) => {
            const { fromElViewport } = Cypress.dom.getElementCoordinatesByPosition($btn)

            expect(win.scrollY).to.be.gt(0)
            expect(e.clientY).to.be.closeTo(fromElViewport.y, 1)

            done()
          })

          cy.get('#scrolledBtn').click()
        },
        experimental: () => {
          insertHtml('body', 'beforeend', `<button id='scrolledBtn' style='position: absolute; top: 1600px; left: 1200px; width: 100px;'>foo</button>`)
          recordEvents('#scrolledBtn', 'click', 'click')

          cy.get('#scrolledBtn').click()

          cy.get('@click').should('be.calledOnce').its('firstCall.args.0').then((e) => {
            expect(e.scrollY).to.be.gt(0)
            expect(e.clientY).to.be.closeTo(e.targetCenter.y, 1)

            done()
          })
        },
      })
    })

    it('will send all events even mousedown is defaultPrevented', () => {
      byDriver({
        legacy: () => {
          const $btn = cy.$$('#button')

          $btn.get(0).addEventListener('mousedown', (e) => {
            e.preventDefault()
            expect(e.defaultPrevented).to.be.true
          })

          attachMouseClickListeners({ $btn })

          cy.get('#button').click().should('not.have.focus')

          cy.getAll('$btn', 'pointerdown mousedown pointerup mouseup click').each(shouldBeCalled)
        },
        experimental: () => {
          preventDefault('#button', 'mousedown')
          attachMouseClickListeners({ $btn: '#button' })

          cy.get('#button').click().should('not.have.focus')

          cy.getAll('$btn', 'pointerdown mousedown pointerup mouseup click').each(shouldBeCalled)
          cy.get('@$btn:mousedown').its('firstCall.args.0.defaultPrevented').should('be.true')
        },
      })
    })

    it('will not send mouseEvents/focus if pointerdown is defaultPrevented', () => {
      byDriver({
        legacy: () => {
          const $btn = cy.$$('#button')

          const onEvent = cy.stub().callsFake((e) => {
            e.preventDefault()
            expect(e.defaultPrevented).to.be.true
          })

          $btn.get(0).addEventListener('pointerdown', onEvent)

          attachMouseClickListeners({ $btn })

          // uncomment to manually test
          // cy.wrap(onEvent).should('be.called')
          cy.get('#button').click().should('not.have.focus')

          cy.getAll('$btn', 'pointerdown pointerup click').each(shouldBeCalledOnce)
          cy.getAll('$btn', 'mousedown mouseup').each(shouldNotBeCalled)
        },
        experimental: () => {
          preventDefault('#button', 'pointerdown')
          attachMouseClickListeners({ $btn: '#button' })

          cy.get('#button').click().should('not.have.focus')

          cy.getAll('$btn', 'pointerdown pointerup click').each(shouldBeCalledOnce)
          cy.get('@$btn:pointerdown').its('firstCall.args.0.defaultPrevented').should('be.true')
          cy.getAll('$btn', 'mousedown mouseup').each(shouldNotBeCalled)
        },
      })
    })

    it('sends a click event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#button').click(() => {
            done()
          })

          cy.get('#button').click()
        },
        experimental: () => {
          attachListeners(['click'])({ button: '#button' })

          cy.get('#button').click()
          cy.get('@button:click').should('be.called').then(() => done())
        },
      })
    })

    it('returns the original subject', () => {
      byDriver({
        legacy: () => {
          const button = cy.$$('#button')

          cy.get('#button').click().then(($button) => {
            expect($button[0]).to.eq(button[0])
          })
        },
        experimental: () => {
          cy.get('#button').click().should('have.id', 'button')
        },
      })
    })

    it('causes focusable elements to receive focus', () => {
      byDriver({
        legacy: () => {
          const el = cy.$$(':text:first')

          attachFocusListeners({ el })

          cy.get(':text:first').click().should('have.focus')

          cy.getAll('el', 'focus focusin').each(shouldBeCalledOnce)
        },
        experimental: () => {
          attachFocusListeners({ el: ':text:first' })

          cy.get(':text:first').click().should('have.focus')

          cy.getAll('el', 'focus focusin').each(shouldBeCalledOnce)
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/24900
    it('retains focus after clicking', () => {
      byDriver({
        legacy: () => {
          cy.$$('#button').on('blur', cy.stub().as('blur'))

          cy.get('#button').click()
          cy.get('@blur').should('not.be.called')
        },
        experimental: () => {
          attachListeners(['blur'])({ button: '#button' })

          cy.get('#button').click().should('have.focus')
          cy.get('@button:blur').should('not.be.called')
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/5430
    it('does not attempt to click element outside viewport', (done) => {
      byDriver({
        legacy: () => {
          cy.timeout(100)
          cy.on('fail', (err) => {
            expect(err.message).contain('id="email-with-value"')
            expect(err.message).contain('hidden from view')
            done()
          })

          cy.$$('#tabindex').css(overlayStyle)
          cy.get('#email-with-value').click()
        },
        experimental: () => {
          cy.timeout(100)
          cy.on('fail', (err) => {
            expect(err.message).contain('id="email-with-value"')
            expect(err.message).contain('hidden from view')
            done()
          })

          applyOverlay('#tabindex')
          cy.get('#email-with-value').click()
        },
      })
    })

    it('can click element outside viewport with force:true', () => {
      byDriver({
        legacy: () => {
          cy.$$('#tabindex').css(overlayStyle)
          cy.get('#email-with-value').click({ force: true })
        },
        experimental: () => {
          applyOverlay('#tabindex')
          cy.get('#email-with-value').click({ force: true })
        },
      })
    })

    it('does not fire a focus, mouseup, or click event when element has been removed on mousedown', () => {
      byDriver({
        legacy: () => {
          const $btn = cy.$$('button:first')

          $btn.on('mousedown', function () {
            // synchronously remove this button
            $(this).remove()
          })

          $btn.on('focus', () => {
            fail('should not have gotten focus')
          })

          $btn.on('focusin', () => {
            fail('should not have gotten focusin')
          })

          $btn.on('mouseup', () => {
            fail('should not have gotten mouseup')
          })

          $btn.on('click', () => {
            fail('should not have gotten click')
          })

          cy.contains('button').click()
        },
        experimental: () => {
          recordEvents('button:first', 'mousedown', 'mousedown')
          recordEvents('button:first', 'focus focusin mouseup click', 'unexpected')
          cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
            // synchronously remove this button
            button.addEventListener('mousedown', () => button.remove())
          })

          cy.contains('button').click()

          cy.get('@mousedown').should('be.calledOnce')
          cy.get('@unexpected').should('not.be.called')
        },
      })
    })

    it('events when element removed on pointerdown', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$('button:first').css({ transform: 'translateY(-50px)' })
          const div = cy.$$('div#tabindex')

          attachFocusListeners({ btn })
          attachMouseClickListeners({ btn, div })
          attachMouseHoverListeners({ btn, div })

          btn.on('pointerdown', () => {
            // synchronously remove this button
            btn.remove()
          })

          cy.contains('button').click()

          cy.getAll('btn', 'pointerdown').each(shouldBeCalled)
          cy.getAll('btn', 'mousedown mouseup').each(shouldNotBeCalled)
          cy.getAll('div', 'pointerover pointerenter mouseover mouseenter pointerup mouseup').each(shouldBeCalled)
        },
        experimental: () => {
          cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
            button.style.transform = 'translateY(-50px)'
          })

          attachFocusListeners({ btn: 'button:first' })
          attachMouseClickListeners({ btn: 'button:first', div: 'div#tabindex' })
          attachMouseHoverListeners({ btn: 'button:first', div: 'div#tabindex' })

          cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
            // synchronously remove this button
            button.addEventListener('pointerdown', () => button.remove())
          })

          cy.contains('button').click()

          cy.getAll('btn', 'pointerdown').each(shouldBeCalled)
          cy.getAll('div', 'pointerover pointerenter mouseover mouseenter pointerup mouseup').each(shouldBeCalled)
          cy.getAll('btn', 'mousedown mouseup').each(shouldNotBeCalled)
        },
      })
    })

    it('events when element removed on pointerover', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$('button:first').css({ transform: 'translateY(-50px)' })
          const div = cy.$$('div#tabindex')

          // attachFocusListeners({ btn })
          attachMouseClickListeners({ btn, div })
          attachMouseHoverListeners({ btn, div })

          btn.on('pointerover', () => {
            // synchronously remove this button
            btn.remove()
          })

          cy.contains('button').click()

          cy.getAll('btn', 'pointerover pointerenter').each(shouldBeCalled)
          cy.getAll('btn', 'pointerdown mousedown mouseover mouseenter').each(shouldNotBeCalled)
          cy.getAll('div', 'pointerover pointerenter pointerdown mousedown pointerup mouseup click').each(shouldBeCalled)
        },
        experimental: () => {
          cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
            button.style.transform = 'translateY(-50px)'
          })

          attachMouseClickListeners({ btn: 'button:first', div: 'div#tabindex' })
          attachMouseHoverListeners({ btn: 'button:first', div: 'div#tabindex' })

          cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
            // synchronously remove this button
            button.addEventListener('pointerover', () => button.remove())
          })

          cy.contains('button').click()

          // jQuery drops the legacy test's handlers along with the button, but a native listener
          // stays, so it also hears the mouseover and mouseenter the click had already queued for it
          cy.getAll('btn', 'pointerover pointerenter mouseover mouseenter').each(shouldBeCalled)
          cy.getAll('div', 'pointerover pointerenter pointerdown mousedown pointerup mouseup click').each(shouldBeCalled)
          cy.getAll('btn', 'pointerdown mousedown').each(shouldNotBeCalled)
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/5459
    it('events when element moved on mousedown', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$('button:first')
          const div = cy.$$('div#tabindex')
          const root = cy.$$('#dom')

          attachFocusListeners({ btn, div })
          attachMouseClickListeners({ btn, div, root })
          attachMouseHoverListeners({ btn, div })

          const onEvent = cy.stub().callsFake(() => {
            div.css(overlayStyle)
          })

          btn.on('mousedown', onEvent)

          // uncomment to manually test
          // cy.wrap(onEvent).should('be.called')
          cy.contains('button').click()

          cy.getAll('btn', 'mouseover mouseenter mousedown focus').each(shouldBeCalled)
          cy.getAll('btn', 'click mouseup').each(shouldNotBeCalled)
          cy.getAll('div', 'mouseover mouseenter mouseup').each(shouldBeCalled)
          cy.getAll('div', 'click focus').each(shouldNotBeCalled)
          cy.getAll('root', 'click').each(shouldBeCalled)
        },
        experimental: () => {
          attachFocusListeners({ btn: 'button:first', div: 'div#tabindex' })
          attachMouseClickListeners({ btn: 'button:first', div: 'div#tabindex', root: '#dom' })
          attachMouseHoverListeners({ btn: 'button:first', div: 'div#tabindex' })

          applyOverlayOn('button:first', 'mousedown', 'div#tabindex')

          cy.contains('button').click()

          cy.getAll('btn', 'mouseover mouseenter mousedown focus').each(shouldBeCalled)
          cy.getAll('div', 'mouseover mouseenter mouseup').each(shouldBeCalled)
          cy.getAll('root', 'click').each(shouldBeCalled)
          cy.getAll('btn', 'click mouseup').each(shouldNotBeCalled)
          cy.getAll('div', 'click focus').each(shouldNotBeCalled)
        },
      })
    })

    it('events when element moved on mouseup', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$('button:first')
          const div = cy.$$('div#tabindex')

          attachFocusListeners({ btn, div })
          attachMouseClickListeners({ btn, div })
          attachMouseHoverListeners({ btn, div })

          const onEvent = cy.stub().callsFake(() => {
            div.css(overlayStyle)
          })

          btn.on('mouseup', onEvent)

          // uncomment to manually test
          // cy.wrap(onEvent).should('be.called')
          cy.contains('button').click()

          cy.getAll('btn', 'mouseover mouseenter mousedown focus click mouseup').each(shouldBeCalled)
          cy.getAll('div', 'mouseover mouseenter').each(shouldBeCalled)
          cy.getAll('div', 'focus click mouseup mousedown').each(shouldNotBeCalled)
        },
        experimental: () => {
          attachFocusListeners({ btn: 'button:first', div: 'div#tabindex' })
          attachMouseClickListeners({ btn: 'button:first', div: 'div#tabindex' })
          attachMouseHoverListeners({ btn: 'button:first', div: 'div#tabindex' })

          applyOverlayOn('button:first', 'mouseup', 'div#tabindex')

          cy.contains('button').click()

          cy.getAll('btn', 'mouseover mouseenter mousedown focus click mouseup').each(shouldBeCalled)
          cy.getAll('div', 'mouseover mouseenter').each(shouldBeCalled)
          cy.getAll('div', 'focus click mouseup mousedown').each(shouldNotBeCalled)
        },
      })
    })

    it('events when element moved on click', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$('button:first')
          const div = cy.$$('div#tabindex')

          attachFocusListeners({ btn, div })
          attachMouseClickListeners({ btn, div })
          attachMouseHoverListeners({ btn, div })

          const onEvent = cy.stub().callsFake(() => {
            div.css(overlayStyle)
          })

          btn.on('click', onEvent)

          // uncomment to manually test
          // cy.wrap(onEvent).should('be.called')
          cy.contains('button').click()

          cy.getAll('btn', 'mouseover mouseenter mousedown focus click mouseup').each(shouldBeCalled)
          cy.getAll('div', 'focus click mouseup mousedown').each(shouldNotBeCalled)
        },
        experimental: () => {
          attachFocusListeners({ btn: 'button:first', div: 'div#tabindex' })
          attachMouseClickListeners({ btn: 'button:first', div: 'div#tabindex' })
          attachMouseHoverListeners({ btn: 'button:first', div: 'div#tabindex' })

          applyOverlayOn('button:first', 'click', 'div#tabindex')

          cy.contains('button').click()

          cy.getAll('btn', 'mouseover mouseenter mousedown focus click mouseup').each(shouldBeCalled)
          cy.getAll('div', 'focus click mouseup mousedown').each(shouldNotBeCalled)
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/5578
    it('click when mouseup el is child of mousedown el', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$('button:first')
          const span = $('<span>foooo</span>')

          attachFocusListeners({ btn, span })
          attachMouseClickListeners({ btn, span })
          attachMouseHoverListeners({ btn, span })

          const onEvent = cy.stub().callsFake(() => {
            // clicked = true
            btn.html('')
            btn.append(span)
          })

          btn.on('mousedown', onEvent)

          // uncomment to manually test
          // cy.wrap(onEvent).should('be.called')
          cy.contains('button').click()

          cy.getAll('btn', 'mousedown focus click mouseup').each(shouldBeCalled)
          cy.getAll('span', 'mouseup').each(shouldBeCalled)
          cy.getAll('span', 'focus click mousedown').each(shouldNotBeCalled)
        },
        experimental: () => {
          attachFocusListeners({ btn: 'button:first' })
          attachMouseClickListeners({ btn: 'button:first' })
          attachMouseHoverListeners({ btn: 'button:first' })
          defineRecorder('span')

          cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
            const span = document.createElement('span')

            span.textContent = 'foooo'
            window['__cyRecord'](span, 'span')

            button.addEventListener('mousedown', () => {
              button.innerHTML = ''
              button.append(span)
            })
          })

          cy.contains('button').click()

          cy.getAll('btn', 'mousedown focus click mouseup').each(shouldBeCalled)
          cy.getAll('span', 'mouseup').each(shouldBeCalled)
          cy.getAll('span', 'focus click mousedown').each(shouldNotBeCalled)
        },
      })
    })

    it('click when mousedown el is child of mouseup el', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$('button:first')
          const span = $('<span>foooo</span>')

          attachFocusListeners({ btn, span })
          attachMouseClickListeners({ btn, span })
          attachMouseHoverListeners({ btn, span })

          btn.html('')
          btn.append(span)

          const onEvent = cy.stub().callsFake(() => {
            span.css({ marginLeft: 50 })
          })

          btn.on('mousedown', onEvent)

          cy.get('button:first').click()

          cy.getAll('btn', 'mousedown focus click mouseup').each(shouldBeCalled)
          cy.getAll('span', 'mousedown').each(shouldBeCalled)
          cy.getAll('span', 'focus click mouseup').each(shouldNotBeCalled)
        },
        experimental: () => {
          cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
            button.innerHTML = '<span>foooo</span>'
          })

          attachFocusListeners({ btn: 'button:first', span: 'button:first span' })
          attachMouseClickListeners({ btn: 'button:first', span: 'button:first span' })
          attachMouseHoverListeners({ btn: 'button:first', span: 'button:first span' })

          cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
            button.addEventListener('mousedown', () => {
              button.querySelector('span')!.style.marginLeft = '50px'
            })
          })

          cy.get('button:first').click()

          cy.getAll('btn', 'mousedown focus click mouseup').each(shouldBeCalled)
          cy.getAll('span', 'mousedown').each(shouldBeCalled)
          cy.getAll('span', 'focus click mouseup').each(shouldNotBeCalled)
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/6923
    it('no click when mouseUpPhase targetEl is detached', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$('button:first')
          const span1 = $('<span>foooo</span>')
          const span2 = $('<span>baaaar</span>')

          attachFocusListeners({ btn, span1, span2 })
          attachMouseClickListeners({ btn, span1, span2 })
          attachMouseHoverListeners({ btn, span1, span2 })

          btn.html('')
          btn.append(span1)

          const onEvent = cy.stub().callsFake(() => {
            span1.hide()
            btn.append(span2)
          })

          btn.on('mousedown', onEvent)
          btn.on('mouseup', () => {
            span2.remove()
          })

          // uncomment to manually test
          // cy.wrap(onEvent).should('be.called')
          cy.get('button:first').click()

          cy.getAll('btn', 'mouseenter mousedown mouseup focus').each(shouldBeCalled)
          cy.getAll('btn', 'click').each(shouldNotBeCalled)
          cy.getAll('span1', 'mouseover mouseenter mousedown').each(shouldBeCalled)
          cy.getAll('span1', 'focus click mouseup').each(shouldNotBeCalled)
          cy.getAll('span2', 'mouseup mouseover mouseenter').each(shouldBeCalled)
          cy.getAll('span2', 'focus click mousedown').each(shouldNotBeCalled)
        },
        experimental: () => {
          attachFocusListeners({ btn: 'button:first' })
          attachMouseClickListeners({ btn: 'button:first' })
          attachMouseHoverListeners({ btn: 'button:first' })
          defineRecorder('span1', 'span2')

          cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
            const span1 = document.createElement('span')
            const span2 = document.createElement('span')

            span1.textContent = 'foooo'
            span2.textContent = 'baaaar'
            window['__cyRecord'](span1, 'span1')
            window['__cyRecord'](span2, 'span2')

            button.innerHTML = ''
            button.append(span1)

            button.addEventListener('mousedown', () => {
              span1.style.display = 'none'
              button.append(span2)
            })

            button.addEventListener('mouseup', () => {
              span2.remove()
            })
          })

          cy.get('button:first').click()

          cy.getAll('btn', 'mouseenter mousedown mouseup focus').each(shouldBeCalled)
          cy.getAll('span1', 'mouseover mouseenter mousedown').each(shouldBeCalled)
          cy.getAll('span2', 'mouseup mouseover mouseenter').each(shouldBeCalled)
          cy.getAll('btn', 'click').each(shouldNotBeCalled)
          cy.getAll('span1', 'focus click mouseup').each(shouldNotBeCalled)
          cy.getAll('span2', 'focus click mousedown').each(shouldNotBeCalled)
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/28788
    it('no click when element is disabled', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$('button:first')
          const span = $('<span>foooo</span>')

          attachFocusListeners({ btn, span })
          attachMouseClickListeners({ btn, span })
          attachMouseHoverListeners({ btn, span })

          btn.html('')
          btn.prop('disabled', true)
          btn.append(span)

          cy.get('button:first span').click()

          if (isChromium116OrLater) {
            cy.getAll('btn', 'mouseenter mousedown mouseup').each(shouldBeCalled)
          }

          cy.getAll('btn', 'focus click').each(shouldNotBeCalled)
          cy.getAll('span', 'mouseenter mousedown mouseup').each(shouldBeCalled)
          cy.getAll('span', 'focus click').each(shouldNotBeCalled)
        },
        experimental: () => {
          cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
            button.innerHTML = '<span>foooo</span>'
            button.disabled = true
          })

          attachFocusListeners({ btn: 'button:first', span: 'button:first span' })
          attachMouseClickListeners({ btn: 'button:first', span: 'button:first span' })
          attachMouseHoverListeners({ btn: 'button:first', span: 'button:first span' })

          cy.get('button:first span').click()

          if (isChromium116OrLater) {
            cy.getAll('btn', 'mouseenter mousedown mouseup').each(shouldBeCalled)
          }

          cy.getAll('span', 'mouseenter mousedown mouseup').each(shouldBeCalled)
          cy.getAll('btn', 'focus click').each(shouldNotBeCalled)
          cy.getAll('span', 'focus click').each(shouldNotBeCalled)
        },
      })
    })

    it('no click when new element at coords is not ancestor', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$('button:first')
          const span1 = $('<span>foooo</span>')
          const span2 = $('<span>baaaar</span>')

          attachFocusListeners({ btn, span1, span2 })
          attachMouseClickListeners({ btn, span1, span2 })
          attachMouseHoverListeners({ btn, span1, span2 })

          btn.html('')
          btn.append(span1)

          const onEvent = cy.stub().callsFake(() => {
            btn.html('')
            btn.append(span2)
          })

          btn.on('mousedown', onEvent)

          // uncomment to manually test
          // cy.wrap(onEvent).should('be.called')
          cy.get('button:first').click()

          cy.getAll('btn', 'mouseenter mousedown mouseup').each(shouldBeCalled)
          cy.getAll('btn', 'click focus').each(shouldNotBeCalled)
          cy.getAll('span1', 'mouseover mouseenter mousedown').each(shouldBeCalled)
          cy.getAll('span1', 'focus click mouseup').each(shouldNotBeCalled)
          cy.getAll('span2', 'mouseup mouseover mouseenter').each(shouldBeCalled)
          cy.getAll('span2', 'focus click mousedown').each(shouldNotBeCalled)
        },
        experimental: () => {
          attachFocusListeners({ btn: 'button:first' })
          attachMouseClickListeners({ btn: 'button:first' })
          attachMouseHoverListeners({ btn: 'button:first' })
          defineRecorder('span1', 'span2')

          cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
            const span1 = document.createElement('span')
            const span2 = document.createElement('span')

            span1.textContent = 'foooo'
            span2.textContent = 'baaaar'
            window['__cyRecord'](span1, 'span1')
            window['__cyRecord'](span2, 'span2')

            button.innerHTML = ''
            button.append(span1)

            button.addEventListener('mousedown', () => {
              button.innerHTML = ''
              button.append(span2)
            })
          })

          cy.get('button:first').click()

          cy.getAll('btn', 'mouseenter mousedown mouseup').each(shouldBeCalled)
          cy.getAll('span1', 'mouseover mouseenter mousedown').each(shouldBeCalled)
          cy.getAll('span2', 'mouseup mouseover mouseenter').each(shouldBeCalled)
          cy.getAll('btn', 'click focus').each(shouldNotBeCalled)
          cy.getAll('span1', 'focus click mouseup').each(shouldNotBeCalled)
          cy.getAll('span2', 'focus click mousedown').each(shouldNotBeCalled)
        },
      })
    })

    it('does not fire a click when element has been removed on mouseup', () => {
      byDriver({
        legacy: () => {
          const $btn = cy.$$('button:first')

          $btn.on('mouseup', function () {
            // synchronously remove this button
            $(this).remove()
          })

          $btn.on('click', () => {
            fail('btn should not have gotten click')
          })

          cy.$$('body').on('click', (e) => {
            throw new Error('should not have happened')
          })

          cy.contains('button').click()
        },
        experimental: () => {
          recordEvents('button:first', 'mouseup', 'mouseup')
          recordEvents('button:first', 'click', 'btn:click')
          recordEvents('body', 'click', 'body:click')
          cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
            // synchronously remove this button
            button.addEventListener('mouseup', () => button.remove())
          })

          cy.contains('button').click()

          cy.get('@mouseup').should('be.calledOnce')
          cy.get('@btn:click').should('not.be.called')
          cy.get('@body:click').should('not.be.called')
        },
      })
    })

    it('does not fire a click or mouseup when element has been removed on pointerup', () => {
      byDriver({
        legacy: () => {
          const $btn = cy.$$('button:first')

          $btn.on('pointerup', function () {
            // synchronously remove this button
            $(this).remove()
          })

          ;['mouseup', 'click'].forEach((eventName) => {
            $btn.on(eventName, () => {
              fail(`should not have gotten ${eventName}`)
            })
          })

          cy.contains('button').click()
        },
        experimental: () => {
          recordEvents('button:first', 'pointerup', 'pointerup')
          recordEvents('button:first', 'mouseup click', 'unexpected')
          cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
            // synchronously remove this button
            button.addEventListener('pointerup', () => button.remove())
          })

          cy.contains('button').click()

          cy.get('@pointerup').should('be.calledOnce')
          cy.get('@unexpected').should('not.be.called')
        },
      })
    })

    it('sends modifiers', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$('button:first')

          attachMouseClickListeners({ btn })

          cy.get('input:first').type('{ctrl}{shift}', { release: false })
          cy.get('button:first').click()

          cy.getAll('btn', 'pointerdown mousedown pointerup mouseup click').each((stub) => {
            expect(stub).to.be.calledWithMatch({
              shiftKey: true,
              ctrlKey: true,
              metaKey: false,
              altKey: false,
            })
          })
        },
        experimental: () => {
          attachMouseClickListeners({ btn: 'button:first' })

          cy.get('input:first').type('{ctrl}{shift}', { release: false })
          cy.get('button:first').click()

          cy.getAll('btn', 'pointerdown mousedown pointerup mouseup click').each(shouldBeCalled)
          cy.getAll('btn', 'pointerdown mousedown pointerup mouseup click').each((stub) => {
            expect(stub).to.be.calledWithMatch({
              shiftKey: true,
              ctrlKey: true,
              metaKey: false,
              altKey: false,
            })
          })
        },
      })
    })

    it('silences errors on unfocusable elements', () => {
      cy.get('div:first').click({ force: true })
    })

    it('causes first focused element to receive blur', () => {
      byDriver({
        legacy: () => {
          let blurred = false

          cy.$$('input:first').blur(() => {
            blurred = true
          })

          cy
          .get('input:first').focus()
          .get('input:text:last').click()
          .then(() => {
            expect(blurred).to.be.true
          })
        },
        experimental: () => {
          attachListeners(['blur'])({ input: 'input:first' })

          cy
          .get('input:first').focus()
          .get('input:text:last').click()

          cy.get('@input:blur').should('be.called')
        },
      })
    })

    it('inserts artificial delay of 50ms', () => {
      byDriver({
        legacy: () => {
          const setTimeout = spyOnDriverSetTimeout()

          cy.get('#button').click().then(() => {
            expect(setTimeout).to.be.calledWith(Cypress.sinon.match.func, 50)
          })
        },
        experimental: () => {
          // NOTE: the agent performs the click in the AUT, so the driver's own setTimeout, which this
          // test spies on, isn't part of it, and the AUT sees no delay to assert
        },
      })
    })

    it('delays 50ms before resolving', () => {
      byDriver({
        legacy: () => {
          let setTimeout

          cy.$$('button:first').on('click', () => {
            setTimeout = spyOnDriverSetTimeout()
          })

          cy.get('button:first').click({ multiple: true }).then(() => {
            expect(setTimeout).to.be.calledWith(Cypress.sinon.match.func, 50)
          })
        },
        experimental: () => {
          // NOTE: the agent performs the click in the AUT, so the driver's own setTimeout, which this
          // test spies on, isn't part of it, and the AUT sees no delay to assert
        },
      })
    })

    it('can operate on a jquery collection', () => {
      byDriver({
        legacy: () => {
          let clicks = 0
          const buttons = cy.$$('button').slice(0, 3)

          buttons.click(() => {
            clicks += 1

            return false
          })

          // make sure we have more than 1 button
          expect(buttons.length).to.be.gt(1)

          // make sure each button received its click event
          cy.get('button').invoke('slice', 0, 3).click({ multiple: true }).then(($buttons) => {
            expect($buttons.length).to.eq(clicks)
          })
        },
        experimental: () => {
          defineWindowStub('onButtonClick', 'button:click')
          cy.get('button').evaluate((buttons: HTMLButtonElement[]) => {
            buttons.slice(0, 3).forEach((button) => {
              button.addEventListener('click', (e) => {
                window['onButtonClick']()
                e.preventDefault()
                e.stopPropagation()
              })
            })
          })

          // make sure we have more than 1 button
          cy.get('button').should('have.length.gt', 1)

          // make sure each button received its click event
          cy.get('button').invoke('slice', 0, 3).click({ multiple: true }).should('have.length', 3)
          cy.get('@button:click').should('have.callCount', 3)
        },
      })
    })

    it('can cancel multiple clicks', (done) => {
      byDriver({
        legacy: () => {
          cy.stub(Cypress.runner, 'stop')

          // abort after the 3rd click
          const stop = _.after(3, () => {
            Cypress.stop()
          })

          const clicked = cy.spy(() => {
            stop()
          })

          const $anchors = cy.$$('#sequential-clicks a')

          $anchors.on('click', clicked)

          // make sure we have at least 5 anchor links
          expect($anchors.length).to.be.gte(5)

          cy.on('stop', () => {
            // timeout will get called synchronously
            // again during a click if the click function
            // is called
            const timeout = cy.spy(cy.timeout)

            _.delay(() => {
              // and we should have stopped clicking after 3
              expect(clicked.callCount).to.eq(3)

              expect(timeout.callCount).to.eq(0)

              done()
            }, 100)
          })

          cy.get('#sequential-clicks a').click({ multiple: true })
        },
        experimental: () => {
          cy.stub(Cypress.runner, 'stop')

          const clicked = defineWindowStub('onAnchorClick', 'clicked')

          // the page's calls reach the stub asynchronously, so the test watches its count to stop
          // after the 3rd click
          const watch = setInterval(() => {
            if (clicked.callCount >= 3) {
              clearInterval(watch)
              Cypress.stop()
            }
          }, 0)

          cy.get('#sequential-clicks a').evaluate((anchors: HTMLAnchorElement[]) => {
            anchors.forEach((anchor) => {
              anchor.addEventListener('click', () => window['onAnchorClick']())
            })
          })

          // make sure we have at least 5 anchor links
          cy.get('#sequential-clicks a').should('have.length.gte', 5)

          cy.on('stop', () => {
            // timeout will get called synchronously
            // again during a click if the click function
            // is called
            const timeout = cy.spy(cy.timeout)

            _.delay(() => {
              // and we should have stopped clicking after 3
              expect(clicked.callCount).to.eq(3)

              expect(timeout.callCount).to.eq(0)

              done()
            }, 100)
          })

          cy.get('#sequential-clicks a').click({ multiple: true })
        },
      })
    })

    it('serially clicks a collection', () => {
      byDriver({
        legacy: () => {
          const throttled = cy.stub().as('clickcount')

          // create a throttled click function
          // which proves we are clicking serially
          const handleClick = cy.stub()
          .callsFake(_.throttle(throttled, 0, { leading: false }))
          .as('handleClick')

          const $anchors = cy.$$('#sequential-clicks a')

          $anchors.on('click', handleClick)

          // make sure we're clicking multiple $anchors
          expect($anchors.length).to.be.gt(1)

          cy.get('#sequential-clicks a').click({ multiple: true }).then(($els) => {
            expect($els).to.have.length(throttled.callCount)
          })
        },
        experimental: () => {
          recordThrottledEvents('#sequential-clicks a', 'click', 'clickcount', 0)

          cy.get('#sequential-clicks a').its('length').then((count) => {
            // make sure we're clicking multiple anchors
            expect(count).to.be.gt(1)

            cy.get('#sequential-clicks a').click({ multiple: true }).should('have.length', count)
            cy.get('@clickcount').should('have.callCount', count)
          })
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

          cy.get('[name=colors]').first().click().then(($inputs) => {
            $inputs.each((i, el) => {
              expect($(el)).to.be.checked
            })
          })
        },
        experimental: () => {
          // The agent retries .click() in the AUT, without the driver's command:retry events, so the
          // page enables the checkbox and rerenders it once .click() has started waiting for it
          cy.get('[name=colors]').evaluate(([first]: HTMLInputElement[]) => {
            first.disabled = true

            setTimeout(() => {
              first.disabled = false

              const parent = first.parentElement!

              parent.replaceWith(parent.cloneNode(true))
            }, 500)
          })

          cy.get('[name=colors]').first().click().should('be.checked')
        },
      })
    })

    it('increases the timeout delta after each click', () => {
      byDriver({
        legacy: () => {
          const count = cy.$$('#three-buttons button').length

          cy.spy(cy, 'timeout')

          cy.get('#three-buttons button').click({ multiple: true }).then(() => {
            const calls = cy.timeout.getCalls()

            const num = _.filter(calls, (call) => _.isEqual(call.args, [50, true]))

            expect(num.length).to.eq(count)
          })
        },
        experimental: () => {
          // NOTE: the agent retries actionability in the AUT within the command's timeout, so the driver
          // doesn't extend its timeout per click, and there's nothing in the AUT to assert
        },
      })
    })

    it('each click gets a full command timeout', () => {
      byDriver({
        legacy: () => {
          cy.spy(cy, 'retry')

          cy.get('#three-buttons button').click({ multiple: true }).then(() => {
            const [firstCall, secondCall] = cy.retry.getCalls()
            const firstCallOptions = firstCall.args[1]
            const secondCallOptions = secondCall.args[1]

            // ensure we clone the options object passed to `retry()` so that
            // each click in `{ multiple: true }` gets its own full timeout
            expect(firstCallOptions !== secondCallOptions, 'Expected click retry options to be different object references between clicks').to.be.true
          })
        },
        experimental: () => {
          // NOTE: the agent retries each element's actionability in the AUT with its own timeout, so the
          // driver's cy.retry, which this test spies on, isn't part of it
        },
      })
    })

    // this test needs to increase the height + width of the div
    // when we implement scrollBy the delta of the left/top
    it('can click elements which are huge and the center is naturally below the fold', () => {
      cy.get('#massively-long-div').click()
    })

    it('can click a tr', () => {
      cy.get('#table tr:first').click()
    })

    it('places cursor at the end of input', () => {
      byDriver({
        legacy: () => {
          cy.get('input:first').invoke('val', 'foobar').click().then(($el) => {
            const el = $el?.[0] as unknown as HTMLInputElement

            expect(el.selectionStart).to.eql(6)
            expect(el.selectionEnd).to.eql(6)
          })

          cy.get('input:first').invoke('val', '').click().then(($el) => {
            const el = $el?.[0] as unknown as HTMLInputElement

            expect(el.selectionStart).to.eql(0)
            expect(el.selectionEnd).to.eql(0)
          })
        },
        experimental: () => {
          setValue('input:first', 'foobar')
          cy.get('input:first').click()
          cy.get('input:first').its('selectionStart').should('eq', 6)
          cy.get('input:first').its('selectionEnd').should('eq', 6)

          setValue('input:first', '')
          cy.get('input:first').click()
          cy.get('input:first').its('selectionStart').should('eq', 0)
          cy.get('input:first').its('selectionEnd').should('eq', 0)
        },
      })
    })

    it('places cursor at the end of textarea', () => {
      byDriver({
        legacy: () => {
          cy.get('textarea:first').invoke('val', 'foo\nbar\nbaz').click().then(($el) => {
            const el = $el?.[0] as unknown as HTMLTextAreaElement

            expect(el.selectionStart).to.eql(11)
            expect(el.selectionEnd).to.eql(11)
          })

          cy.get('textarea:first').invoke('val', '').click().then(($el) => {
            const el = $el?.[0] as unknown as HTMLTextAreaElement

            expect(el.selectionStart).to.eql(0)
            expect(el.selectionEnd).to.eql(0)
          })
        },
        experimental: () => {
          setValue('textarea:first', 'foo\nbar\nbaz')
          cy.get('textarea:first').click()
          cy.get('textarea:first').its('selectionStart').should('eq', 11)
          cy.get('textarea:first').its('selectionEnd').should('eq', 11)

          setValue('textarea:first', '')
          cy.get('textarea:first').click()
          cy.get('textarea:first').its('selectionStart').should('eq', 0)
          cy.get('textarea:first').its('selectionEnd').should('eq', 0)
        },
      })
    })

    it('places cursor at the end of [contenteditable]', () => {
      byDriver({
        legacy: () => {
          cy.get('[contenteditable]:first').as('edit')

          cy.get('@edit').invoke('html', '<div><br></div>')
          cy.get('@edit').click().then(expectCaret(0))

          cy.get('@edit').invoke('html', 'foo')
          cy.get('@edit').click().then(expectCaret(3))

          cy.get('@edit').invoke('html', '<div>foo</div>')
          cy.get('@edit').click().then(expectCaret(3))

          // firefox headless: prevent contenteditable from disappearing (dont set to empty)
          cy.get('@edit').invoke('html', '<br>')
          cy.get('@edit').click().then(expectCaret(0))
        },
        experimental: () => {
          cy.get('[contenteditable]:first').as('edit')

          setHtml('@edit', '<div><br></div>')
          cy.get('@edit').click()
          caretBounds('@edit').should('deep.eq', { start: 0, end: 0 })

          setHtml('@edit', 'foo')
          cy.get('@edit').click()
          caretBounds('@edit').should('deep.eq', { start: 3, end: 3 })

          setHtml('@edit', '<div>foo</div>')
          cy.get('@edit').click()
          caretBounds('@edit').should('deep.eq', { start: 3, end: 3 })

          // firefox headless: prevent contenteditable from disappearing (dont set to empty)
          setHtml('@edit', '<br>')
          cy.get('@edit').click()
          caretBounds('@edit').should('deep.eq', { start: 0, end: 0 })
        },
      })
    })

    it('can click SVG elements', () => {
      byDriver({
        legacy: () => {
          const onClick = cy.stub()

          const $svgs = cy.$$('#svgs')

          $svgs.click(onClick)

          cy.get('[data-cy=line]').click().first().click()
          cy.get('[data-cy=rect]').click().first().click()

          cy.get('[data-cy=circle]').click().first().click()
          .then(() => {
            expect(onClick.callCount).to.eq(6)
          })
        },
        experimental: () => {
          attachListeners(['click'])({ svgs: '#svgs' })

          cy.get('[data-cy=line]').click().first().click()
          cy.get('[data-cy=rect]').click().first().click()

          cy.get('[data-cy=circle]').click().first().click()
          cy.get('@svgs:click').should('have.callCount', 6)
        },
      })
    })

    it('can click a canvas', () => {
      byDriver({
        legacy: () => {
          const onClick = cy.stub()

          const $canvas = cy.$$('#canvas') as JQuery<HTMLCanvasElement>

          $canvas.click(onClick)

          const ctx = $canvas.get(0).getContext('2d')

          if (ctx) {
            ctx.fillStyle = 'green'
            ctx.fillRect(10, 10, 100, 100)
          }

          cy.get('#canvas').click().then(() => {
            expect(onClick).to.be.calledOnce
          })
        },
        experimental: () => {
          attachListeners(['click'])({ canvas: '#canvas' })

          cy.get('#canvas').evaluate(([canvas]: HTMLCanvasElement[]) => {
            const ctx = canvas.getContext('2d')

            if (ctx) {
              ctx.fillStyle = 'green'
              ctx.fillRect(10, 10, 100, 100)
            }
          })

          cy.get('#canvas').click()
          cy.get('@canvas:click').should('be.calledOnce')
        },
      })
    })

    describe('modifier options', () => {
      beforeEach(() => {
        cy.visit('/fixtures/issue-486.html')
      })

      it('ctrl', () => {
        cy.get('#button').click({
          ctrlKey: true,
        })

        cy.get('#result').should('contain', '{Ctrl}')

        // ctrl should be released
        cy.get('#button').click()
        cy.get('#result').should('not.contain', '{Ctrl}')

        cy.get('#button').click({
          controlKey: true,
        })

        cy.get('#result').should('contain', '{Ctrl}')
      })

      it('alt', () => {
        cy.get('#button').click({
          altKey: true,
        })

        cy.get('#result').should('contain', '{Alt}')

        // alt should be released
        cy.get('#button').click()
        cy.get('#result').should('not.contain', '{Alt}')

        cy.get('#button').click({
          optionKey: true,
        })

        cy.get('#result').should('contain', '{Alt}')
      })

      it('shift', () => {
        cy.get('#button').click({
          shiftKey: true,
        })

        cy.get('#result').should('contain', '{Shift}')

        // shift should be released
        cy.get('#button').click()
        cy.get('#result').should('not.contain', '{Shift}')
      })

      it('meta', () => {
        cy.get('#button').click({
          metaKey: true,
        })

        cy.get('#result').should('contain', '{Meta}')

        // shift should be released
        cy.get('#button').click()
        cy.get('#result').should('not.contain', '{Meta}')

        cy.get('#button').click({
          commandKey: true,
        })

        cy.get('#result').should('contain', '{Meta}')

        cy.get('#button').click({
          cmdKey: true,
        })

        cy.get('#result').should('contain', '{Meta}')
      })

      it('multiple', () => {
        cy.get('#button').click({
          ctrlKey: true,
          altKey: true,
          shiftKey: true,
          metaKey: true,
        })

        cy.get('#result').should('contain', '{Ctrl}')
        cy.get('#result').should('contain', '{Alt}')
        cy.get('#result').should('contain', '{Shift}')
        cy.get('#result').should('contain', '{Meta}')

        // modifiers should be released
        cy.get('#button').click()
        cy.get('#result').should('not.contain', '{Ctrl}')
        cy.get('#result').should('not.contain', '{Alt}')
        cy.get('#result').should('not.contain', '{Shift}')
        cy.get('#result').should('not.contain', '{Meta}')
      })
    })

    describe('pointer-events:none', () => {
      beforeEach(function () {
        byDriver({
          legacy: () => {
            cy.$$('<div id="ptr" style="position:absolute;width:200px;height:200px;background-color:#08c18d;">behind #ptrNone</div>').appendTo(cy.$$('#dom'))
            this.ptrNone = cy.$$(`<div id="ptrNone" style="position:absolute;width:400px;height:400px;background-color:salmon;pointer-events:none;opacity:0.4;text-align:right">#ptrNone</div>`).appendTo(cy.$$('#dom'))
            cy.$$('<div id="ptrNoneChild" style="position:absolute;top:50px;left:50px;width:200px;height:200px;background-color:red">#ptrNone > div</div>').appendTo(this.ptrNone)
          },
          experimental: () => {
            insertHtml('#dom', 'beforeend', '<div id="ptr" style="position:absolute;width:200px;height:200px;background-color:#08c18d;">behind #ptrNone</div>')
            insertHtml('#dom', 'beforeend', `<div id="ptrNone" style="position:absolute;width:400px;height:400px;background-color:salmon;pointer-events:none;opacity:0.4;text-align:right">#ptrNone</div>`)
            insertHtml('#ptrNone', 'beforeend', '<div id="ptrNoneChild" style="position:absolute;top:50px;left:50px;width:200px;height:200px;background-color:red">#ptrNone > div</div>')
          },
        })

        this.logs = []
        cy.on('log:added', (attrs, log) => {
          this.lastLog = log

          this.logs.push(log)
        })
      })

      it('element behind pointer-events:none should still get click', () => {
        cy.get('#ptr').click() // should pass with flying colors
      })

      it('should be able to force on pointer-events:none with force:true', () => {
        cy.get('#ptrNone').click({ timeout: 300, force: true })
      })

      it('should error with message about pointer-events', function (done) {
        cy.once('fail', (err) => {
          const { lastLog } = this

          expect(err.message).to.contain('has CSS `pointer-events: none`')
          expect(err.message).to.not.contain('inherited from')
          const consoleProps = lastLog.invoke('consoleProps')

          expect(_.keys(consoleProps)).deep.eq([
            'name',
            'type',
            'error',
            'props',
          ])

          expect(_.keys(consoleProps.props)).deep.eq([
            'Tried to Click',
            'But it has CSS',
          ])

          expect(consoleProps.props['But it has CSS']).to.eq('pointer-events: none')
          done()
        })

        cy.get('#ptrNone').click({ timeout: 300 })
      })

      it('should error with message about pointer-events and include inheritance', function (done) {
        byDriver({
          legacy: () => {
            cy.once('fail', (err) => {
              const { lastLog } = this

              expect(err.message).to.contain('has CSS `pointer-events: none`, inherited from this element:')
              expect(err.message).to.contain('<div id="ptrNone"')
              const consoleProps = lastLog.invoke('consoleProps')

              expect(_.keys(consoleProps)).deep.eq([
                'name',
                'type',
                'error',
                'props',
              ])

              expect(_.keys(consoleProps.props)).deep.eq([
                'Tried to Click',
                'But it has CSS',
                'Inherited From',
              ])

              expect(consoleProps.props['But it has CSS']).to.eq('pointer-events: none')

              expect(consoleProps.props['Inherited From']).to.eq(this.ptrNone.get(0))
              done()
            })

            cy.get('#ptrNoneChild').click({ timeout: 300 })
          },
          experimental: () => {
            cy.once('fail', (err) => {
              const { lastLog } = this

              expect(err.message).to.contain('has CSS `pointer-events: none`, inherited from this element:')
              expect(err.message).to.contain('<div id="ptrNone"')
              const consoleProps = lastLog.invoke('consoleProps')

              expect(_.keys(consoleProps)).deep.eq([
                'name',
                'type',
                'error',
                'props',
              ])

              expect(_.keys(consoleProps.props)).deep.eq([
                'Tried to Click',
                'But it has CSS',
                'Inherited From',
              ])

              expect(consoleProps.props['But it has CSS']).to.eq('pointer-events: none')

              // the element is in the AUT, so the log describes it
              expect(consoleProps.props['Inherited From']).to.eq('<div#ptrNone>')
              done()
            })

            cy.get('#ptrNoneChild').click({ timeout: 300 })
          },
        })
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

      it('can click on inline elements that wrap lines', () => {
        cy.get('#overflow-link').find('.wrapped').click()
      })

      // https://github.com/cypress-io/cypress/issues/7343
      it('can click on inline elements that wrap lines where the first rect has no width', () => {
        cy.get('#overflow-link-width').click()
      })

      it('can click on elements with `opacity: 0`', () => {
        cy.get('#opacity-0').click()
      })

      it('can click on elements with parents that have `opacity: 0`', () => {
        cy.get('#opacity-0-parent').click()
      })

      // readonly should only limit typing, not clicking
      it('can click on readonly inputs', () => {
        cy.get('#readonly-attr').click()
      })

      it('can click on readonly submit inputs', () => {
        cy.get('#readonly-submit').click()
      })

      it('can click on checkbox inputs', () => {
        byDriver({
          legacy: () => {
            cy.get(':checkbox:first').click()
            .then(($el) => {
              expect($el).to.be.checked
            })
          },
          experimental: () => {
            cy.get(':checkbox:first').click().should('be.checked')
          },
        })
      })

      it('can force click on disabled checkbox inputs', () => {
        byDriver({
          legacy: () => {
            cy.get(':checkbox:first')
            .then(($el) => {
              const el = $el?.[0] as HTMLInputElement

              el.disabled = true
            })
            .click({ force: true })
            .then(($el) => {
              expect($el).to.be.checked
            })
          },
          experimental: () => {
            cy.get(':checkbox:first').evaluate(([el]: HTMLInputElement[]) => {
              el.disabled = true
            })

            cy.get(':checkbox:first').click({ force: true }).should('be.checked')
          },
        })
      })

      it('can click elements which are hidden until scrolled within parent container', () => {
        cy.get('#overflow-auto-container').contains('quux').click()
      })

      // https://github.com/cypress-io/cypress/issues/4233
      it('can click an element behind a sticky header', () => {
        cy.viewport(400, 400)
        cy.visit('./fixtures/sticky-header.html')
        cy.get('p').click()
      })

      it('does not scroll when being forced', () => {
        byDriver({
          legacy: () => {
            const scrolled: any[] = []

            cy.on('scrolled', ($el, type) => {
              scrolled.push(type)
            })

            cy
            .get('button:last').click({ force: true })
            .then(() => {
              expect(scrolled).to.be.empty
            })
          },
          experimental: () => {
            recordEvents('window', 'scroll', 'win:scroll')

            cy.get('button:last').click({ force: true })

            // the scroll steps are driver events the agent doesn't emit, so the window's scroll events show it didn't scroll
            cy.get('button:last').should('exist')
            cy.get('@win:scroll').should('not.be.called')
          },
        })
      })

      it('does not scroll when position sticky and display flex', () => {
        byDriver({
          legacy: () => {
            const scrolled: any[] = []

            cy.on('scrolled', ($el, type) => {
              scrolled.push(type)
            })

            cy.viewport(1000, 660)

            const $body = cy.$$('body')

            $body.children().remove()

            const $wrap = $('<div></div>')
            .attr('id', 'flex-wrap')
            .css({
              display: 'flex',
            })
            .prependTo($body)

            $(`<div><input type="text" data-cy="input" />
              <br><br>
              <a href="#" data-cy="button"> Button </a></div>\
            `)
            .attr('id', 'nav')
            .css('position', 'sticky')
            .css('top', 0)
            .css('height', '100vh')
            .css('width', '200px')
            .css('background', '#f0f0f0')
            .css('border-right', '1px solid silver')
            .css('padding', '20px')
            .appendTo($wrap)

            const $content = $('<div><h1>Hello</h1></div>')
            .attr('id', 'content')
            .css({
              padding: '20px',
              flex: 1,
            })
            .appendTo($wrap)

            $('<div>Long block 1</div>')
            .attr('id', 'long-block-1')
            .css({
              height: '500px',
              border: '1px solid red',
              marginTop: '10px',
              width: '100%',
            }).appendTo($content)

            $('<div>Long block 2</div>')
            .attr('id', 'long-block-2')
            .css({
              height: '500px',
              border: '1px solid red',
              marginTop: '10px',
              width: '100%',
            }).appendTo($content)

            $('<div>Long block 3</div>')
            .attr('id', 'long-block-3')
            .css({
              height: '500px',
              border: '1px solid red',
              marginTop: '10px',
              width: '100%',
            }).appendTo($content)

            $('<div>Long block 4</div>')
            .attr('id', 'long-block-4')
            .css({
              height: '500px',
              border: '1px solid red',
              marginTop: '10px',
              width: '100%',
            }).appendTo($content)

            $('<div>Long block 5</div>')
            .attr('id', 'long-block-5')
            .css({
              height: '500px',
              border: '1px solid red',
              marginTop: '10px',
              width: '100%',
            }).appendTo($content)

            // make scrolling deterministic by ensuring we don't wait for coordsHistory
            // to build up
            cy.get('[data-cy=button]').click({ waitForAnimations: false }).then(() => {
              expect(scrolled).to.deep.eq(['element'])
            })
          },
          experimental: () => {
            cy.viewport(1000, 660)

            cy.get('body').evaluate(([body]: HTMLBodyElement[]) => {
              const longBlock = (n: number) => `<div id="long-block-${n}" style="height: 500px; border: 1px solid red; margin-top: 10px; width: 100%;">Long block ${n}</div>`

              body.replaceChildren()
              body.insertAdjacentHTML('afterbegin', `
                <div id="flex-wrap" style="display: flex;">
                  <div id="nav" style="position: sticky; top: 0px; height: 100vh; width: 200px; background: #f0f0f0; border-right: 1px solid silver; padding: 20px;">
                    <input type="text" data-cy="input" />
                    <br><br>
                    <a href="#" data-cy="button"> Button </a>
                  </div>
                  <div id="content" style="padding: 20px; flex: 1;">
                    <h1>Hello</h1>
                    ${[1, 2, 3, 4, 5].map(longBlock).join('')}
                  </div>
                </div>
              `)
            })

            // the scroll steps are driver events the agent doesn't emit; scrolling the link into view
            // leaves the window where it was, which a scroll of the window would change
            cy.get('[data-cy=button]').click({ waitForAnimations: false })
            cy.evaluate(() => [window.scrollX, window.scrollY]).should('deep.eq', [0, 0])
          },
        })
      })

      it('can specify scrollBehavior in options', () => {
        byDriver({
          legacy: () => {
            cy.get('input:first').then((el) => {
              cy.spy(el[0], 'scrollIntoView')
            })

            cy.get('input:first').click({ scrollBehavior: 'bottom' })

            cy.get('input:first').then((el) => {
              expect(el[0].scrollIntoView).calledWith({ block: 'end' })
            })
          },
          experimental: () => {
            // the agent scrolls with its own world's scrollIntoView, which a spy in the page doesn't see, so
            // the input's position shows how it scrolled: a spacer above it gives the window room to put
            // its bottom at the viewport's bottom
            insertHtml('body', 'afterbegin', '<div style="height: 3000px;"></div>')

            cy.get('input:first').click({ scrollBehavior: 'bottom' })

            cy.get('input:first').evaluate(([input]: HTMLInputElement[]) => window.innerHeight - input.getBoundingClientRect().bottom).should('be.closeTo', 0, 1)
          },
        })
      })

      it('can force click on hidden elements', () => {
        byDriver({
          legacy: () => {
            cy.get('button:first').invoke('hide').click({ force: true })
          },
          experimental: () => {
            cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
              button.style.display = 'none'
            })

            cy.get('button:first').click({ force: true })
          },
        })
      })

      it('can force click on disabled elements', () => {
        byDriver({
          legacy: () => {
            cy.get('input:first').invoke('prop', 'disabled', true).click({ force: true })
          },
          experimental: () => {
            cy.get('input:first').evaluate(([input]: HTMLInputElement[]) => {
              input.disabled = true
            })

            cy.get('input:first').click({ force: true })
          },
        })
      })

      it('can forcibly click even when being covered by another element', () => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').prependTo(cy.$$('body'))
            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0

            $('<span>span on button</span>')
            .css('position', 'absolute')
            .css('left', left)
            .css('top', top)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .prependTo(cy.$$('body'))

            const scrolled: any[] = []
            let clicked = false

            cy.on('scrolled', ($el, type) => {
              scrolled.push(type)
            })

            $btn.on('click', () => {
              clicked = true
            })

            cy.get('#button-covered-in-span').click({ force: true }).then(() => {
              expect(scrolled).to.be.empty
              expect(retries).to.eq(0)

              expect(clicked).to.be.true
            })
          },
          experimental: () => {
            coverButtonWithSpan('background-color: yellow;')
            recordEvents('window', 'scroll', 'win:scroll')
            recordEvents('#button-covered-in-span', 'click', 'click')

            // the agent waits in the AUT without the driver's command:retry or scroll events, so the
            // window's scroll events stand in for both
            cy.get('#button-covered-in-span').click({ force: true })

            cy.get('@click').should('be.calledOnce')
            cy.get('@win:scroll').should('not.be.called')
          },
        })
      })

      it('can forcibly click when being covered by element with `opacity: 0`', () => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').prependTo(cy.$$('body'))
            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0

            $('<span>span on button</span>')
            .css('opacity', '0px')
            .css('position', 'absolute')
            .css('left', left)
            .css('top', top)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .prependTo(cy.$$('body'))

            let clicked = false

            $btn.on('click', () => {
              clicked = true
            })

            cy.get('#button-covered-in-span').click({ force: true }).then(() => {
              expect(retries).to.be.eq(0)
              expect(clicked).to.be.true
            })
          },
          experimental: () => {
            coverButtonWithSpan('opacity: 0px;')
            recordEvents('window', 'scroll', 'win:scroll')
            recordEvents('#button-covered-in-span', 'click', 'click')

            // the agent waits in the AUT without the driver's command:retry events, so the window's scroll
            // events show it went ahead without waiting for the button to be uncovered
            cy.get('#button-covered-in-span').click({ force: true })

            cy.get('@click').should('be.calledOnce')
            cy.get('@win:scroll').should('not.be.called')
          },
        })
      })

      it('eventually clicks when covered up', () => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>')
            .attr('id', 'button-covered-in-span')
            .prependTo(cy.$$('body'))

            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0
            const $span = $('<span>span on button</span>')
            .css('position', 'absolute')
            .css('left', left)
            .css('top', top)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .prependTo(cy.$$('body'))

            const scrolled: any[] = []

            cy.on('scrolled', ($el, type) => {
              scrolled.push(type)
            })

            cy.on('command:retry', _.after(3, () => {
              $span.hide()
            }))

            cy.get('#button-covered-in-span').click().then(() => {
              expect(retries).to.be.gt(0)

              // - element scrollIntoView
              // - element scrollIntoView (retry animation coords)
              // - element scrollIntoView (retry covered)
              // - element scrollIntoView (retry covered)
              // - window
              expect(scrolled).to.deep.eq(['element', 'element', 'element', 'element'])
            })
          },
          experimental: () => {
            coverButtonWithSpan('background-color: yellow;')
            recordEvents('#button-covered-in-span', 'click', 'click')

            // The agent retries .click() in the AUT, without the driver's command:retry or scroll events,
            // so the page uncovers the button once .click() has started waiting for it
            cy.get('#span-covering-button').evaluate(([span]: HTMLSpanElement[]) => {
              setTimeout(() => {
                span.style.display = 'none'
              }, 500)
            })

            cy.get('#button-covered-in-span').click()
            cy.get('@click').should('be.calledOnce').its('firstCall.args.0.isTarget').should('be.true')
          },
        })
      })

      it('scrolls the window past a fixed position element when being covered', () => {
        byDriver({
          legacy: () => {
            const spy = cy.spy().as('mousedown')

            $('<button>button covered</button>')
            .css({
              height: 24,
              width: 110,
            })
            .attr('id', 'button-covered-in-nav')
            .css({
              width: 120,
              height: 20,
            })
            .appendTo(cy.$$('#fixed-nav-test'))
            .mousedown(spy)

            $('<nav>nav on button</nav>').css({
              position: 'fixed',
              left: 0,
              top: 0,
              padding: 20,
              backgroundColor: 'yellow',
              zIndex: 1,
            }).prependTo(cy.$$('body'))

            const scrolled: any[] = []

            cy.on('scrolled', ($el, type) => {
              scrolled.push(type)
            })

            // - element scrollIntoView
            // - element scrollIntoView (retry animation coords)
            // - window
            cy
            .get('#button-covered-in-nav').click()
            .then(($btn) => {
              const rect = $btn.get(0).getBoundingClientRect()
              const { fromElViewport } = Cypress.dom.getElementCoordinatesByPosition($btn)

              // this button should be 120 pixels wide
              expect(rect.width).to.eq(120)

              const obj = spy.firstCall.args[0]

              // clientX + clientY are relative to the document
              expect(scrolled).to.deep.eq(['element', 'element', 'window'])
              expect(obj).property('clientX').closeTo(fromElViewport.leftCenter, 1)
              expect(obj).property('clientY').closeTo(fromElViewport.topCenter, 1)
            })
          },
          experimental: () => {
            insertHtml('#fixed-nav-test', 'beforeend', '<button id="button-covered-in-nav" style="height: 20px; width: 120px;">button covered</button>')
            insertHtml('body', 'afterbegin', '<nav style="position: fixed; left: 0px; top: 0px; padding: 20px; background-color: yellow; z-index: 1;">nav on button</nav>')
            recordEvents('#button-covered-in-nav', 'mousedown', 'mousedown')

            // the scroll steps are driver events the agent doesn't emit; the button getting the event at
            // its center, rather than the nav covering it, shows the window scrolled past the nav
            cy.get('#button-covered-in-nav').click()

            // this button should be 120 pixels wide
            cy.get('#button-covered-in-nav').invoke('getBoundingClientRect').its('width').should('eq', 120)

            cy.get('@mousedown').should('be.calledOnce').its('firstCall.args.0').then((obj) => {
              // clientX + clientY are relative to the document
              expect(obj.isTarget).to.be.true
              expect(obj).property('clientX').closeTo(obj.targetCenter.x, 1)
              expect(obj).property('clientY').closeTo(obj.targetCenter.y, 1)
            })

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

            $('<nav>nav on button</nav>').css({
              position: 'fixed',
              left: 0,
              top: 0,
              padding: 20,
              backgroundColor: 'yellow',
              zIndex: 1,
            }).prependTo(cy.$$('body'))

            $('<nav>nav2 on button</nav>').css({
              position: 'fixed',
              left: 0,
              top: 40,
              padding: 20,
              backgroundColor: 'red',
              zIndex: 1,
            }).prependTo(cy.$$('body'))

            const scrolled: any[] = []

            cy.on('scrolled', ($el, type) => {
              scrolled.push(type)
            })

            // - element scrollIntoView
            // - element scrollIntoView (retry animation coords)
            // - window (nav1)
            // - window (nav2)
            cy.get('#button-covered-in-nav').click().then(() => {
              expect(scrolled).to.deep.eq(['element', 'element', 'window', 'window'])
            })
          },
          experimental: () => {
            insertHtml('#fixed-nav-test', 'beforeend', '<button id="button-covered-in-nav">button covered</button>')
            insertHtml('body', 'afterbegin', '<nav style="position: fixed; left: 0px; top: 0px; padding: 20px; background-color: yellow; z-index: 1;">nav on button</nav>')
            insertHtml('body', 'afterbegin', '<nav style="position: fixed; left: 0px; top: 40px; padding: 20px; background-color: red; z-index: 1;">nav2 on button</nav>')
            recordEvents('#button-covered-in-nav', 'click', 'click')

            // the scroll steps are driver events the agent doesn't emit; the button getting the click,
            // rather than a nav covering it, shows the window scrolled past both navs
            cy.get('#button-covered-in-nav').click()
            cy.get('@click').should('be.calledOnce').its('firstCall.args.0.isTarget').should('be.true')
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
            .css({
              position: 'relative',
              width: 300,
              height: 200,
              marginBottom: 100,
              backgroundColor: 'green',
              overflow: 'auto',
            })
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
            .css({
              position: 'fixed',
              left: 0,
              top: 0,
              padding: 20,
              backgroundColor: 'yellow',
              zIndex: 1,
            })
            .prependTo($container)

            const scrolled: any[] = []

            cy.on('scrolled', ($el, type) => {
              scrolled.push(type)
            })

            // - element scrollIntoView
            // - element scrollIntoView (retry animation coords)
            // - window
            // - container
            cy.get('#button-covered-in-nav').click().then(() => {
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

            recordEvents('#button-covered-in-nav', 'click', 'click')

            // the scroll steps are driver events the agent doesn't emit; the button getting the click
            // shows the container scrolled past the nav
            cy.get('#button-covered-in-nav').click()
            cy.get('@click').should('be.calledOnce').its('firstCall.args.0.isTarget').should('be.true')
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

            cy.get('#button').click().then(() => {
              expect(retries).to.be.gt(0)
            })
          },
          experimental: () => {
            // The agent retries .click() in the AUT, without the driver's command:retry events, so the
            // page shows the button once .click() has started waiting for it
            cy.get('#button').evaluate(([button]: HTMLButtonElement[]) => {
              button.style.display = 'none'

              setTimeout(() => {
                button.style.display = ''
              }, 500)
            })

            recordEvents('#button', 'click', 'click')

            cy.get('#button').click()
            cy.get('@click').should('be.calledOnce')
          },
        })
      })

      it('waits until element is no longer disabled', () => {
        byDriver({
          legacy: () => {
            const $btn = cy.$$('#button').prop('disabled', true)

            let clicks = 0

            $btn.on('click', () => {
              clicks += 1
            })

            cy.on('command:retry', _.after(3, () => {
              $btn.prop('disabled', false)
            }))

            cy.get('#button').click().then(() => {
              expect(clicks).to.eq(1)

              expect(retries).to.be.gt(0)
            })
          },
          experimental: () => {
            // The agent retries .click() in the AUT, without the driver's command:retry events, so the
            // page enables the button once .click() has started waiting for it
            cy.get('#button').evaluate(([button]: HTMLButtonElement[]) => {
              button.disabled = true

              setTimeout(() => {
                button.disabled = false
              }, 500)
            })

            recordEvents('#button', 'click', 'click')

            cy.get('#button').click()
            cy.get('@click').should('be.calledOnce')
          },
        })
      })

      it('succeeds when DOM rerenders and returns new subject', () => {
        byDriver({
          legacy: () => {
            const $btn = cy.$$('#button').prop('disabled', true)

            cy.on('command:retry', _.after(3, () => {
              $btn.replaceWith('<button id="button">New Button</button>')
            }))

            cy.get('#button').click().should('contain', 'New Button')
          },
          experimental: () => {
            // The agent retries .click() in the AUT, without the driver's command:retry events, so the
            // page replaces the button once .click() has started waiting for it
            cy.get('#button').evaluate(([button]: HTMLButtonElement[]) => {
              button.disabled = true

              setTimeout(() => {
                button.outerHTML = '<button id="button">New Button</button>'
              }, 500)
            })

            cy.get('#button').click().should('contain', 'New Button')
          },
        })
      })

      it('waits until element stops animating', () => {
        byDriver({
          legacy: () => {
            cy.get('button:first').then(($btn) => $btn.animate({ width: '30em' }, 100)).click().then(() => {
              expect(retries).to.gte(1)
            })
          },
          experimental: () => {
            animateButton()
            cy.get('button:first').click()
            cy.get('@click').should('be.calledOnce').its('firstCall.args.0.animating').should('be.false')
          },
        })
      })

      it('does not throw when waiting for animations is disabled', {
        waitForAnimations: false,
      }, () => {
        byDriver({
          legacy: () => {
            cy.get('button:first').then(($btn) => $btn.animate({ width: '30em' }, 100)).click().then(() => {
              expect(retries).to.eq(0)
            })
          },
          experimental: () => {
            expectActedWhileAnimating('button:first', 'click', () => cy.get('button:first').click())
          },
        })
      })

      it('does not throw when turning off waitForAnimations in options', () => {
        byDriver({
          legacy: () => {
            cy.get('button:first').then(($btn) => $btn.animate({ width: '30em' }, 100)).click({ waitForAnimations: false }).then(() => {
              expect(retries).to.eql(0)
            })
          },
          experimental: () => {
            expectActedWhileAnimating('button:first', 'click', () => cy.get('button:first').click({ waitForAnimations: false }))
          },
        })
      })

      it('passes options.animationDistanceThreshold to $actionability.ensureElIsNotAnimating', () => {
        byDriver({
          legacy: () => {
            cy.get('button:first').then(($btn) => $btn.animate({ width: '30em' }, 100)).click({ animationDistanceThreshold: 1000 }).then(() => {
              // One retry, because $actionability waits for two sets of position coordinates.
              expect(retries).to.eq(1)
            })
          },
          experimental: () => {
            expectActedWhileAnimating('button:first', 'click', () => cy.get('button:first').click({ animationDistanceThreshold: 1000 }))
          },
        })
      })

      it('passes config.animationDistanceThreshold to $actionability.ensureElIsNotAnimating', () => {
        byDriver({
          legacy: () => {
            const old = Cypress.config('animationDistanceThreshold')

            Cypress.config('animationDistanceThreshold', 1000)

            cy.get('button:first').then(($btn) => $btn.animate({ width: '30em' }, 100)).click().then(() => {
              try {
                // One retry, because $actionability waits for two sets of position coordinates.
                expect(retries).to.eq(1)
              } finally {
                Cypress.config('animationDistanceThreshold', old)
              }
            })
          },
          experimental: () => {
            const old = Cypress.config('animationDistanceThreshold')

            Cypress.config('animationDistanceThreshold', 1000)

            expectActedWhileAnimating('button:first', 'click', () => {
              cy.get('button:first').click().then(() => {
                Cypress.config('animationDistanceThreshold', old)
              })
            })
          },
        })
      })

      // https://github.com/cypress-io/cypress/issues/565
      it('scrolls a table cell under fixed and sticky headers into view in a small viewport', () => {
        cy.viewport(400, 400)
        cy.visit('/fixtures/issue-565.html')
        cy.get('td:first').click()
      })

      // https://github.com/cypress-io/cypress/issues/8279
      it('can click a button inside a large div with tabindex=0 without scrolling', () => {
        cy.visit('/fixtures/issue-8279.html')
        cy.get('#clickme').click()
      })

      describe('scroll-behavior', () => {
        afterEach(() => {
          byDriver({
            legacy: () => {
              cy.get('html').invoke('css', 'scrollBehavior', 'inherit')
            },
            experimental: () => {
              setStyle('html', 'scrollBehavior', 'inherit')
            },
          })
        })

        // https://github.com/cypress-io/cypress/issues/3200
        it('can scroll to and click elements in html with scroll-behavior: smooth', () => {
          byDriver({
            legacy: () => {
              cy.get('html').invoke('css', 'scrollBehavior', 'smooth')
              cy.get('#table tr:first').click()
              // Validate that the scrollBehavior is still smooth even after the actionability fixes we do
              cy.get('html').invoke('css', 'scrollBehavior').then((scrollBehavior) => expect(scrollBehavior).to.eq('smooth'))
            },
            experimental: () => {
              setStyle('html', 'scrollBehavior', 'smooth')
              cy.get('#table tr:first').click()
              // Validate that the scrollBehavior is still smooth even after the actionability fixes we do
              cy.get('html').should('have.css', 'scroll-behavior', 'smooth')
            },
          })
        })

        // https://github.com/cypress-io/cypress/issues/28150
        it('can scroll to and click elements in html with scroll-behavior: smooth and overflow-y: auto', () => {
          byDriver({
            legacy: () => {
              cy.get('html').invoke('css', 'scrollBehavior', 'smooth')
              cy.get('body').invoke('css', 'overflow-y', 'auto')
              cy.get('#table tr:first').click()
              // Validate that the scrollBehavior is still smooth even after the actionability fixes we do
              cy.get('html').invoke('css', 'scrollBehavior').then((scrollBehavior) => expect(scrollBehavior).to.eq('smooth'))
            },
            experimental: () => {
              setStyle('html', 'scrollBehavior', 'smooth')
              setStyle('body', 'overflowY', 'auto')
              cy.get('#table tr:first').click()
              // Validate that the scrollBehavior is still smooth even after the actionability fixes we do
              cy.get('html').should('have.css', 'scroll-behavior', 'smooth')
            },
          })
        })

        // https://github.com/cypress-io/cypress/issues/3200
        it('can scroll to and click elements in ancestor element with scroll-behavior: smooth', () => {
          byDriver({
            legacy: () => {
              cy.get('#dom').invoke('css', 'scrollBehavior', 'smooth')
              cy.get('#table tr:first').click()
              // Validate that the scrollBehavior is still smooth even after the actionability fixes we do
              cy.get('#dom').invoke('css', 'scrollBehavior').then((scrollBehavior) => expect(scrollBehavior).to.eq('smooth'))
            },
            experimental: () => {
              setStyle('#dom', 'scrollBehavior', 'smooth')
              cy.get('#table tr:first').click()
              // Validate that the scrollBehavior is still smooth even after the actionability fixes we do
              cy.get('#dom').should('have.css', 'scroll-behavior', 'smooth')
            },
          })
        })
      })

      describe('retries in after hook when failures', () => {
        it('clicks element in hook', () => {
          cy.on('fail', (err) => {
            expect(err.message).contain('expected true to be false')
          })

          expect(true).to.be.false
        })

        after(() => {
          byDriver({
            legacy: () => {
              const onClick = cy.stub()

              const $button = cy.$$('#button')

              $button.on('click', onClick)

              cy.get('#button').click().then(() => {
                expect(onClick).to.be.calledOnce
              })
            },
            experimental: () => {
              attachListeners(['click'])({ button: '#button' })

              cy.get('#button').click()
              cy.get('@button:click').should('be.calledOnce')
            },
          })
        })
      })

      describe('retries in afterEach hook when failures', () => {
        it('clicks element in hook', () => {
          cy.on('fail', (err) => {
            expect(err.message).contain('expected true to be false')

            return false
          })

          expect(true).to.be.false
        })

        afterEach(() => {
          byDriver({
            legacy: () => {
              const onClick = cy.stub()

              const $button = cy.$$('#button')

              $button.on('click', onClick)

              cy.get('#button').click().then(() => {
                expect(onClick).to.be.calledOnce
              })
            },
            experimental: () => {
              attachListeners(['click'])({ button: '#button' })

              cy.get('#button').click()
              cy.get('@button:click').should('be.calledOnce')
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
            cy.$$('button:first').click(function () {
              _.delay(() => {
                $(this).addClass('clicked')
              }, 50)

              return false
            })

            cy.get('button:first').click().should('have.class', 'clicked').then(function () {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('passed')

              expect(lastLog.get('ended')).to.be.true
            })
          },
          experimental: () => {
            cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
              button.addEventListener('click', (e) => {
                setTimeout(() => {
                  button.classList.add('clicked')
                }, 50)

                e.preventDefault()
                e.stopPropagation()
              })
            })

            cy.get('button:first').click().should('have.class', 'clicked').then(function () {
              const { lastLog } = this

              expect(lastLog.get('name')).to.eq('assert')
              expect(lastLog.get('state')).to.eq('passed')

              expect(lastLog.get('ended')).to.be.true
            })
          },
        })
      })

      it('eventually passes the assertion on multiple buttons', () => {
        byDriver({
          legacy: () => {
            cy.$$('button').click(function () {
              _.delay(() => {
                $(this).addClass('clicked')
              }, 50)

              return false
            })

            cy
            .get('button')
            .invoke('slice', 0, 2)
            .click({ multiple: true })
            .should('have.class', 'clicked')
          },
          experimental: () => {
            cy.get('button').evaluate((buttons: HTMLButtonElement[]) => {
              buttons.forEach((button) => {
                button.addEventListener('click', (e) => {
                  setTimeout(() => {
                    button.classList.add('clicked')
                  }, 50)

                  e.preventDefault()
                  e.stopPropagation()
                })
              })
            })

            cy
            .get('button')
            .invoke('slice', 0, 2)
            .click({ multiple: true })
            .should('have.class', 'clicked')
          },
        })
      })
    })

    describe('position argument', () => {
      it('can click center by default', (done) => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').css({ height: 100, width: 100 }).prependTo(cy.$$('body'))
            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0

            const span = $('<span>span</span>')
            .css('position', 'absolute')
            .css('left', left + 30)
            .css('top', top + 40)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .appendTo($btn)

            const clicked = _.after(2, () => {
              done()
            })

            span.on('click', clicked)
            $btn.on('click', clicked)

            cy.get('#button-covered-in-span').click()
          },
          experimental: () => {
            buttonWithSpan(30, 40)
            attachListeners(['click'])({ span: '#button-covered-in-span span', btn: '#button-covered-in-span' })

            cy.get('#button-covered-in-span').click()

            cy.get('@span:click').should('be.calledOnce')
            cy.get('@btn:click').should('be.calledOnce').then(() => done())
          },
        })
      })

      it('can click topLeft', (done) => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').css({ height: 100, width: 100 }).prependTo(cy.$$('body'))

            const $span = $('<span>span</span>')
            .css('position', 'absolute')
            .css('left', $btn.offset()?.left || 0)
            .css('top', $btn.offset()?.top || 0)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .appendTo($btn)

            const clicked = _.after(2, () => {
              done()
            })

            $span.on('click', clicked)
            $btn.on('click', clicked)

            cy.get('#button-covered-in-span').click('topLeft')
          },
          experimental: () => {
            buttonWithSpan(0, 0)
            attachListeners(['click'])({ span: '#button-covered-in-span span', btn: '#button-covered-in-span' })

            cy.get('#button-covered-in-span').click('topLeft')

            cy.get('@span:click').should('be.calledOnce')
            cy.get('@btn:click').should('be.calledOnce').then(() => done())
          },
        })
      })

      it('can click top', (done) => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').css({ height: 100, width: 100 }).prependTo(cy.$$('body'))
            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0
            const span = $('<span>span</span>')
            .css('position', 'absolute')
            .css('left', left + 30)
            .css('top', top)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .appendTo($btn)

            const clicked = _.after(2, () => {
              done()
            })

            span.on('click', clicked)
            $btn.on('click', clicked)

            cy.get('#button-covered-in-span').click('top')
          },
          experimental: () => {
            buttonWithSpan(30, 0)
            attachListeners(['click'])({ span: '#button-covered-in-span span', btn: '#button-covered-in-span' })

            cy.get('#button-covered-in-span').click('top')

            cy.get('@span:click').should('be.calledOnce')
            cy.get('@btn:click').should('be.calledOnce').then(() => done())
          },
        })
      })

      it('can click topRight', (done) => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').css({ height: 100, width: 100 }).prependTo(cy.$$('body'))
            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0
            const span = $('<span>span</span>')
            .css('position', 'absolute')
            .css('left', left + 80)
            .css('top', top)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .appendTo($btn)

            const clicked = _.after(2, () => {
              done()
            })

            span.on('click', clicked)
            $btn.on('click', clicked)

            cy.get('#button-covered-in-span').click('topRight')
          },
          experimental: () => {
            buttonWithSpan(80, 0)
            attachListeners(['click'])({ span: '#button-covered-in-span span', btn: '#button-covered-in-span' })

            cy.get('#button-covered-in-span').click('topRight')

            cy.get('@span:click').should('be.calledOnce')
            cy.get('@btn:click').should('be.calledOnce').then(() => done())
          },
        })
      })

      it('can click left', (done) => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').css({ height: 100, width: 100 }).prependTo(cy.$$('body'))
            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0
            const span = $('<span>span</span>')
            .css('position', 'absolute')
            .css('left', left)
            .css('top', top + 40)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .appendTo($btn)

            const clicked = _.after(2, () => {
              done()
            })

            span.on('click', clicked)
            $btn.on('click', clicked)

            cy.get('#button-covered-in-span').click('left')
          },
          experimental: () => {
            buttonWithSpan(0, 40)
            attachListeners(['click'])({ span: '#button-covered-in-span span', btn: '#button-covered-in-span' })

            cy.get('#button-covered-in-span').click('left')

            cy.get('@span:click').should('be.calledOnce')
            cy.get('@btn:click').should('be.calledOnce').then(() => done())
          },
        })
      })

      it('can click center', (done) => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').css({ height: 100, width: 100 }).prependTo(cy.$$('body'))
            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0
            const span = $('<span>span</span>')
            .css('position', 'absolute')
            .css('left', left + 30)
            .css('top', top + 40)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .appendTo($btn)

            const clicked = _.after(2, () => {
              done()
            })

            span.on('click', clicked)
            $btn.on('click', clicked)

            cy.get('#button-covered-in-span').click('center')
          },
          experimental: () => {
            buttonWithSpan(30, 40)
            attachListeners(['click'])({ span: '#button-covered-in-span span', btn: '#button-covered-in-span' })

            cy.get('#button-covered-in-span').click('center')

            cy.get('@span:click').should('be.calledOnce')
            cy.get('@btn:click').should('be.calledOnce').then(() => done())
          },
        })
      })

      it('can click right', (done) => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').css({ height: 100, width: 100 }).prependTo(cy.$$('body'))
            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0
            const span = $('<span>span</span>')
            .css('position', 'absolute')
            .css('left', left + 80)
            .css('top', top + 40)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .appendTo($btn)

            const clicked = _.after(2, () => {
              done()
            })

            span.on('click', clicked)
            $btn.on('click', clicked)

            cy.get('#button-covered-in-span').click('right')
          },
          experimental: () => {
            buttonWithSpan(80, 40)
            attachListeners(['click'])({ span: '#button-covered-in-span span', btn: '#button-covered-in-span' })

            cy.get('#button-covered-in-span').click('right')

            cy.get('@span:click').should('be.calledOnce')
            cy.get('@btn:click').should('be.calledOnce').then(() => done())
          },
        })
      })

      it('can click bottomLeft', (done) => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>')
            .attr('id', 'button-covered-in-span')
            .css({ height: 100, width: 100 })
            .prependTo(cy.$$('body'))

            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0
            const span = $('<span>span</span>')
            .css('position', 'absolute')
            .css('left', left)
            .css('top', top + 80)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .appendTo($btn)

            const clicked = _.after(2, () => {
              done()
            })

            span.on('click', clicked)
            $btn.on('click', clicked)

            cy.get('#button-covered-in-span').click('bottomLeft')
          },
          experimental: () => {
            buttonWithSpan(0, 80)
            attachListeners(['click'])({ span: '#button-covered-in-span span', btn: '#button-covered-in-span' })

            cy.get('#button-covered-in-span').click('bottomLeft')

            cy.get('@span:click').should('be.calledOnce')
            cy.get('@btn:click').should('be.calledOnce').then(() => done())
          },
        })
      })

      it('can click bottom', (done) => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').css({ height: 100, width: 100 }).prependTo(cy.$$('body'))
            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0
            const span = $('<span>span</span>')
            .css('position', 'absolute')
            .css('left', left + 30)
            .css('top', top + 80)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .appendTo($btn)

            const clicked = _.after(2, () => {
              done()
            })

            span.on('click', clicked)
            $btn.on('click', clicked)

            cy.get('#button-covered-in-span').click('bottom')
          },
          experimental: () => {
            buttonWithSpan(30, 80)
            attachListeners(['click'])({ span: '#button-covered-in-span span', btn: '#button-covered-in-span' })

            cy.get('#button-covered-in-span').click('bottom')

            cy.get('@span:click').should('be.calledOnce')
            cy.get('@btn:click').should('be.calledOnce').then(() => done())
          },
        })
      })

      it('can click bottomRight', (done) => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').css({ height: 100, width: 100 }).prependTo(cy.$$('body'))
            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0
            const span = $('<span>span</span>')
            .css('position', 'absolute')
            .css('left', left + 80)
            .css('top', top + 80)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .appendTo($btn)

            const clicked = _.after(2, () => {
              done()
            })

            span.on('click', clicked)
            $btn.on('click', clicked)

            cy.get('#button-covered-in-span').click('bottomRight')
          },
          experimental: () => {
            buttonWithSpan(80, 80)
            attachListeners(['click'])({ span: '#button-covered-in-span span', btn: '#button-covered-in-span' })

            cy.get('#button-covered-in-span').click('bottomRight')

            cy.get('@span:click').should('be.calledOnce')
            cy.get('@btn:click').should('be.calledOnce').then(() => done())
          },
        })
      })

      it('can pass options along with position', (done) => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').css({ height: 100, width: 100 }).prependTo(cy.$$('body'))

            $btn.on('click', () => {
              done()
            })

            cy.get('#button-covered-in-span').click('bottomRight', { force: true })
          },
          experimental: () => {
            insertHtml('body', 'afterbegin', '<button id="button-covered-in-span" style="height: 100px; width: 100px;">button covered</button>')
            attachListeners(['click'])({ btn: '#button-covered-in-span' })

            cy.get('#button-covered-in-span').click('bottomRight', { force: true })
            cy.get('@btn:click').should('be.called').then(() => done())
          },
        })
      })
    })

    describe('relative coordinate arguments', () => {
      it('can specify x and y', () => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>')
            .attr('id', 'button-covered-in-span')
            .css({ height: 100, width: 100 })
            .prependTo(cy.$$('body'))

            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0
            const $span = $('<span>span</span>')
            .css('position', 'absolute')
            .css('left', left + 50)
            .css('top', top + 65)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .appendTo($btn)

            cy.on('log:changed', (log, attr) => {
              if (log.name === 'click' && attr._emittedAttrs.coords) {
                expect(attr._emittedAttrs.coords).property('x')
                expect(attr._emittedAttrs.coords).property('y')
              }
            })

            const clicked = cy.stub()

            $span.on('click', clicked)
            $btn.on('click', clicked)

            cy.get('#button-covered-in-span').click(75, 78)
            .then(() => expect(clicked).calledTwice)
          },
          experimental: () => {
            buttonWithSpan(50, 65)
            attachListeners(['click'])({ span: '#button-covered-in-span span', btn: '#button-covered-in-span' })

            cy.on('log:changed', (log, attr) => {
              if (log.name === 'click' && attr._emittedAttrs.coords) {
                expect(attr._emittedAttrs.coords).property('x')
                expect(attr._emittedAttrs.coords).property('y')
              }
            })

            cy.get('#button-covered-in-span').click(75, 78)

            cy.get('@span:click').should('be.calledOnce')
            cy.get('@btn:click').should('be.calledOnce')
          },
        })
      })

      it('can pass options along with x, y', (done) => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').css({ height: 100, width: 100 }).prependTo(cy.$$('body'))

            $btn.on('click', () => {
              done()
            })

            cy.get('#button-covered-in-span').click(75, 78, { force: true })
          },
          experimental: () => {
            insertHtml('body', 'afterbegin', '<button id="button-covered-in-span" style="height: 100px; width: 100px;">button covered</button>')
            attachListeners(['click'])({ btn: '#button-covered-in-span' })

            cy.get('#button-covered-in-span').click(75, 78, { force: true })
            cy.get('@btn:click').should('be.called').then(() => done())
          },
        })
      })

      // https://github.com/cypress-io/cypress/issues/7319
      it('can specify x and/or y to be 0', () => {
        byDriver({
          legacy: () => {
            const $btn = $('<button id="click-button">button</button>')
            .prependTo(cy.$$('body'))

            cy.on('log:changed', (log, attr) => {
              if (log.name === 'click' && attr._emittedAttrs.coords) {
                const args = attr._emittedAttrs.message.split(', ').map((i) => parseInt(i))
                const coords = attr._emittedAttrs.coords
                const position = Cypress.dom.getElementPositioning($btn).fromAutWindow

                expect(coords.x).to.equal(coords.left).to.equal(position.left + args[0])
                expect(coords.y).to.equal(coords.top).to.equal(position.top + args[1])
              }
            })

            cy.get('#click-button').click(2, 2)
            cy.get('#click-button').click(0, 0)
            cy.get('#click-button').click(0, 2)
            cy.get('#click-button').click(2, 0)
          },
          experimental: () => {
            insertHtml('body', 'afterbegin', '<button id="click-button">button</button>')

            // what Cypress.dom.getElementPositioning($btn).fromAutWindow gives for the button in the AUT
            cy.get('#click-button').evaluate(([button]: HTMLButtonElement[]) => {
              const rect = button.getBoundingClientRect()

              return { top: Math.ceil(rect.top + window.scrollY), left: rect.left + window.scrollX }
            }).then((position) => {
              cy.on('log:changed', (log, attr) => {
                if (log.name === 'click' && attr._emittedAttrs.coords) {
                  const args = attr._emittedAttrs.message.split(', ').map((i) => parseInt(i))
                  const coords = attr._emittedAttrs.coords

                  expect(coords.x).to.equal(coords.left).to.equal(position.left + args[0])
                  expect(coords.y).to.equal(coords.top).to.equal(position.top + args[1])
                }
              })

              cy.get('#click-button').click(2, 2)
              cy.get('#click-button').click(0, 0)
              cy.get('#click-button').click(0, 2)
              cy.get('#click-button').click(2, 0)
            })
          },
        })
      })
    })

    describe('iframes', () => {
      // https://github.com/cypress-io/cypress/issues/5449
      it('can type into click inside iframe with hover state', () => {
        byDriver({
          legacy: () => {
            cy.$$('<iframe src="/fixtures/dom.html"/>').prependTo(cy.$$('body'))

            // type into aut
            cy.get('input:first').click()

            // type into iframe
            cy.get('iframe:first')
            .should((iframe) => expect(iframe.contents().find('#tabindex')).to.exist)
            .then((iframe) => cy.wrap(iframe.contents().find('#tabindex'), { log: false }))
            .click()

            // type into aut again
            cy.get('input:first').click()
          },
          experimental: () => {
            insertHtml('body', 'afterbegin', '<iframe src="/fixtures/dom.html"></iframe>')

            // type into aut
            cy.get('input:first').click()

            // type into iframe: the locator for its body finds it again in the AUT, and `.find()` retries
            // until the iframe has loaded
            cy.get('iframe:first').its('contentDocument.body').find('#tabindex').click()

            // type into aut again
            cy.get('input:first').click()
          },
        })
      })
    })

    describe('mousedown', () => {
      it('gives focus after mousedown', (done) => {
        byDriver({
          legacy: () => {
            const input = cy.$$('input:first')

            input.get(0).addEventListener('focus', (e) => {
              const obj = _.pick(e, 'bubbles', 'cancelable', 'view', 'which', 'relatedTarget', 'detail', 'type')

              expect(obj).to.deep.eq({
                bubbles: false,
                cancelable: false,
                view: cy.state('window'),
                // chrome no longer fires pageX and pageY
                // pageX: 0
                // pageY: 0
                which: 0,
                relatedTarget: null,
                detail: 0,
                type: 'focus',
              })

              done()
            })

            cy.get('input:first').click()
          },
          experimental: () => {
            recordEvents('input:first', 'focus', 'focus')

            cy.get('input:first').click()

            cy.get('@focus').should('be.calledOnce').its('firstCall.args.0').then((e) => {
              const obj = _.pick(e, 'bubbles', 'cancelable', 'isView', 'which', 'relatedTarget', 'detail', 'type')

              expect(obj).to.deep.eq({
                bubbles: false,
                cancelable: false,
                isView: true,
                // chrome no longer fires pageX and pageY
                // pageX: 0
                // pageY: 0
                which: 0,
                relatedTarget: null,
                detail: 0,
                type: 'focus',
              })

              done()
            })
          },
        })
      })

      it('gives focusin after mousedown', (done) => {
        byDriver({
          legacy: () => {
            const input = cy.$$('input:first')

            input.get(0).addEventListener('focusin', (e) => {
              const obj = _.pick(e, 'bubbles', 'cancelable', 'view', 'which', 'relatedTarget', 'detail', 'type')

              expect(obj).to.deep.eq({
                bubbles: true,
                cancelable: false,
                view: cy.state('window'),
                // pageX: 0
                // pageY: 0
                which: 0,
                relatedTarget: null,
                detail: 0,
                type: 'focusin',
              })

              done()
            })

            cy.get('input:first').click()
          },
          experimental: () => {
            recordEvents('input:first', 'focusin', 'focusin')

            cy.get('input:first').click()

            cy.get('@focusin').should('be.calledOnce').its('firstCall.args.0').then((e) => {
              const obj = _.pick(e, 'bubbles', 'cancelable', 'isView', 'which', 'relatedTarget', 'detail', 'type')

              expect(obj).to.deep.eq({
                bubbles: true,
                cancelable: false,
                isView: true,
                // pageX: 0
                // pageY: 0
                which: 0,
                relatedTarget: null,
                detail: 0,
                type: 'focusin',
              })

              done()
            })
          },
        })
      })

      it('gives all events in order', () => {
        byDriver({
          legacy: () => {
            const events: any[] = []

            const input = cy.$$('input:first')

            _.each('focus focusin mousedown mouseup click'.split(' '), (event) => {
              input.get(0).addEventListener(event, () => {
                events.push(event)
              })
            })

            cy.get('input:first').click().then(() => {
              expect(events).to.deep.eq(['mousedown', 'focus', 'focusin', 'mouseup', 'click'])
            })
          },
          experimental: () => {
            recordEvents('input:first', 'focus focusin mousedown mouseup click', 'events')

            cy.get('input:first').click()

            cy.get('@events').should('have.callCount', 5).its('args').then((args) => {
              expect(_.map(args, '0.type')).to.deep.eq(['mousedown', 'focus', 'focusin', 'mouseup', 'click'])
            })
          },
        })
      })

      it('does not give focus if mousedown is defaultPrevented', (done) => {
        byDriver({
          legacy: () => {
            const input = cy.$$('input:first')

            input.get(0).addEventListener('focus', () => {
              done('should not have received focused event')
            })

            input.get(0).addEventListener('mousedown', (e) => {
              e.preventDefault()

              expect(e.defaultPrevented).to.be.true
            })

            cy.get('input:first').click().then(() => {
              done()
            })
          },
          experimental: () => {
            recordEvents('input:first', 'focus', 'focus')
            preventDefault('input:first', 'mousedown')
            recordEvents('input:first', 'mousedown', 'mousedown')

            cy.get('input:first').click()

            cy.get('@mousedown').should('be.calledOnce').its('firstCall.args.0.defaultPrevented').should('be.true')
            cy.get('@focus').should('not.be.called').then(() => done())
          },
        })
      })

      it('still gives focus to the focusable element even when click is issued to child element', () => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>', { id: 'button-covered-in-span' }).prependTo(cy.$$('body'))

            $('<span>span in button</span>').css({ padding: 5, display: 'inline-block', backgroundColor: 'yellow' }).appendTo($btn)

            cy
            .get('#button-covered-in-span').click()
            .focused().should('have.id', 'button-covered-in-span')
          },
          experimental: () => {
            insertHtml('body', 'afterbegin', '<button id="button-covered-in-span"><span style="padding: 5px; display: inline-block; background-color: yellow;">span in button</span></button>')

            cy
            .get('#button-covered-in-span').click()
            .focused().should('have.id', 'button-covered-in-span')
          },
        })
      })

      it('will not fire focus events when nothing can receive focus', () => {
        byDriver({
          legacy: () => {
            const onFocus = cy.stub()
            const win = cy.state('window')
            const $body = cy.$$('body')
            const $div = cy.$$('#nested-find')

            $(win).on('focus', onFocus)
            $body.on('focus', onFocus)
            $div.on('focus', onFocus)

            cy
            .get('#nested-find').click()
            .then(() => {
              expect(onFocus).not.to.be.called
            })
          },
          experimental: () => {
            recordEvents('window', 'focus', 'focus')
            recordEvents('body', 'focus', 'focus')
            recordEvents('#nested-find', 'focus', 'focus')
            recordEvents('#nested-find', 'click', 'click')

            cy.get('#nested-find').click()

            cy.get('@click').should('be.calledOnce')
            cy.get('@focus').should('not.be.called')
          },
        })
      })

      it('will fire pointerdown event', () => {
        // cy.get('input').eq(1).click()
        // cy.get('input').eq(2).click()
        // cy.get('input').eq(4).click()
        cy.get('textarea:first').click()
        // cy.get('input').eq(3).click()
        cy.get('input:first').click()
        // cy.get('input').eq(1).click()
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
      })

      it('throws when not a dom subject', (done) => {
        cy.on('fail', () => {
          done()
        })

        cy.click()
      })

      it('throws when attempting to click multiple elements', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.eq(`\`cy.click()\` can only be called on a single element. Your subject contained 4 elements. Pass \`{ multiple: true }\` if you want to serially click each element.`)
          expect(err.docsUrl).to.eq('https://on.cypress.io/click')
          done()
        })

        cy.get('.badge-multi').click()
      })

      // This is an instance of an unfixable detached DOM error: .then() is a command, so it sets the subject to a
      // *specific element*, which then gets detached.

      // The error message tells the user exactly how to fix this case.
      it('throws when subject is detached during actionability', (done) => {
        byDriver({
          legacy: () => {
            cy.on('fail', (err) => {
              expect(err.message).to.include('`cy.click()` failed because the page updated while this command was executing.')
              expect(err.message).to.include('You can typically solve this by breaking up a chain.')

              done()
            })

            cy.get('input:first')
            .then(($el) => {
              cy.on('scrolled', () => $el.remove())
            })
            .click()
          },
          experimental: () => {
            cy.on('fail', (err) => {
              expect(err.message).to.include('`cy.click()` failed because the page updated while this command was executing.')
              expect(err.message).to.include('You can typically solve this by breaking up a chain.')

              done()
            })

            // the page removes the input when .click() scrolls it into view, as the driver's `scrolled` event does
            insertHtml('body', 'beforeend', '<div style="height: 3000px;"></div><input id="detached-input" />')
            cy.get('#detached-input').evaluate(([input]: HTMLInputElement[]) => {
              window.addEventListener('scroll', () => input.remove(), { once: true })
            })

            cy.get('#detached-input').click()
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

        cy.click()
      })

      it('throws when any member of the subject isnt visible', function (done) {
        byDriver({
          legacy: () => {
            // sometimes the command will timeout early with
            // Error: coordsHistory must be at least 2 sets of coords
            cy.timeout(300)

            cy.$$('#three-buttons button').show().last().hide()

            cy.on('fail', (err) => {
              const { lastLog, logs } = this
              const logsArr = logs.map((log) => log.get().consoleProps())

              expect(logsArr).to.have.length(4)
              expect(lastLog.get('error')).to.eq(err)
              expect(err.message).to.include('`cy.click()` failed because this element is not visible')

              done()
            })

            cy.get('#three-buttons button').click({ multiple: true })
          },
          experimental: () => {
            // sometimes the command will timeout early with
            // Error: coordsHistory must be at least 2 sets of coords
            cy.timeout(300)

            cy.get('#three-buttons button').evaluate((buttons: HTMLButtonElement[]) => {
              buttons.forEach((button) => {
                button.style.display = ''
              })

              buttons[buttons.length - 1].style.display = 'none'
            })

            cy.on('fail', (err) => {
              const { lastLog, logs } = this
              const logsArr = logs.map((log) => log.get().consoleProps())

              expect(logsArr).to.have.length(4)
              expect(lastLog.get('error')).to.eq(err)
              expect(err.message).to.include('`cy.click()` failed because this element is not visible')

              done()
            })

            cy.get('#three-buttons button').click({ multiple: true })
          },
        })
      })

      it('throws when the element has `opacity: 0` but is not visible', function (done) {
        cy.on('fail', (err) => {
          expect(this.logs.length).eq(2)
          expect(err.message).not.to.contain('CSS property: `opacity: 0`')
          expect(err.message).to.contain('`cy.click()` failed because this element')
          expect(err.message).to.contain('is being covered by another element')

          done()
        })

        cy.get('#opacity-0-hidden').click()
      })

      it('throws when element with `opacity: 0` is covering element', function (done) {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').prependTo(cy.$$('body'))
            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0

            $('<span>span on button</span>')
            .css('opacity', 0)
            .css('position', 'absolute')
            .css('left', left)
            .css('top', top)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .prependTo(cy.$$('body'))

            cy.on('fail', (err) => {
              expect(this.logs.length).eq(2)
              expect(err.message).to.include('is being covered by another element')
              done()
            })

            cy.get('#button-covered-in-span').click()
          },
          experimental: () => {
            coverButtonWithSpan('opacity: 0;')

            cy.on('fail', (err) => {
              expect(this.logs.length).eq(2)
              expect(err.message).to.include('is being covered by another element')
              done()
            })

            cy.get('#button-covered-in-span').click()
          },
        })
      })

      it('throws when subject is disabled', function (done) {
        byDriver({
          legacy: () => {
            cy.$$('#button').prop('disabled', true)

            cy.on('fail', (err) => {
              // get + click logs
              expect(this.logs.length).eq(2)
              expect(err.message).to.include('`cy.click()` failed because this element is `disabled`:\n')

              done()
            })

            cy.get('#button').click()
          },
          experimental: () => {
            cy.get('#button', { log: false }).evaluate({ log: false }, ([button]: HTMLButtonElement[]) => {
              button.disabled = true
            })

            cy.on('fail', (err) => {
              // get + click logs
              expect(this.logs.length).eq(2)
              expect(err.message).to.include('`cy.click()` failed because this element is `disabled`:\n')

              done()
            })

            cy.get('#button').click()
          },
        })
      })

      it('throws when a non-descendent element is covering subject', function (done) {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').prependTo(cy.$$('body'))
            const left = $btn.offset()?.left || 0
            const top = $btn.offset()?.top || 0
            const span = $('<span>span on button</span>')
            .css('position', 'absolute')
            .css('left', left)
            .css('top', top)
            .css('padding', '5px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .prependTo(cy.$$('body'))

            cy.once('fail', (err) => {
              const { lastLog } = this

              // get + click logs
              expect(this.logs.length).eq(2)
              expect(lastLog.get('error')).to.eq(err)

              // there should still be 2 snapshots on error (before + after)
              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[0]).to.be.an('object')
              expect(lastLog.get('snapshots')[0].name).to.eq('before')
              expect(lastLog.get('snapshots')[1]).to.be.an('object')
              expect(lastLog.get('snapshots')[1].name).to.eq('after')
              expect(err.message).to.include('`cy.click()` failed because this element')
              expect(err.message).to.include('is being covered by another element')
              expect(err.docsUrl).to.eq('https://on.cypress.io/element-cannot-be-interacted-with')

              const clickLog = this.logs[1]

              expect(clickLog.get('name')).to.eq('click')

              const console = clickLog.invoke('consoleProps')

              expect(console.props['Tried to Click']).to.eq($btn.get(0))
              expect(console.props['But its Covered By']).to.eq(span.get(0))

              done()
            })

            cy.get('#button-covered-in-span').click()
          },
          experimental: () => {
            coverButtonWithSpan('background-color: yellow;')

            cy.once('fail', (err) => {
              const { lastLog } = this

              // get + click logs
              expect(this.logs.length).eq(2)
              expect(lastLog.get('error')).to.eq(err)

              // there should still be 2 snapshots on error (before + after)
              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[0]).to.be.an('object')
              expect(lastLog.get('snapshots')[0].name).to.eq('before')
              expect(lastLog.get('snapshots')[1]).to.be.an('object')
              expect(lastLog.get('snapshots')[1].name).to.eq('after')
              expect(err.message).to.include('`cy.click()` failed because this element')
              expect(err.message).to.include('is being covered by another element')
              expect(err.docsUrl).to.eq('https://on.cypress.io/element-cannot-be-interacted-with')

              const clickLog = this.logs[1]

              expect(clickLog.get('name')).to.eq('click')

              const console = clickLog.invoke('consoleProps')

              // the elements are in the AUT, so the log describes them
              expect(console.props['Tried to Click']).to.eq('<button#button-covered-in-span>')
              expect(console.props['But its Covered By']).to.eq('<span#span-covering-button>')

              done()
            })

            cy.get('#button-covered-in-span').click()
          },
        })
      })

      it('throws when non-descendent element is covering with fixed position', function (done) {
        byDriver({
          legacy: () => {
            const $btn = $('<button>button covered</button>').attr('id', 'button-covered-in-span').prependTo(cy.$$('body'))
            const span = $('<span>span on button</span>')
            .css('position', 'fixed')
            .css('left', '0px')
            .css('top', '0px')
            .css('padding', '20px')
            .css('display', 'inline-block')
            .css('backgroundColor', 'yellow')
            .prependTo(cy.$$('body'))

            cy.on('fail', (err) => {
              const { lastLog } = this

              // get + click logs
              expect(this.logs.length).eq(2)
              expect(lastLog.get('error')).to.eq(err)

              // there should still be 2 snapshots on error (before + after)
              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[0]).to.be.an('object')
              expect(lastLog.get('snapshots')[0].name).to.eq('before')
              expect(lastLog.get('snapshots')[1]).to.be.an('object')
              expect(lastLog.get('snapshots')[1].name).to.eq('after')
              expect(err.message).to.include('`cy.click()` failed because this element')
              expect(err.message).to.include('is being covered by another element')
              expect(err.docsUrl).to.eq('https://on.cypress.io/element-cannot-be-interacted-with')

              const console = lastLog.invoke('consoleProps')

              expect(console.props['Tried to Click']).to.eq($btn.get(0))
              expect(console.props['But its Covered By']).to.eq(span.get(0))

              done()
            })

            cy.get('#button-covered-in-span').click()
          },
          experimental: () => {
            insertHtml('body', 'afterbegin', '<button id="button-covered-in-span">button covered</button>')
            insertHtml('body', 'afterbegin', '<span id="span-covering-button" style="position: fixed; left: 0px; top: 0px; padding: 20px; display: inline-block; background-color: yellow;">span on button</span>')

            cy.on('fail', (err) => {
              const { lastLog } = this

              // get + click logs
              expect(this.logs.length).eq(2)
              expect(lastLog.get('error')).to.eq(err)

              // there should still be 2 snapshots on error (before + after)
              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[0]).to.be.an('object')
              expect(lastLog.get('snapshots')[0].name).to.eq('before')
              expect(lastLog.get('snapshots')[1]).to.be.an('object')
              expect(lastLog.get('snapshots')[1].name).to.eq('after')
              expect(err.message).to.include('`cy.click()` failed because this element')
              expect(err.message).to.include('is being covered by another element')
              expect(err.docsUrl).to.eq('https://on.cypress.io/element-cannot-be-interacted-with')

              const console = lastLog.invoke('consoleProps')

              // the elements are in the AUT, so the log describes them
              expect(console.props['Tried to Click']).to.eq('<button#button-covered-in-span>')
              expect(console.props['But its Covered By']).to.eq('<span#span-covering-button>')

              done()
            })

            cy.get('#button-covered-in-span').click()
          },
        })
      })

      it('throws when element is fixed position and being covered', function (done) {
        byDriver({
          legacy: () => {
            $('<button>button covered</button>')
            .attr('id', 'button-covered-in-span')
            .css('position', 'fixed')
            .css('left', '0px')
            .css('top', '0px')
            .prependTo(cy.$$('body'))

            $('<span>span on button</span>')
            .css({ position: 'fixed', left: 0, top: 0, padding: 20, display: 'inline-block', backgroundColor: 'yellow', zIndex: 10 })
            .prependTo(cy.$$('body'))

            cy.on('fail', (err) => {
              const { lastLog } = this

              // get + click logs
              expect(this.logs.length).eq(2)
              expect(lastLog.get('error')).to.eq(err)

              // there should still be 2 snapshots on error (before + after)
              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[0]).to.be.an('object')
              expect(lastLog.get('snapshots')[0].name).to.eq('before')
              expect(lastLog.get('snapshots')[1]).to.be.an('object')
              expect(lastLog.get('snapshots')[1].name).to.eq('after')
              expect(err.message).to.include('`cy.click()` failed because this element:')
              expect(err.message).to.include('is being covered by another element:')
              expect(err.docsUrl).to.eq('https://on.cypress.io/element-cannot-be-interacted-with')

              done()
            })

            cy.get('#button-covered-in-span').click()
          },
          experimental: () => {
            insertHtml('body', 'afterbegin', '<button id="button-covered-in-span" style="position: fixed; left: 0px; top: 0px;">button covered</button>')
            insertHtml('body', 'afterbegin', '<span style="position: fixed; left: 0px; top: 0px; padding: 20px; display: inline-block; background-color: yellow; z-index: 10;">span on button</span>')

            cy.on('fail', (err) => {
              const { lastLog } = this

              // get + click logs
              expect(this.logs.length).eq(2)
              expect(lastLog.get('error')).to.eq(err)

              // there should still be 2 snapshots on error (before + after)
              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[0]).to.be.an('object')
              expect(lastLog.get('snapshots')[0].name).to.eq('before')
              expect(lastLog.get('snapshots')[1]).to.be.an('object')
              expect(lastLog.get('snapshots')[1].name).to.eq('after')
              expect(err.message).to.include('`cy.click()` failed because this element:')
              expect(err.message).to.include('is being covered by another element:')
              expect(err.docsUrl).to.eq('https://on.cypress.io/element-cannot-be-interacted-with')

              done()
            })

            cy.get('#button-covered-in-span').click()
          },
        })
      })

      it('throws when element is hidden and theres no element specifically covering it', (done) => {
        byDriver({
          legacy: () => {
            // i cant come up with a way to easily make getElementAtCoordinates
            // return null so we are just forcing it to return null to simulate
            // the element being "hidden" so to speak but still displacing space

            cy.stub(Cypress.dom, 'getElementAtPointFromViewport').returns(null)

            cy.on('fail', (err) => {
              expect(err.message).to.include('`cy.click()` failed because the center of this element is hidden from view:')
              expect(err.message).to.include('<li>quux</li>')
              expect(err.docsUrl).to.eq('https://on.cypress.io/element-cannot-be-interacted-with')

              done()
            })

            cy.get('#overflow-auto-container').contains('quux').click()
          },
          experimental: () => {
            // NOTE: this stubs the driver's Cypress.dom.getElementAtPointFromViewport to make an element look
            // hidden; the agent checks actionability in the AUT, which a stub in the spec can't reach
            done()
          },
        })
      })

      it('throws when attempting to click a <select> element', function (done) {
        cy.on('fail', (err) => {
          assertLogLength(this.logs, 2)
          expect(err.message).to.eq('`cy.click()` cannot be called on a `<select>` element. Use `cy.select()` command instead to change the value.')
          expect(err.docsUrl).to.eq('https://on.cypress.io/select')

          done()
        })

        cy.get('select:first').click()
      })

      it('throws when provided invalid position', function (done) {
        cy.on('fail', (err) => {
          assertLogLength(this.logs, 2)
          expect(err.message).to.eq('Invalid position argument: `foo`. Position may only be topLeft, top, topRight, left, center, right, bottomLeft, bottom, bottomRight.')

          done()
        })

        // @ts-expect-error - testing invalid arg
        cy.get('button:first').click('foo')
      })

      it('throws when element animation exceeds timeout', (done) => {
        byDriver({
          legacy: () => {
            // force the animation calculation to think we moving at a huge distance ;-)
            cy.stub(Cypress.utils, 'getDistanceBetween').returns(100000)

            let clicks = 0

            cy.$$('button:first').on('click', () => {
              clicks += 1
            })

            cy.on('fail', (err) => {
              expect(clicks).to.eq(0)
              expect(err.message).to.include('`cy.click()` could not be issued because this element is currently animating:\n')
              expect(err.docsUrl).to.eq('https://on.cypress.io/element-is-animating')

              done()
            })

            cy.get('button:first').click()
          },
          experimental: () => {
            // the button moves far further each frame than the distance threshold, for longer than the timeout
            const click = animateButton()

            cy.on('fail', (err) => {
              expect(click).not.to.be.called
              expect(err.message).to.include('`cy.click()` could not be issued because this element is currently animating:\n')
              expect(err.docsUrl).to.eq('https://on.cypress.io/element-is-animating')

              done()
            })

            cy.get('button:first').click()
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
          // @ts-expect-error - TODO: window.chai isn't defined here in types
          expect(lastLog.get('error')).to.be.an.instanceof(window.chai.AssertionError)

          done()
        })

        cy.get('button:first').click().should('have.class', 'clicked')
      })

      it('does not log an additional log on failure', function (done) {
        cy.on('fail', () => {
          assertLogLength(this.logs, 3)

          done()
        })

        cy.get('button:first').click().should('have.class', 'clicked')
      })
    })

    describe('.log', () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          this.lastLog = log

          this.logs.push(log)
        })
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('button:first').click({ log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog.get('name'), 'log name').to.not.eq('click')
          expect(hiddenLog).to.be.undefined
        })
      })

      it('can send hidden log when protocol is enabled', function () {
        cy.state('isProtocolEnabled', true)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('button:first').click({ log: false })

        cy.then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog.get('name'), 'log name').to.not.eq('click')

          expect(hiddenLog.get('name'), 'log name').to.eq('click')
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
              if (log.get('name') === 'click') {
                expect(log.get('state')).to.eq('pending')
                expect(log.get('$el').get(0)).to.eq(button.get(0))

                done()
              }
            })

            cy.get('button:first').click()
          },
          experimental: () => {
            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'click') {
                expect(log.get('state')).to.eq('pending')
                // the log keeps the subject's locator as `remoteSubject` rather than an element in $el
                expect(log.remoteSubject?.selector).to.eq('button:first')

                done()
              }
            })

            cy.get('button:first').click()
          },
        })
      })

      it('snapshots before clicking', function (done) {
        byDriver({
          legacy: () => {
            cy.$$('button:first').click(() => {
              const { lastLog } = this

              expect(lastLog.get('snapshots').length).to.eq(1)
              expect(lastLog.get('snapshots')[0].name).to.eq('before')
              expect(lastLog.get('snapshots')[0].body).to.be.an('object')

              done()
            })

            cy.get('button:first').click()
          },
          experimental: () => {
            // the page's listener can't read the log, so the snapshot's time shows it was taken before the click
            let clickLog

            // the stub's call adds a log of its own, so lastLog may not be the click's
            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'click') {
                clickLog = log
              }
            })

            cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
              button.addEventListener('click', () => {
                button.dataset.clickedAt = String(Date.now())
              }, { once: true })
            })

            cy.get('button:first').click().then(() => {
              const snapshots = clickLog.get('snapshots')

              cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => Number(button.dataset.clickedAt)).then((time) => {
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

      it('snapshots after clicking', () => {
        byDriver({
          legacy: () => {
            cy.get('button:first').click().then(function () {
              const { lastLog } = this

              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[1].name).to.eq('after')

              expect(lastLog.get('snapshots')[1].body).to.be.an('object')
            })
          },
          experimental: () => {
            cy.get('button:first').click().then(function () {
              const { lastLog } = this

              expect(lastLog.get('snapshots').length).to.eq(2)
              expect(lastLog.get('snapshots')[1].name).to.eq('after')

              // the snapshot is taken in the AUT and kept there, so the log holds a reference to it rather than its body
              expect(lastLog.get('snapshots')[1].remote).to.be.an('object')
            })
          },
        })
      })

      it('returns only the $el for the element of the subject that was clicked', () => {
        byDriver({
          legacy: () => {
            const clicks: any[] = []

            // append two buttons
            const button = () => {
              return $(`<button class='clicks'>click</button>`)
            }

            cy.$$('body').append(button()).append(button())

            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'click') {
                clicks.push(log)
              }
            })

            cy.get('button.clicks').click({ multiple: true }).then(($buttons) => {
              expect($buttons.length).to.eq(2)
              expect(clicks.length).to.eq(2)

              expect(clicks[1].get('$el').get(0)).to.eq($buttons.last().get(0))
            })
          },
          experimental: () => {
            const clicks: any[] = []

            // append two buttons
            cy.get('body').evaluate(([body]: HTMLBodyElement[]) => {
              for (let i = 0; i < 2; i++) {
                const button = document.createElement('button')

                button.className = 'clicks'
                button.textContent = 'click'
                button.id = i === 1 ? 'last-click' : ''
                body.append(button)
              }
            })

            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'click') {
                clicks.push(log)
              }
            })

            cy.get('button.clicks').click({ multiple: true }).should('have.length', 2).then(() => {
              expect(clicks.length).to.eq(2)

              cy.wrap(clicks[1].remoteSubject).should('have.length', 1).and('have.id', 'last-click')
            })
          },
        })
      })

      it('logs only 1 click event', () => {
        const logs: any[] = []

        cy.on('log:added', (attrs, log) => {
          if (log.get('name') === 'click') {
            logs.push(log)
          }
        })

        cy.get('button:first').click().then(() => {
          expect(logs.length).to.eq(1)
        })
      })

      it('passes in coords', () => {
        byDriver({
          legacy: () => {
            cy.get('button').first().click().then(function ($btn) {
              const { lastLog } = this

              $btn.blur() // blur which removes focus styles which would change coords
              const { fromElWindow } = Cypress.dom.getElementCoordinatesByPosition($btn)

              expect(lastLog.get('coords')).to.deep.eq(fromElWindow)
            })
          },
          experimental: () => {
            let clickLog

            // .blur() adds a log of its own, so lastLog isn't the click's
            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'click') {
                clickLog = log
              }
            })

            cy.get('button').first().click()

            // blur which removes focus styles which would change coords
            cy.get('button').first().blur()

            centerFromWindow('button:first').then((fromElWindow) => {
              expect(clickLog.get('coords')).to.deep.eq(fromElWindow)
            })
          },
        })
      })

      it('ends', () => {
        const logs: any[] = []

        cy.on('log:added', (attrs, log) => {
          if (log.get('name') === 'click') {
            logs.push(log)
          }
        })

        cy.get('#three-buttons button').click({ multiple: true }).then(() => {
          _.each(logs, (log) => {
            expect(log.get('state')).to.eq('passed')

            expect(log.get('ended')).to.be.true
          })
        })
      })

      it('logs { multiple: true} options', () => {
        cy.get('span').invoke('slice', 0, 2).click({ multiple: true, timeout: 1000 }).then(function () {
          const { lastLog } = this

          expect(lastLog.get('message')).to.eq('{multiple: true, timeout: 1000}')

          expect(lastLog.invoke('consoleProps').props.Options).to.deep.eq({ multiple: true, timeout: 1000 })
        })
      })

      it('#consoleProps', () => {
        byDriver({
          legacy: () => {
            cy.get('button').first().click().then(function ($btn) {
              const { lastLog } = this

              const rect = $btn.get(0).getBoundingClientRect()
              const consoleProps = lastLog.invoke('consoleProps')
              const { fromElWindow } = Cypress.dom.getElementCoordinatesByPosition($btn)

              // this button should be 60 pixels wide
              expect(rect.width).to.eq(60)

              expect(consoleProps.props.Coords.x).to.be.closeTo(fromElWindow.x, 1) // ensure we are within 1
              expect(consoleProps.props.Coords.y).to.be.closeTo(fromElWindow.y, 1) // ensure we are within 1

              expect(consoleProps.props).to.containSubset({
                'Applied To': lastLog.get('$el').get(0),
                'Elements': 1,
              })
            })
          },
          experimental: () => {
            cy.get('button').first().click()

            centerFromWindow('button:first').then(function (fromElWindow) {
              const { lastLog } = this

              const consoleProps = lastLog.invoke('consoleProps')

              // this button should be 60 pixels wide
          cy.get('button:first', { log: false }).evaluate({ log: false }, ([button]: HTMLButtonElement[]) => button.getBoundingClientRect().width).should('eq', 60)

              expect(consoleProps.props.Coords.x).to.be.closeTo(fromElWindow.x, 1) // ensure we are within 1
              expect(consoleProps.props.Coords.y).to.be.closeTo(fromElWindow.y, 1) // ensure we are within 1

              // the element is in the AUT, so the log describes it
              expect(consoleProps.props).to.containSubset({
                'Applied To': '<button>',
                'Elements': 1,
              })
            })
          },
        })
      })

      it('#consoleProps actual element clicked', () => {
        byDriver({
          legacy: () => {
            const $btn = $('<button>', {
              id: 'button-covered-in-span',
            })
            .prependTo(cy.$$('body'))

            const $span = $('<span>span in button</span>')
            .css({ padding: 5, display: 'inline-block', backgroundColor: 'yellow' })
            .appendTo($btn)

            cy.get('#button-covered-in-span').click().then(function () {
              expect(this.lastLog.invoke('consoleProps').props['Actual Element Clicked']).to.eq($span.get(0))
            })
          },
          experimental: () => {
            insertHtml('body', 'afterbegin', '<button id="button-covered-in-span"><span id="span-in-button" style="padding: 5px; display: inline-block; background-color: yellow;">span in button</span></button>')

            cy.get('#button-covered-in-span').click().then(function () {
              // the element is in the AUT, so the log describes it
              expect(this.lastLog.invoke('consoleProps').props['Actual Element Clicked']).to.eq('<span#span-in-button>')
            })
          },
        })
      })

      it('#consoleProps groups MouseDown', () => {
        byDriver({
          legacy: () => {
            cy.$$('input:first').mousedown(_.stubFalse)

            cy.get('input:first').click().then(function () {
              const consoleProps = this.lastLog.invoke('consoleProps')

              expect(consoleProps.table[1]()).to.containSubset({
                'name': 'Mouse Events',
                'data': [
                  {
                    'Event Type': 'pointerover',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                  {
                    'Event Type': 'mouseover',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                  {
                    'Event Type': 'pointermove',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                  {
                    'Event Type': 'mousemove',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                  {
                    'Event Type': 'pointerdown',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                  {
                    'Event Type': 'mousedown',
                    'Target Element': { id: 'input' },
                    'Prevented Default': true,
                    'Stopped Propagation': true,
                  },
                  {
                    'Event Type': 'pointerup',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                  {
                    'Event Type': 'mouseup',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                  {
                    'Event Type': 'click',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                ],
              })
            })
          },
          experimental: () => {
            cancelEvent('input:first', 'mousedown')

            cy.get('input:first').click().then(function () {
              const consoleProps = this.lastLog.invoke('consoleProps')

              expect(consoleProps.table[1]()).to.containSubset({
                'name': 'Mouse Events',
                'data': [
                  {
                    'Event Type': 'pointerover',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                  {
                    'Event Type': 'mouseover',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                  {
                    'Event Type': 'pointermove',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                  {
                    'Event Type': 'mousemove',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                  {
                    'Event Type': 'pointerdown',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                  {
                    'Event Type': 'mousedown',
                    'Target Element': { id: 'input' },
                    'Prevented Default': true,
                    'Stopped Propagation': true,
                  },
                  {
                    'Event Type': 'pointerup',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                  {
                    'Event Type': 'mouseup',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                  {
                    'Event Type': 'click',
                    'Target Element': { id: 'input' },
                    'Prevented Default': null,
                    'Stopped Propagation': null,
                  },
                ],
              })
            })
          },
        })
      })

      it('#consoleProps groups MouseUp', () => {
        byDriver({
          legacy: () => {
            cy.$$('input:first').mouseup(_.stubFalse)

            cy.get('input:first').click().then(function () {
              expect(this.lastLog.invoke('consoleProps').table[1]().data).to.containSubset([
                {
                  'Event Type': 'pointerdown',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'mousedown',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'pointerup',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'mouseup',
                  'Target Element': { id: 'input' },
                  'Prevented Default': true,
                  'Stopped Propagation': true,
                },
                {
                  'Event Type': 'click',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
              ])
            })
          },
          experimental: () => {
            cancelEvent('input:first', 'mouseup')

            cy.get('input:first').click().then(function () {
              expect(this.lastLog.invoke('consoleProps').table[1]().data).to.containSubset([
                {
                  'Event Type': 'pointerdown',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'mousedown',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'pointerup',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'mouseup',
                  'Target Element': { id: 'input' },
                  'Prevented Default': true,
                  'Stopped Propagation': true,
                },
                {
                  'Event Type': 'click',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
              ])
            })
          },
        })
      })

      it('#consoleProps groups Click', () => {
        byDriver({
          legacy: () => {
            cy.$$('input:first').click(_.stubFalse)

            cy.get('input:first').click().then(function () {
              expect(this.lastLog.invoke('consoleProps').table[1]().data).to.containSubset([
                {
                  'Event Type': 'pointerover',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mouseover',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'pointermove',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mousemove',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'pointerdown',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'mousedown',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'pointerup',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'mouseup',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'click',
                  'Target Element': { id: 'input' },
                  'Prevented Default': true,
                  'Stopped Propagation': true,
                },
              ])
            })
          },
          experimental: () => {
            cancelEvent('input:first', 'click')

            cy.get('input:first').click().then(function () {
              expect(this.lastLog.invoke('consoleProps').table[1]().data).to.containSubset([
                {
                  'Event Type': 'pointerover',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mouseover',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'pointermove',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mousemove',
                  'Target Element': {},
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'pointerdown',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'mousedown',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'pointerup',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'mouseup',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                },
                {
                  'Event Type': 'click',
                  'Target Element': { id: 'input' },
                  'Prevented Default': true,
                  'Stopped Propagation': true,
                },
              ])
            })
          },
        })
      })

      it('#consoleProps groups skips mouse move events if no mouse move', () => {
        byDriver({
          legacy: () => {
            const btn = cy.$$('span#not-hidden')

            attachMouseClickListeners({ btn })
            attachMouseHoverListeners({ btn })

            cy.get('span#not-hidden').click().click()

            cy.getAll('btn', 'mousemove mouseover').each(shouldBeCalledOnce)
            cy.getAll('btn', 'pointerdown mousedown pointerup mouseup click').each(shouldBeCalledWithCount(2))
            .then(function () {
              const { logs } = this
              const consolePropsArr = logs.map((x) => x.invoke('consoleProps'))

              const lastClickProps = _.filter(consolePropsArr, { name: 'click' })[1]
              const consoleProps = lastClickProps

              expect(_.map(consoleProps.table, (x) => x())).to.containSubset([
                {
                  'name': 'Mouse Events',
                  'data': [
                    {
                      'Event Type': 'pointerdown',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },
                    {
                      'Event Type': 'mousedown',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },
                    {
                      'Event Type': 'pointerup',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },
                    {
                      'Event Type': 'mouseup',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },
                    {
                      'Event Type': 'click',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },
                  ],
                },
              ])
            })
          },
          experimental: () => {
            attachMouseClickListeners({ btn: 'span#not-hidden' })
            attachMouseHoverListeners({ btn: 'span#not-hidden' })

            cy.get('span#not-hidden').click().click()

            cy.getAll('btn', 'mousemove mouseover').each(shouldBeCalledOnce)
            cy.getAll('btn', 'pointerdown mousedown pointerup mouseup click').each(shouldBeCalledWithCount(2))
            .then(function () {
              const { logs } = this
              const consolePropsArr = logs.map((x) => x.invoke('consoleProps'))

              const lastClickProps = _.filter(consolePropsArr, { name: 'click' })[1]
              const consoleProps = lastClickProps

              expect(_.map(consoleProps.table, (x) => x())).to.containSubset([
                {
                  'name': 'Mouse Events',
                  'data': [
                    {
                      'Event Type': 'pointerdown',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },
                    {
                      'Event Type': 'mousedown',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },
                    {
                      'Event Type': 'pointerup',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },
                    {
                      'Event Type': 'mouseup',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },
                    {
                      'Event Type': 'click',
                      'Target Element': {},
                      'Prevented Default': null,
                      'Stopped Propagation': null,
                      'Active Modifiers': null,
                    },
                  ],
                },
              ])
            })
          },
        })
      })

      it('#consoleProps groups have activated modifiers', () => {
        byDriver({
          legacy: () => {
            cy.$$('input:first').click(_.stubFalse)

            cy.get('input:first').type('{ctrl}{shift}', { release: false }).click().then(function () {
              expect(this.lastLog.invoke('consoleProps').table[1]().data).to.containSubset([
                {
                  'Event Type': 'pointerdown',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': 'ctrl, shift',

                },
                {
                  'Event Type': 'mousedown',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': 'ctrl, shift',

                },
                {
                  'Event Type': 'pointerup',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': 'ctrl, shift',

                },
                {
                  'Event Type': 'mouseup',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': 'ctrl, shift',

                },
                {
                  'Event Type': 'click',
                  'Target Element': { id: 'input' },
                  'Prevented Default': true,
                  'Stopped Propagation': true,
                  'Active Modifiers': 'ctrl, shift',

                },
              ])
            })
          },
          experimental: () => {
            cancelEvent('input:first', 'click')

            cy.get('input:first').type('{ctrl}{shift}', { release: false }).click().then(function () {
              expect(this.lastLog.invoke('consoleProps').table[1]().data).to.containSubset([
                {
                  'Event Type': 'pointerdown',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': 'ctrl, shift',

                },
                {
                  'Event Type': 'mousedown',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': 'ctrl, shift',

                },
                {
                  'Event Type': 'pointerup',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': 'ctrl, shift',

                },
                {
                  'Event Type': 'mouseup',
                  'Target Element': { id: 'input' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': 'ctrl, shift',

                },
                {
                  'Event Type': 'click',
                  'Target Element': { id: 'input' },
                  'Prevented Default': true,
                  'Stopped Propagation': true,
                  'Active Modifiers': 'ctrl, shift',

                },
              ])
            })
          },
        })
      })

      it('#consoleProps when no click due to detached', () => {
        byDriver({
          legacy: () => {
            const $btn = cy.$$('button:first')

            $btn.on('mouseup', function () {
              // synchronously remove this button
              $(this).remove()
            })

            cy.contains('button').click().then(function () {
              expect(this.lastLog.invoke('consoleProps').table[1]().data).to.containSubset([
                {
                  'Event Type': 'pointerover',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mouseover',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'pointermove',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mousemove',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'pointerdown',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mousedown',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'pointerup',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mouseup',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'click',
                  'Target Element': '⚠️ not fired (element was detached)',
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
              ])
            })
          },
          experimental: () => {
            cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
              // synchronously remove this button
              button.addEventListener('mouseup', () => button.remove())
            })

            cy.contains('button').click().then(function () {
              expect(this.lastLog.invoke('consoleProps').table[1]().data).to.containSubset([
                {
                  'Event Type': 'pointerover',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mouseover',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'pointermove',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mousemove',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'pointerdown',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mousedown',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'pointerup',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mouseup',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'click',
                  'Target Element': '⚠️ not fired (element was detached)',
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
              ])
            })
          },
        })
      })

      it('#consoleProps when no click due to move', () => {
        byDriver({
          legacy: () => {
            const $btn = cy.$$('button:first')

            // add on overlay on mousedown
            $btn.on('mousedown', () => {
              cy.$$('div#tabindex').css(overlayStyle)
            })

            cy.contains('button').click().then(function () {
              expect(this.lastLog.invoke('consoleProps').table[1]().data).to.containSubset([
                {
                  'Event Type': 'pointerdown',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mousedown',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'pointerup',
                  'Target Element': { id: 'tabindex' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mouseup',
                  'Target Element': { id: 'tabindex' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'click',
                  'Target Element': { id: 'dom' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
              ])
            })
          },
          experimental: () => {
            // add on overlay on mousedown
            applyOverlayOn('button:first', 'mousedown', 'div#tabindex')

            cy.contains('button').click().then(function () {
              expect(this.lastLog.invoke('consoleProps').table[1]().data).to.containSubset([
                {
                  'Event Type': 'pointerdown',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mousedown',
                  'Target Element': { id: 'button' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'pointerup',
                  'Target Element': { id: 'tabindex' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'mouseup',
                  'Target Element': { id: 'tabindex' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
                {
                  'Event Type': 'click',
                  'Target Element': { id: 'dom' },
                  'Prevented Default': null,
                  'Stopped Propagation': null,
                  'Active Modifiers': null,
                },
              ])
            })
          },
        })
      })

      it('does not fire a click when element has been removed on mouseup', () => {
        byDriver({
          legacy: () => {
            const $btn = cy.$$('button:first')

            $btn.on('mouseup', function () {
              // synchronously remove this button
              $(this).remove()
            })

            $btn.on('click', () => {
              fail('should not have gotten click')
            })

            cy.contains('button').click()
          },
          experimental: () => {
            recordEvents('button:first', 'mouseup', 'mouseup')
            recordEvents('button:first', 'click', 'click')
            cy.get('button:first').evaluate(([button]: HTMLButtonElement[]) => {
              // synchronously remove this button
              button.addEventListener('mouseup', () => button.remove())
            })

            cy.contains('button').click()

            cy.get('@mouseup').should('be.calledOnce')
            cy.get('@click').should('not.be.called')
          },
        })
      })

      it('logs deltaOptions', () => {
        cy
        .get('button:first').click({ force: true, timeout: 1000 })
        .then(function () {
          const { lastLog } = this

          expect(lastLog.get('message')).to.eq('{force: true, timeout: 1000}')

          expect(lastLog.invoke('consoleProps').props.Options).to.deep.eq({ force: true, timeout: 1000 })
        })
      })
    })
  })
})

describe('shadow dom', () => {
  beforeEach(() => {
    cy.visit('/fixtures/shadow-dom.html')
  })

  it('composes click events', (done) => {
    byDriver({
      legacy: () => {
        const el = cy.$$('#shadow-element-3')[0].shadowRoot?.querySelector('p')

        cy.$$('#parent-of-shadow-container-0').on('click', () => {
          done()
        })

        cy
        .get(`.${el?.className}`, { includeShadowDom: true })
        .click()
      },
      experimental: () => {
        recordEvents('#parent-of-shadow-container-0', 'click', 'click')

        cy.get('#shadow-element-3').evaluate(([el]: HTMLElement[]) => el.shadowRoot?.querySelector('p')?.className).then((className) => {
          cy
          .get(`.${className}`, { includeShadowDom: true })
          .click()
        })

        cy.get('@click').should('be.called').then(() => done())
      },
    })
  })

  it('focuses the correct ancestor when it is outside shadow dom', () => {
    cy.get('.inside-focusable', { includeShadowDom: true }).click()
    cy.get('.focusable').should('be.focused')
  })

  // https://github.com/cypress-io/cypress/issues/7679
  it('does not hang when clicking on custom element', () => {
    byDriver({
      legacy: () => {
        // needs some size or it's considered invisible and click will fail its prerequisites
        // so we make it display: block so its getClientRects() contains only a single
        cy.$$('#shadow-element-1').css({ display: 'block' })

        cy.get('#shadow-element-1').click()
      },
      experimental: () => {
        // needs some size or it's considered invisible and click will fail its prerequisites
        // so we make it display: block so its getClientRects() contains only a single
        setStyle('#shadow-element-1', 'display', 'block')

        cy.get('#shadow-element-1').click()
      },
    })
  })

  // https://github.com/cypress-io/cypress/issues/18008
  it('does not fail actionability check when element is covered by its shadow host', () => {
    cy.visit('/fixtures/shadow-dom-button.html')

    cy.get('#element').shadow().find('[data-test-id="my-button"]').click()
  })
})

describe('mouse state', () => {
  describe('mouse/pointer events', () => {
    beforeEach(() => {
      cy.visit('http://localhost:3500/fixtures/dom.html')
    })

    describe('resets mouse state', () => {
      it('set state', () => {
        byDriver({
          legacy: () => {
            cy.get('div.item:first').then(($el) => {
              const mouseenter = cy.stub().as('mouseenter')

              cy.get('body').then(($el) => {
                $el[0].addEventListener('mouseenter', mouseenter)
              }).then(() => {
                const rect = _.pick($el[0].getBoundingClientRect(), 'left', 'top')
                const coords = {
                  x: rect.left,
                  y: rect.top,
                  doc: cy.state('document'),
                }

                cy.devices.mouse.move(coords)
                expect(mouseenter).to.be.calledOnce
                expect(cy.state('mouseCoords')).ok
              })
            })
          },
          experimental: () => {
            // NOTE: this moves the driver's own mouse (cy.devices.mouse) and reads its state from cy.state('mouseCoords');
            // the agent keeps the mouse in the AUT, out of the spec's reach
          },
        })
      })

      it('reset state', () => {
        byDriver({
          legacy: () => {
            const mouseenter = cy.stub().as('mouseenter')

            cy.get('body').then(($el) => {
              $el[0].addEventListener('mouseenter', mouseenter)
            }).then(() => {
              expect(cy.state('mouseCoords')).to.eq(undefined)
              expect(mouseenter).to.not.be.called
            })
          // expect(this.mousemove).to.have.been.called
          },
          experimental: () => {
            // NOTE: this reads the driver's mouse state from cy.state('mouseCoords'); the agent keeps the mouse in the AUT,
            // out of the spec's reach
          },
        })
      })
    })

    describe('mouseout', () => {
      it('can move mouse from a div to another div', () => {
        byDriver({
          legacy: () => {
            const coordsChrome = {
              clientX: 492,
              clientY: 9,
              pageX: 492,
              // pageY is 220.5 in headless Electron
              // since updating to jquery 3.2+....why...
              // pageY: 215,
              screenX: 492,
              screenY: 9,
              x: 492,
              y: 9,
            }

            // div.item spans the viewport, so its center moves with the scrollbar width (0 for overlay scrollbars)
            const firefoxCenterX = cy.state('document').documentElement.clientWidth / 2

            // TODO: add back assertion on Y values
            const coordsFirefox = {
              clientX: firefoxCenterX,
              clientY: 10,
              pageX: firefoxCenterX,
              pageY: 226,
              screenX: firefoxCenterX,
              screenY: 10,
              x: firefoxCenterX,
              y: 10,
            }

            const coordsWebKit = {
              clientX: 500,
              clientY: 10,
              pageX: 500,
              pageY: 226,
              screenX: 500,
              screenY: 10,
              x: 500,
              y: 10,
            }

            let coords

            switch (Cypress.browser.family) {
              case 'firefox':
                coords = coordsFirefox
                break
              case 'webkit':
                coords = coordsWebKit
                break
              default:
                coords = coordsChrome
                break
            }

            const mouseout = cy.stub().callsFake((e) => {
              const exp = {
                altKey: false,
                bubbles: true,
                button: 0,
                buttons: 0,
                cancelable: true,
                composed: true,
                ctrlKey: false,
                currentTarget: cy.$$('div.item')[0],
                defaultPrevented: false,
                detail: 0,
                eventPhase: 2,
                // fromElement: cy.$$('div.item')[0],
                isTrusted: false,
                metaKey: false,
                movementX: 0,
                movementY: 0,
                // offsetX: 484,
                // offsetY: 27,
                relatedTarget: cy.$$('div.item')[1],
                returnValue: true,
                shiftKey: false,
                target: cy.$$('div.item')[0],
                // not in firefox?
                // toElement: cy.$$('div.item')[1],
                type: 'mouseout',
                view: cy.state('window'),
                // which: 0,
              }

              expect(_.pick(e, _.keys(exp))).to.containSubset(exp)
              _.each(coords, (v, key) => expect(e[key], key).closeTo(v, 1))

              e.target.removeEventListener('mouseout', mouseout)
            }).as('mouseout')

            const mouseleave = cy.stub().callsFake((e) => {
              const exp = {
                altKey: false,
                bubbles: false,
                button: 0,
                buttons: 0,
                cancelBubble: false,
                cancelable: false,
                composed: true,
                ctrlKey: false,
                currentTarget: cy.$$('div.item')[0],
                defaultPrevented: false,
                detail: 0,
                eventPhase: 2,
                // fromElement: cy.$$('div.item')[0],
                isTrusted: false,
                metaKey: false,
                movementX: 0,
                movementY: 0,
                // offsetX: 484,
                // offsetY: 27,
                relatedTarget: cy.$$('div.item')[1],
                returnValue: true,
                shiftKey: false,
                target: cy.$$('div.item')[0],
                // not in firefox?
                // toElement: cy.$$('div.item')[1],
                type: 'mouseleave',
                view: cy.state('window'),
                // which: 0,
              }

              expect(_.pick(e, _.keys(exp))).to.containSubset(exp)
              _.each(coords, (v, key) => expect(e[key], key).closeTo(v, 1))

              e.target.removeEventListener('mouseleave', mouseleave)
            }).as('mouseleave')

            const pointerout = cy.stub().callsFake((e) => {
              const exp = {
                altKey: false,
                bubbles: true,
                button: -1,
                buttons: 0,
                cancelBubble: false,
                cancelable: true,
                composed: true,
                ctrlKey: false,
                currentTarget: cy.$$('div.item')[0],
                defaultPrevented: false,
                detail: 0,
                eventPhase: 2,
                // fromElement: cy.$$('div.item')[0],
                isTrusted: false,
                metaKey: false,
                movementX: 0,
                movementY: 0,
                // offsetX: 484,
                // offsetY: 27,
                relatedTarget: cy.$$('div.item')[1],
                returnValue: true,
                shiftKey: false,
                target: cy.$$('div.item')[0],
                // not in firefox?
                // toElement: cy.$$('div.item')[1],
                type: 'pointerout',
                view: cy.state('window'),
                // which: 0,
              }

              expect(_.pick(e, _.keys(exp))).to.containSubset(exp)
              _.each(coords, (v, key) => expect(e[key], key).closeTo(v, 1))

              e.target.removeEventListener('pointerout', pointerout)
            }).as('pointerout')

            const pointerleave = cy.stub().callsFake((e) => {
              const exp = {
                altKey: false,
                bubbles: false,
                button: -1,
                buttons: 0,
                cancelBubble: false,
                cancelable: false,
                composed: true,
                ctrlKey: false,
                currentTarget: cy.$$('div.item')[0],
                defaultPrevented: false,
                detail: 0,
                eventPhase: 2,
                // fromElement: cy.$$('div.item')[0],
                isTrusted: false,
                metaKey: false,
                movementX: 0,
                movementY: 0,
                // offsetX: 484,
                // offsetY: 27,
                relatedTarget: cy.$$('div.item')[1],
                returnValue: true,
                shiftKey: false,
                target: cy.$$('div.item')[0],
                // not in firefox?
                // toElement: cy.$$('div.item')[1],
                type: 'pointerleave',
                view: cy.state('window'),
                // which: 0,
              }

              expect(_.pick(e, _.keys(exp))).to.containSubset(exp)
              _.each(coords, (v, key) => expect(e[key], key).closeTo(v, 1))

              e.target.removeEventListener('pointerleave', pointerleave)
            }).as('pointerleave')

            const mouseover = cy.stub().callsFake((e) => {
              const exp = {
                altKey: false,
                bubbles: true,
                button: 0,
                buttons: 0,
                cancelBubble: false,
                cancelable: true,
                composed: true,
                ctrlKey: false,
                currentTarget: cy.$$('div.item')[1],
                defaultPrevented: false,
                detail: 0,
                eventPhase: 2,
                // fromElement: cy.$$('div.item')[0],
                isTrusted: false,
                metaKey: false,
                movementX: 0,
                movementY: 0,
                // offsetX: 484,
                // offsetY: 27,
                relatedTarget: cy.$$('div.item')[0],
                returnValue: true,
                shiftKey: false,
                target: cy.$$('div.item')[1],
                // not in Firefox
                // toElement: cy.$$('div.item')[1],
                type: 'mouseover',
                view: cy.state('window'),
                // which: 0,
              }

              expect(_.pick(e, _.keys(exp))).to.containSubset(exp)
              _.each(coords, (v, key) => expect(e[key], key).closeTo(v, 1))

              e.target.removeEventListener('mouseover', mouseover)
            }).as('mouseover')

            const mouseenter = cy.stub().callsFake((e) => {
              const exp = {
                altKey: false,
                bubbles: false,
                button: 0,
                buttons: 0,
                cancelBubble: false,
                cancelable: false,
                composed: true,
                ctrlKey: false,
                currentTarget: cy.$$('div.item')[1],
                defaultPrevented: false,
                detail: 0,
                eventPhase: 2,
                // fromElement: cy.$$('div.item')[0],
                isTrusted: false,
                metaKey: false,
                movementX: 0,
                movementY: 0,
                // offsetX: 484,
                // offsetY: 27,
                relatedTarget: cy.$$('div.item')[0],
                returnValue: true,
                shiftKey: false,
                target: cy.$$('div.item')[1],
                // not in Firefox
                // toElement: cy.$$('div.item')[1],
                type: 'mouseenter',
                view: cy.state('window'),
                // which: 0,
              }

              expect(_.pick(e, _.keys(exp))).to.containSubset(exp)
              _.each(coords, (v, key) => expect(e[key], key).closeTo(v, 1))

              e.target.removeEventListener('mouseenter', mouseenter)
            }).as('mouseenter')

            const pointerover = cy.stub().callsFake((e) => {
              const exp = {
                altKey: false,
                bubbles: true,
                button: -1,
                buttons: 0,
                cancelBubble: false,
                cancelable: true,
                composed: true,
                ctrlKey: false,
                currentTarget: cy.$$('div.item')[1],
                defaultPrevented: false,
                detail: 0,
                eventPhase: 2,
                // fromElement: cy.$$('div.item')[0],
                isTrusted: false,
                metaKey: false,
                movementX: 0,
                movementY: 0,
                // offsetX: 484,
                // offsetY: 27,
                relatedTarget: cy.$$('div.item')[0],
                returnValue: true,
                shiftKey: false,
                target: cy.$$('div.item')[1],
                // not in Firefox
                // toElement: cy.$$('div.item')[1],
                type: 'pointerover',
                view: cy.state('window'),
                // which: 0,
              }

              expect(_.pick(e, _.keys(exp))).to.containSubset(exp)
              _.each(coords, (v, key) => expect(e[key], key).closeTo(v, 1))

              e.target.removeEventListener('pointerover', pointerover)
            }).as('pointerover')

            const pointerenter = cy.stub().callsFake((e) => {
              const exp = {
                altKey: false,
                bubbles: false,
                button: -1,
                buttons: 0,
                cancelBubble: false,
                cancelable: false,
                composed: true,
                ctrlKey: false,
                currentTarget: cy.$$('div.item')[1],
                defaultPrevented: false,
                detail: 0,
                eventPhase: 2,
                // fromElement: cy.$$('div.item')[0],
                isTrusted: false,
                metaKey: false,
                movementX: 0,
                movementY: 0,
                // offsetX: 484,
                // offsetY: 27,
                relatedTarget: cy.$$('div.item')[0],
                returnValue: true,
                shiftKey: false,
                target: cy.$$('div.item')[1],
                // not in Firefox
                // toElement: cy.$$('div.item')[1],
                type: 'pointerenter',
                view: cy.state('window'),
                // which: 0,
              }

              expect(_.pick(e, _.keys(exp))).to.containSubset(exp)
              _.each(coords, (v, key) => expect(e[key], key).closeTo(v, 1))

              e.target.removeEventListener('pointerenter', pointerenter)
            }).as('pointerenter')

            cy.get('div.item').eq(0)
            .should(($el) => {
              $el[0].addEventListener('mouseout', mouseout)
              $el[0].addEventListener('mouseleave', mouseleave)
              $el[0].addEventListener('pointerout', pointerout)
              $el[0].addEventListener('pointerleave', pointerleave)
            })
            .click()
            .then(() => {
              expect(cy.state('mouseCoords')).ok
            })

            cy.get('div.item').eq(1).should(($el) => {
              $el[0].addEventListener('mouseover', mouseover)
              $el[0].addEventListener('mouseenter', mouseenter)
              $el[0].addEventListener('pointerover', pointerover)
              $el[0].addEventListener('pointerenter', pointerenter)
            })
            .click()

            Cypress.Promise.delay(5000)
            .then(() => {
              expect(mouseout).to.be.calledOnce
              expect(mouseleave).to.be.calledOnce
              expect(pointerout).to.be.calledOnce
              expect(pointerleave).to.be.calledOnce
              expect(mouseover).to.be.calledOnce
              expect(mouseover).to.be.calledOnce
              expect(mouseenter).to.be.calledOnce
              expect(pointerover).to.be.calledOnce
              expect(pointerenter).to.be.calledOnce
            })
          },
          experimental: () => {
            cy.evaluate(() => document.documentElement.clientWidth / 2).then((centerX) => {
              const coordsChrome = {
                clientX: 492,
                clientY: 9,
                pageX: 492,
                // pageY is 220.5 in headless Electron
                // since updating to jquery 3.2+....why...
                // pageY: 215,
                screenX: 492,
                screenY: 9,
                x: 492,
                y: 9,
              }

              // div.item spans the viewport, so its center moves with the scrollbar width (0 for overlay scrollbars)
              const firefoxCenterX = centerX

              // TODO: add back assertion on Y values
              const coordsFirefox = {
                clientX: firefoxCenterX,
                clientY: 10,
                pageX: firefoxCenterX,
                pageY: 226,
                screenX: firefoxCenterX,
                screenY: 10,
                x: firefoxCenterX,
                y: 10,
              }

              const coordsWebKit = {
                clientX: 500,
                clientY: 10,
                pageX: 500,
                pageY: 226,
                screenX: 500,
                screenY: 10,
                x: 500,
                y: 10,
              }

              let coords

              switch (Cypress.browser.family) {
                case 'firefox':
                  coords = coordsFirefox
                  break
                case 'webkit':
                  coords = coordsWebKit
                  break
                default:
                  coords = coordsChrome
                  break
              }

              const outEvents = ['mouseout', 'mouseleave', 'pointerout', 'pointerleave']
              const overEvents = ['mouseover', 'mouseenter', 'pointerover', 'pointerenter']

              outEvents.concat(overEvents).forEach((type) => defineWindowStub(`__mouseState_${type}`, type))

              // the stubs get the events' primitive fields, and their elements as indexes into div.item
              cy.get('div.item').evaluate({ args: { outEvents, overEvents } }, (items: HTMLElement[], args) => {
                const record = (el: HTMLElement, type: string) => {
                  el.addEventListener(type, (e: any) => {
                    const fields: Record<string, unknown> = {}

                    for (const key in e) {
                      if (e[key] === null || ['string', 'number', 'boolean'].includes(typeof e[key])) {
                        fields[key] = e[key]
                      }
                    }

                    fields.target = items.indexOf(e.target)
                    fields.currentTarget = items.indexOf(e.currentTarget)
                    fields.relatedTarget = items.indexOf(e.relatedTarget)
                    fields.view = e.view === window ? 'window' : null
                    window[`__mouseState_${type}`](fields)
                  }, { once: true })
                }

                args.outEvents.forEach((type) => record(items[0], type))
                args.overEvents.forEach((type) => record(items[1], type))
              })

              cy.get('div.item').eq(0).click()
              cy.get('div.item').eq(1).click()

              outEvents.concat(overEvents).forEach((type) => {
                const isPointer = type.startsWith('pointer')
                const bubbles = !/enter|leave/.test(type)
                const fromFirst = outEvents.includes(type)
                const exp = {
                  altKey: false,
                  bubbles,
                  button: isPointer ? -1 : 0,
                  buttons: 0,
                  cancelBubble: false,
                  cancelable: bubbles,
                  composed: true,
                  ctrlKey: false,
                  currentTarget: fromFirst ? 0 : 1,
                  defaultPrevented: false,
                  detail: 0,
                  eventPhase: 2,
                  isTrusted: false,
                  metaKey: false,
                  movementX: 0,
                  movementY: 0,
                  relatedTarget: fromFirst ? 1 : 0,
                  returnValue: true,
                  shiftKey: false,
                  target: fromFirst ? 0 : 1,
                  type,
                  view: 'window',
                }

                cy.get(`@${type}`).should('be.calledOnce').its('firstCall.args.0').then((e) => {
                  expect(_.pick(e, _.keys(exp))).to.containSubset(exp)
                  _.each(coords, (v, key) => expect(e[key], key).closeTo(v, 1))
                })
              })
            })
          },
        })
      })
    })
  })

  describe('more mouse state', () => {
    beforeEach(() => {
      cy.visit('http://localhost:3500/fixtures/issue-2956.html')
    })

    describe('mouseleave mouseenter animations', () => {
      it('sends mouseenter/mouseleave event', () => {
        cy.get('#outer').click()
        cy.get('#inner').should('be.visible')
        cy.get('body').click()
        cy.get('#inner').should('not.be.visible')
      })

      it('will respect changes to dom in event handlers', () => {
        byDriver({
          legacy: () => {
            const els = {
              sq4: cy.$$('#sq4'),
              outer: cy.$$('#outer'),
              input: cy.$$('input:first'),
            }

            attachListeners(['mouseenter', 'mouseexit'])

            attachMouseClickListeners(els)
            attachMouseHoverListeners(els)

            cy.get('#sq4').click()
            cy.get('#outer').click()

            cy.getAll('sq4', 'mouseover mousedown mouseup click').each(shouldBeCalledWithCount(2))

            cy.getAll('sq4', 'mouseout').each(shouldBeCalledOnce)

            cy.getAll('outer', 'mousedown mouseup click').each(shouldNotBeCalled)

            cy.getAll('outer', 'mouseover mouseout').each(shouldBeCalledOnce)

            cy.get('input:first').click().should('not.have.focus')

            cy.getAll('input', 'mouseover mouseout').each(shouldBeCalledOnce)

            cy.getAll('input', 'mousedown mouseup click').each(shouldNotBeCalled)
          },
          experimental: () => {
            const els = {
              sq4: '#sq4',
              outer: '#outer',
              input: 'input:first',
            }

            attachListeners(['mouseenter', 'mouseexit'])

            attachMouseClickListeners(els)
            attachMouseHoverListeners(els)

            cy.get('#sq4').click()
            cy.get('#outer').click()

            cy.getAll('sq4', 'mouseover mousedown mouseup click').each(shouldBeCalledWithCount(2))

            cy.getAll('sq4', 'mouseout').each(shouldBeCalledOnce)

            cy.getAll('outer', 'mousedown mouseup click').each(shouldNotBeCalled)

            cy.getAll('outer', 'mouseover mouseout').each(shouldBeCalledOnce)

            cy.get('input:first').click().should('not.have.focus')

            cy.getAll('input', 'mouseover mouseout').each(shouldBeCalledOnce)

            cy.getAll('input', 'mousedown mouseup click').each(shouldNotBeCalled)
          },
        })
      })

      it('can click on a recursively moving element', () => {
        byDriver({
          legacy: () => {
            const sq6 = cy.$$('#sq6')

            /*
            * the square moves back-forth on mouseleave/mouseenter
            * so:
            * - move phase, mouseover sent to sq, sq leaves
            * - before mousedown events, move phase, sq returns, mousedown sent to sq
            * - before mouseup events, move phase, mouseover sent to sq, sq leaves, mouseup sent to body
            * - before click events, move events sent, sq returns, click sent to sq
            */
            attachListeners(['mouseover'])({ sq6 })
            attachMouseClickListeners({ sq6 })

            cy.get('#sq6')
            .click()

            cy.getAll('sq6', 'mousedown pointerdown').each(shouldBeCalledOnce)
            cy.getAll('sq6', 'mouseover').each(shouldBeCalledWithCount(2))
            cy.getAll('sq6', 'click').each(shouldNotBeCalled)
          },
          experimental: () => {
            /*
            * the square moves back-forth on mouseleave/mouseenter
            * so:
            * - move phase, mouseover sent to sq, sq leaves
            * - before mousedown events, move phase, sq returns, mousedown sent to sq
            * - before mouseup events, move phase, mouseover sent to sq, sq leaves, mouseup sent to body
            * - before click events, move events sent, sq returns, click sent to sq
            */
            attachListeners(['mouseover'])({ sq6: '#sq6' })
            attachMouseClickListeners({ sq6: '#sq6' })

            cy.get('#sq6')
            .click()

            cy.getAll('sq6', 'mousedown pointerdown').each(shouldBeCalledOnce)
            cy.getAll('sq6', 'mouseover').each(shouldBeCalledWithCount(2))
            cy.getAll('sq6', 'click').each(shouldNotBeCalled)
          },
        })
      })
    })

    it('handles disabled attr', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$(/* html */`<button id='btn'></button>`)
          .css({
            float: 'left',
            display: 'block',
            width: 250,
            height: 30,
          })
          .appendTo(cy.$$('body'))

          attachMouseHoverListeners({ btn })
          attachMouseClickListeners({ btn })

          const onAction = cy.stub().callsFake(() => {
            btn.prop('disabled', true)
          })

          btn.on('pointerover', onAction)

          cy.get('#btn').click()

          cy.getAll('btn', 'pointerover pointerenter').each(shouldBeCalledOnce)

          // On disabled inputs, pointer events are still fired in chrome, not in firefox or webkit
          cy.getAll('btn', 'pointerdown pointerup').each(isFirefox || isWebKit ? shouldNotBeCalled : shouldBeCalledOnce)
          cy.getAll('btn', 'mouseover mouseenter').each(isFirefox || isWebKit || isChromium116OrLater ? shouldBeCalled : shouldNotBeCalled)
          cy.getAll('btn', 'mousedown mouseup click').each(shouldNotBeCalled)
        },
        experimental: () => {
          insertHtml('body', 'beforeend', btnHtml())

          attachMouseHoverListeners({ btn: '#btn' })
          attachMouseClickListeners({ btn: '#btn' })

          onEventDo('#btn', 'pointerover', '#btn', 'disable')

          cy.get('#btn').click()

          cy.getAll('btn', 'pointerover pointerenter').each(shouldBeCalledOnce)

          // On disabled inputs, pointer events are still fired in chrome, not in firefox or webkit
          cy.getAll('btn', 'pointerdown pointerup').each(isFirefox || isWebKit ? shouldNotBeCalled : shouldBeCalledOnce)
          cy.getAll('btn', 'mouseover mouseenter').each(isFirefox || isWebKit || isChromium116OrLater ? shouldBeCalled : shouldNotBeCalled)
          cy.getAll('btn', 'mousedown mouseup click').each(shouldNotBeCalled)
        },
      })
    })

    it('handles disabled attr added on mousedown', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$(/* html */`<button id='btn'></button>`)
          .css({
            float: 'left',
            display: 'block',
            width: 250,
            height: 30,
          })
          .appendTo(cy.$$('body'))

          attachMouseHoverListeners({ btn })
          attachMouseClickListeners({ btn })

          btn.on('mousedown', () => {
            btn.prop('disabled', true)
          })

          cy.get('#btn').click()

          cy.getAll('btn', 'pointerdown mousedown').each(shouldBeCalledOnce)

          // On disabled inputs, pointer events are still fired in chrome, not in firefox or webkit
          cy.getAll('btn', 'pointerup').each(isFirefox || isWebKit ? shouldNotBeCalled : shouldBeCalledOnce)

          cy.getAll('btn', 'mouseup click').each(shouldNotBeCalled)
        },
        experimental: () => {
          insertHtml('body', 'beforeend', btnHtml())

          attachMouseHoverListeners({ btn: '#btn' })
          attachMouseClickListeners({ btn: '#btn' })

          onEventDo('#btn', 'mousedown', '#btn', 'disable')

          cy.get('#btn').click()

          cy.getAll('btn', 'pointerdown mousedown').each(shouldBeCalledOnce)

          // On disabled inputs, pointer events are still fired in chrome, not in firefox or webkit
          cy.getAll('btn', 'pointerup').each(isFirefox || isWebKit ? shouldNotBeCalled : shouldBeCalledOnce)

          cy.getAll('btn', 'mouseup click').each(shouldNotBeCalled)
        },
      })
    })

    it('can click new element after mousemove sequence', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$(/* html */`<button id='btn'></button>`)
          .css({
            float: 'left',
            display: 'block',
            width: 250,
            height: 30,
          })
          .appendTo(cy.$$('body'))

          const cover = cy.$$(/* html */`<div id='cover'></div>`)
          .css('background-color', 'blue')
          .css('position', 'relative')
          .css('height', 50)
          .css('width', 300)
          .appendTo(btn.parent())

          cover.on('mousemove', () => {
            cover.hide()
          })

          attachMouseHoverListeners({ btn, cover })
          attachMouseClickListeners({ btn, cover })

          cy.get('#cover').click()

          cy.getAll('cover', 'pointerdown mousedown pointerup mouseup click').each(shouldNotBeCalled)

          cy.getAll('btn', 'pointerdown mousedown mouseup pointerup click').each(shouldBeCalledOnce)
        },
        experimental: () => {
          insertHtml('body', 'beforeend', btnHtml())
          insertHtml('body', 'beforeend', coverHtml('blue'))

          onEventDo('#cover', 'mousemove', '#cover', 'hide')

          attachMouseHoverListeners({ btn: '#btn', cover: '#cover' })
          attachMouseClickListeners({ btn: '#btn', cover: '#cover' })

          cy.get('#cover').click()

          cy.getAll('cover', 'pointerdown mousedown pointerup mouseup click').each(shouldNotBeCalled)

          cy.getAll('btn', 'pointerdown mousedown mouseup pointerup click').each(shouldBeCalledOnce)
        },
      })
    })

    it('can click new element after mousemove sequence [disabled]', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$(/* html */`<button id='btn'></button>`)
          .css({
            float: 'left',
            display: 'block',
            width: 250,
            height: 30,
          })
          .appendTo(cy.$$('body'))

          const cover = cy.$$(/* html */`<div id='cover'></div>`)
          .css('background-color', 'blue')
          .css('position', 'relative')
          .css('height', 50)
          .css('width', 300)
          .appendTo(btn.parent())

          cover.on('mousemove', () => {
            cover.hide()
          })

          attachMouseHoverListeners({ btn, cover })
          attachMouseClickListeners({ btn, cover })

          btn.prop('disabled', true)

          cover.on('mousemove', () => {
            cover.hide()
          })

          attachMouseHoverListeners({ btn, cover })
          attachMouseClickListeners({ btn, cover })

          cy.get('#cover').click()

          cy.getAll('btn', 'mousedown mouseup click').each(shouldNotBeCalled)

          // On disabled inputs, pointer events are still fired in chrome, not in firefox or webkit
          cy.getAll('btn', 'pointerdown pointerup').each(isFirefox || isWebKit ? shouldNotBeCalled : shouldBeCalled)
        },
        experimental: () => {
          insertHtml('body', 'beforeend', btnHtml())
          insertHtml('body', 'beforeend', coverHtml('blue'))

          onEventDo('#cover', 'mousemove', '#cover', 'hide')

          attachMouseHoverListeners({ btn: '#btn', cover: '#cover' })
          attachMouseClickListeners({ btn: '#btn', cover: '#cover' })

          cy.get('#btn').evaluate(([btn]: HTMLButtonElement[]) => {
            btn.disabled = true
          })

          onEventDo('#cover', 'mousemove', '#cover', 'hide')

          attachMouseHoverListeners({ btn: '#btn', cover: '#cover' })
          attachMouseClickListeners({ btn: '#btn', cover: '#cover' })

          cy.get('#cover').click()

          cy.getAll('btn', 'mousedown mouseup click').each(shouldNotBeCalled)

          // On disabled inputs, pointer events are still fired in chrome, not in firefox or webkit
          cy.getAll('btn', 'pointerdown pointerup').each(isFirefox || isWebKit ? shouldNotBeCalled : shouldBeCalled)
        },
      })
    })

    it('can target new element after mousedown sequence', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$(/* html */`<button id='btn'></button>`)
          .css({
            float: 'left',
            display: 'block',
            width: 250,
            height: 30,
          })
          .appendTo(cy.$$('body'))

          const cover = cy.$$(/* html */`<div id='cover'></div>`)
          .css('background-color', 'blue')
          .css('position', 'relative')
          .css('height', 50)
          .css('width', 300)
          .appendTo(btn.parent())

          cover.on('mousedown', () => {
            cover.hide()
          })

          attachMouseHoverListeners({ btn, cover })
          attachMouseClickListeners({ btn, cover })

          btn.on('mouseup', () => {
            btn.prop('disabled', true)
          })

          cy.get('#cover').click()

          cy.getAll('btn', 'mouseup pointerup').each((stub) => {
            expect(stub).to.be.calledOnce
          })
        },
        experimental: () => {
          insertHtml('body', 'beforeend', btnHtml())
          insertHtml('body', 'beforeend', coverHtml('blue'))

          onEventDo('#cover', 'mousedown', '#cover', 'hide')

          attachMouseHoverListeners({ btn: '#btn', cover: '#cover' })
          attachMouseClickListeners({ btn: '#btn', cover: '#cover' })

          onEventDo('#btn', 'mouseup', '#btn', 'disable')

          cy.get('#cover').click()

          cy.getAll('btn', 'mouseup pointerup').each((stub) => {
            expect(stub).to.be.calledOnce
          })
        },
      })
    })

    it('can target new element after mouseup sequence', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$(/* html */`<button id='btn'>#btn</button>`)
          .css({
            float: 'left',
            display: 'block',
            width: 250,
            height: 30,
          })
          .appendTo(cy.$$('body'))

          const cover = cy.$$(/* html */`<div id='cover'>#cover</div>`)
          .css('background-color', 'salmon')
          .css('position', 'relative')
          .css('height', 50)
          .css('width', 300)
          .appendTo(btn.parent())

          const onEvent = cy.stub().callsFake(() => {
            cover.hide()
          })

          cover.on('mouseup', onEvent)

          attachFocusListeners({ btn, cover })
          attachMouseHoverListeners({ btn, cover })
          attachMouseClickListeners({ btn, cover })

          btn.on('mouseup', () => {
            btn.prop('disabled', true)
          })

          // uncomment to manually test
          // cy.wrap(onEvent).should('be.called')
          cy.get('#cover').click()

          cy.getAll('cover', 'mousedown mouseup click mouseout mouseleave').each(shouldBeCalledOnce)
          cy.getAll('cover', 'focus').each(shouldNotBeCalled)
          cy.getAll('btn', 'mouseover mouseenter').each(shouldBeCalled)
        },
        experimental: () => {
          insertHtml('body', 'beforeend', btnHtml('#btn'))
          insertHtml('body', 'beforeend', coverHtml('salmon', '#cover'))

          onEventDo('#cover', 'mouseup', '#cover', 'hide')

          attachFocusListeners({ btn: '#btn', cover: '#cover' })
          attachMouseHoverListeners({ btn: '#btn', cover: '#cover' })
          attachMouseClickListeners({ btn: '#btn', cover: '#cover' })

          onEventDo('#btn', 'mouseup', '#btn', 'disable')

          cy.get('#cover').click()

          cy.getAll('cover', 'mousedown mouseup click mouseout mouseleave').each(shouldBeCalledOnce)
          cy.getAll('cover', 'focus').each(shouldNotBeCalled)
          cy.getAll('btn', 'mouseover mouseenter').each(shouldBeCalled)
        },
      })
    })

    it('responds to changes in move handlers', () => {
      byDriver({
        legacy: () => {
          const btn = cy.$$(/* html */`<button id='btn'></button>`)
          .css({
            float: 'left',
            display: 'block',
            width: 250,
            height: 30,
          })
          .appendTo(cy.$$('body'))

          const cover = cy.$$(/* html */`<div id='cover'></div>`)
          .css('background-color', 'blue')
          .css('position', 'relative')
          .css('height', 50)
          .css('width', 300)
          .appendTo(btn.parent())

          const onEvent = cy.stub().callsFake(() => {
            cover.hide()
          })

          // uncomment to manually test
          // cy.wrap(onEvent).should('be.called')
          cover.on('mouseover', onEvent)

          attachFocusListeners({ btn, cover })
          attachMouseHoverListeners({ btn, cover })
          attachMouseClickListeners({ btn, cover })

          cy.get('#cover').click()
          // cy.wrap(null).should(() => expect(clicked).ok)

          cy.getAll('cover', 'mousedown mouseup click focus').each(shouldNotBeCalled)
          cy.getAll('btn', 'pointerdown mousedown mouseup pointerup click').each(shouldBeCalledOnce)
        },
        experimental: () => {
          insertHtml('body', 'beforeend', btnHtml())
          insertHtml('body', 'beforeend', coverHtml('blue'))

          onEventDo('#cover', 'mouseover', '#cover', 'hide')

          attachFocusListeners({ btn: '#btn', cover: '#cover' })
          attachMouseHoverListeners({ btn: '#btn', cover: '#cover' })
          attachMouseClickListeners({ btn: '#btn', cover: '#cover' })

          cy.get('#cover').click()

          cy.getAll('cover', 'mousedown mouseup click focus').each(shouldNotBeCalled)
          cy.getAll('btn', 'pointerdown mousedown mouseup pointerup click').each(shouldBeCalledOnce)
        },
      })
    })
  })

  describe('user experience', () => {
    beforeEach(() => {
      cy.visit('/fixtures/dom.html').then(() => {
        if (Cypress.config('hideRunnerUi')) {
          throw new Error('hideRunnerUi is true, but should be false')
        }
      })
    })

    // https://github.com/cypress-io/cypress/issues/4347
    it('can render element highlight inside iframe', () => {
      byDriver({
        legacy: () => {
          cy.get('iframe:first')
          .should(($iframe) => {
            // wait for iframe to load
            expect($iframe.first().contents().find('body').html()).ok
          })
          .then(($iframe) => {
            // cypress does not wrap this as a DOM element (does not wrap in jquery)
            cy.wrap($iframe.first().contents().find('body'))
          })
          .within(() => {
            cy.get('a#hashchange')
            .click()
          })
          .then(($body) => {
            expect($body[0].ownerDocument.defaultView?.location.hash).eq('#hashchange')
          })

          clickCommandLog('click')
          .then(() => {
            cy.get('.__cypress-highlight').then(($target) => {
              const targetRect = $target[0].getBoundingClientRect()
              const iframeRect = cy.$$('iframe')[0].getBoundingClientRect()

              expect(targetRect.top).gt(iframeRect.top)
              expect(targetRect.bottom).lt(iframeRect.bottom)
              expect(targetRect.left).gt(iframeRect.left)
              expect(targetRect.right).lt(iframeRect.right)
            })
          })
        },
        experimental: () => {
          // the locator for the iframe's body finds it again in the AUT, and `.find()` retries until the iframe has loaded
          cy.get('iframe:first').its('contentDocument.body')
          .within(() => {
            cy.get('a#hashchange')
            .click()
          })

          cy.get('iframe:first').its('contentWindow.location.hash').should('eq', '#hashchange')

          clickCommandLog('click')
          .then(() => {
            cy.get('.__cypress-highlight').evaluate(([target]: HTMLElement[]) => {
              return {
                targetRect: target.getBoundingClientRect().toJSON(),
                iframeRect: document.querySelector('iframe')!.getBoundingClientRect().toJSON(),
              }
            }).then(({ targetRect, iframeRect }) => {
              expect(targetRect.top).gt(iframeRect.top)
              expect(targetRect.bottom).lt(iframeRect.bottom)
              expect(targetRect.left).gt(iframeRect.left)
              expect(targetRect.right).lt(iframeRect.right)
            })
          })
        },
      })
    })

    it('can print table of keys on click', () => {
      // @ts-expect-error - TODO: console isn't recognized on top for some reason
      const spyTableName = cy.spy(top.console, 'group')
      // @ts-expect-error - TODO: console isn't recognized on top for some reason
      const spyTableData = cy.spy(top.console, 'table')

      cy.get('input:first').click()

      clickCommandLog('click')
      .then(() => {
        expect(spyTableName).calledWith('Mouse Events')
        expect(spyTableData).calledOnce
      })
    })
  })
})
