// The experimental driver against an AUT on baseUrl and on another site; the runner is cross-origin to
// both. Where the experimental driver deviates from the legacy driver, the test asserts the deviation.
type Go = () => void

// a locator's kind, read without asserting on the locator, which the experimental driver refuses
const kindOf = (value: unknown) => Reflect.get(Object(value), '__cypressLocator')

declare global {
  namespace Cypress {
    interface Chainable {
      pressEscape(): Chainable<Document>
      stubOpen(): Chainable<null>
    }
  }
}

// a custom command gets the locator a window or document subject command yields, and uses it through Cypress
Cypress.Commands.add('pressEscape', { prevSubject: 'document' }, (doc) => {
  cy.wrap(doc).trigger('keydown', { eventConstructor: 'KeyboardEvent', key: 'Escape' })
})

Cypress.Commands.add('stubOpen', { prevSubject: 'window' }, (win) => {
  cy.stub(win, 'open').as('open')
})

const goBaseUrl: Go = () => {
  cy.visit('/fixtures/experimental-driver-isolation.html')
}

const goOtherSite: Go = () => {
  cy.visit('/fixtures/experimental-driver.html')
  cy.get('#isolation-link').click()
  cy.get('#page').should('have.text', '1')
}

const probes = (go: Go) => {
  describe('0 sanity', () => {
    it('AUT has no window.Cypress of its own', () => {
      go()
      cy.get('body').should('have.attr', 'data-cypress', 'false')
    })
  })

  describe('1 injection', () => {
    it('window:before:load runs in the AUT before its scripts, on every page it loads', () => {
      cy.onPage('window:before:load', { args: { preset: 'from the hook' } }, (win, { preset }) => {
        Object.assign(win, { presetBeforeLoad: preset })
        win.localStorage.setItem('onboarding-dismissed', 'true')
      })

      go()
      cy.get('#preset').should('have.text', 'from the hook')
      cy.get('#stored').should('have.text', 'true')
      cy.get('#nav').click()
      cy.get('#page').should('have.text', '2')
      cy.get('#preset').should('have.text', 'from the hook')
    })

    it('window:load runs in the AUT with its real window', () => {
      cy.onPage('window:load', (win) => {
        const result = win.document.getElementById('probe-result')

        if (result) {
          result.textContent = `window:load ${win.document.readyState}`
        }
      })

      go()
      cy.get('#probe-result').should('have.text', 'window:load complete')
    })

    it('cy.clock/tick controls app timers', () => {
      go()
      cy.clock()
      cy.get('#delayed').click()
      cy.tick(10000)
      cy.get('#delayed-result').should('have.text', 'done')
    })
  })

  describe('2 listeners', () => {
    it('uncaught app error reaches uncaught:exception', () => {
      const errors: string[] = []

      cy.on('uncaught:exception', (err) => {
        errors.push(err.message)

        return false
      })

      go()
      cy.get('#throw').click()
      cy.wrap(errors).should((e) => expect(e.join()).to.include('app boom'))
    })

    it('unhandled rejection reaches uncaught:exception', () => {
      const errors: string[] = []

      cy.on('uncaught:exception', (err) => {
        errors.push(err.message)

        return false
      })

      go()
      cy.get('#reject').click()
      cy.wrap(errors).should((e) => expect(e.join()).to.include('app rejection'))
    })

    it('waits for a page load triggered by a click', () => {
      go()
      cy.get('#nav').click()
      cy.get('#page').should('have.text', '2')
    })

    it('cy.reload', () => {
      go()
      cy.reload()
      cy.get('#page').should('have.text', '1')
    })

    it('cy.go back', () => {
      go()
      cy.get('#nav').click()
      cy.get('#page').should('have.text', '2')
      cy.go('back')
      cy.get('#page').should('have.text', '1')
    })
  })

  describe('3 driver reads of the AUT', () => {
    it('cy.title / url / location / hash', () => {
      go()
      cy.title().should('eq', 'Isolation spike')
      cy.url().should('include', 'experimental-driver-isolation.html')
      cy.location('pathname').should('eq', '/fixtures/experimental-driver-isolation.html')
      cy.hash().should('eq', '')
    })

    it('cy.window().its() yields a window locator; cy.document().its() reads the document', () => {
      go()
      cy.window().its('appState').then((appState) => {
        expect(kindOf(appState)).to.eq('window')
        expect(Reflect.get(appState, 'path')).to.deep.eq(['appState'])
      })

      cy.document().its('title').should('eq', 'Isolation spike')
    })

    describe('reading cookie from the document', () => {
      const failsWithCookieError = (cmd: string, done: Mocha.Done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include(`\`cy.${cmd}()\` can't read \`cookie\` from a document locator`)
          expect(err.message).to.include('`cy.getCookie()`')
          expect(err.message).to.include('`cy.getCookies()`')
          expect(err.message).to.include('`cy.setCookie()`')
          expect(err.message).to.include('`cy.clearCookie()`')

          done()
        })
      }

      it('.its(\'cookie\') fails with an error that names the cookie commands', (done) => {
        failsWithCookieError('its', done)
        go()
        cy.document().its('cookie')
      })

      it('.its() of a path through cookie fails the same way', (done) => {
        failsWithCookieError('its', done)
        go()
        cy.document().its('cookie.length')
      })

      it('.its() of a bracketed path through cookie fails the same way', (done) => {
        failsWithCookieError('its', done)
        go()
        cy.document().its('cookie[0]')
      })

      it('.its() of a bracketed cookie property fails the same way', (done) => {
        failsWithCookieError('its', done)
        go()
        cy.document().its('[\'cookie\']')
      })

      it('.invoke(\'cookie\') fails the same way', (done) => {
        failsWithCookieError('invoke', done)
        go()
        cy.document().invoke('cookie')
      })

      it('.invoke() of a method on cookie fails the same way', (done) => {
        failsWithCookieError('invoke', done)
        go()
        cy.document().invoke('cookie.split', ';')
      })

      it('other reads of the document and the cookie commands still work', () => {
        go()
        cy.setCookie('session', 'b3f1c9a2e7d4')
        cy.getCookie('session').its('value').should('eq', 'b3f1c9a2e7d4')
        cy.document().its('title').should('eq', 'Isolation spike')
        cy.document().invoke('hasFocus').should('be.a', 'boolean')
      })
    })

    it('cy.focused after click', () => {
      go()
      cy.get('#focus-me').click()
      cy.focused().should('have.id', 'focus-me')
    })

    it('.focus / .blur', () => {
      go()
      // eslint-disable-next-line cypress/unsafe-to-chain-command -- checks that blur accepts the remote subject focus yields
      cy.get('#focus-me').focus().should('be.focused').blur().should('not.be.focused')
    })

    it('.check / .uncheck', () => {
      go()
      // eslint-disable-next-line cypress/unsafe-to-chain-command -- checks that uncheck accepts the remote subject check yields
      cy.get('#agree').check().should('be.checked').uncheck().should('not.be.checked')
    })

    it('.select', () => {
      go()
      cy.get('#fruit').select('banana')
      cy.get('#fruit').should('have.value', 'banana')
    })

    it('.clear', () => {
      go()
      cy.get('#focus-me').clear()
      cy.get('#focus-me').should('have.value', '')
    })

    it('.dblclick / .rightclick / .trigger', () => {
      go()
      cy.get('#dbl').dblclick()
      cy.get('#event-result').should('have.text', 'dblclick')
      cy.get('#right').rightclick()
      cy.get('#event-result').should('have.text', 'contextmenu')
      cy.get('#hover').trigger('mouseover')
      cy.get('#event-result').should('have.text', 'mouseover')
    })

    it('.scrollIntoView / cy.scrollTo', () => {
      go()
      cy.get('#far').scrollIntoView()
      cy.get('#far').should('be.visible')
      cy.scrollTo('bottom')
      cy.get('#bottom').should('be.visible')
    })

    it('cy.window().scrollTo / .focus / .blur / .trigger and cy.document().trigger', () => {
      go()
      cy.window().scrollTo(0, 500)
      cy.document().its('documentElement.scrollTop').should('eq', 500)
      // eslint-disable-next-line cypress/unsafe-to-chain-command -- checks that blur accepts the window subject focus yields
      cy.window().focus().blur()
      cy.window().trigger('resize')
      cy.get('#page-event-result').should('have.text', 'window:resize')
      cy.document().trigger('keydown', { eventConstructor: 'KeyboardEvent', key: 'Enter' })
      cy.get('#page-event-result').should('have.text', 'document:keydown:Enter')
    })

    it('.within / .parent / .filter', () => {
      go()
      cy.get('#scroller').within(() => {
        cy.get('#far').should('have.text', 'Far away')
      })

      cy.get('#far').parent().should('have.id', 'scroller')
      cy.get('button').filter('#dbl').should('have.text', 'Double')
    })

    it('.its / .invoke', () => {
      go()
      cy.get('button').its('length').should('be.greaterThan', 3)
      cy.get('#dbl').invoke('getAttribute', 'id').should('eq', 'dbl')
    })

    it('should have.css', () => {
      go()
      cy.get('#scroller').should('have.css', 'overflow', 'auto')
      cy.get('#scroller').its('style.overflow').should('eq', 'auto')
    })

    it('cy.viewport', () => {
      go()
      cy.viewport(500, 400)
      cy.get('#dbl').should('be.visible')
    })

    it('cy.screenshot / element screenshot', () => {
      go()
      cy.screenshot('isolation-page', { capture: 'viewport' })
      cy.get('#dbl').screenshot('isolation-element')
      cy.window().screenshot('isolation-window', { capture: 'viewport' })
      cy.document().screenshot('isolation-document', { capture: 'viewport' })
    })

    it('cy.intercept + cy.wait', () => {
      go()
      cy.intercept('/fixtures/experimental-driver-isolation.html?fetched=1').as('fetched')
      cy.get('#fetch').click()
      cy.wait('@fetched')
      cy.get('#fetch-result').should('have.text', 'status:200')
    })
  })

  describe('4 runner UI', () => {
    it('query logs carry an element count and visibility', () => {
      const logs: any[] = []

      cy.on('log:added', (attrs, log) => {
        logs.push(log)
      })

      const getLog = (selector: string) => logs.filter((log) => log.get('name') === 'get' && log.get('message') === selector).pop()

      go()
      cy.get('#dbl').should('exist')
      cy.get('button').should('have.length.greaterThan', 3)
      cy.get('#hidden').should('exist').then(() => {
        expect(getLog('#dbl').get('numElements'), '#dbl numElements').to.eq(1)
        expect(getLog('#dbl').get('visible'), '#dbl visible').to.be.true
        expect(getLog('button').get('numElements'), 'button numElements').to.be.greaterThan(3)
        expect(getLog('#hidden').get('visible'), '#hidden visible').to.be.false
      })
    })
  })

  describe('5 live objects in spec code', () => {
    it('cy.window().then yields a window locator that holds no app state', () => {
      go()
      cy.get('#dbl').click()
      cy.window().then((win) => {
        expect(kindOf(win)).to.eq('window')
        expect(Reflect.get(win, 'appState')).to.be.undefined
      })
    })

    it('cy.stub on an app object', () => {
      go()
      cy.window().its('console').then((console) => {
        cy.stub(console, 'log').as('log')
      })
    })

    it('.then($el) yields an element locator, not a DOM element', () => {
      go()
      cy.get('#dbl').then(($el) => {
        expect(Cypress.dom.isElement($el)).to.be.false
        expect(kindOf($el)).to.eq('element')
        expect(() => $el.text()).to.throw('`.text()` can\'t be used on an element locator')
      })
    })

    it('reading or calling something on a locator fails with an error that names the alternative', () => {
      go()
      cy.get('button').then(($buttons) => {
        const fails = (use: () => unknown, alternative: string) => {
          expect(use).to.throw('With the experimental driver enabled').and.to.have.property('message').that.includes(alternative)
        }

        fails(() => $buttons.find('span').length, 'Chain the query off the command instead')
        fails(() => $buttons.offset()?.top, 'cy.wrap($el).invoke(\'getBoundingClientRect\')')
        fails(() => $buttons.css('background-color'), 'cy.wrap($el).should(\'have.css\'')
        fails(() => $buttons.click(), 'Act on it with Cypress commands instead')
        fails(() => $buttons[0], 'cy.wrap($el).eq(0).its(\'scrollWidth\')')
        fails(() => $buttons.get(0), 'cy.wrap($el).eq(0).click()')
      })

      cy.document().then((doc) => {
        expect(() => doc.title).to.throw('`.title` can\'t be used on a document locator').and.to.have.property('message').that.includes('cy.document().its(\'title\')')
        expect(() => doc.querySelector('button')).to.throw('cy.document().find(\'form\')')
      })

      cy.window().then((win) => {
        expect(() => Reflect.get(win, 'location')).to.throw('`.location` can\'t be used on a window locator')
        expect(() => Reflect.get(win, 'scrollTo')).to.throw('cy.window().scrollTo(0, 500)')
      })
    })

    it('an error thrown by a locator in a callback fails the test with that error', (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('`.title` can\'t be used on a document locator')
        expect(err.message).to.include('cy.document().its(\'title\')')

        done()
      })

      go()
      cy.document().then((doc) => doc.title)
    })

    it('an element\'s measurements and native methods can be reached through the commands its errors suggest', () => {
      go()
      cy.get('#scroller').its('scrollHeight').should('be.greaterThan', 500)
      cy.get('#scroller').its('offsetHeight').should('eq', 50)
      cy.get('#scroller').invoke('getBoundingClientRect').its('top').should('be.a', 'number')
      cy.get('#canvas').invoke('toDataURL').should('match', /^data:image\/png;base64,/)
      cy.get('button').its('0.textContent').should('eq', 'Start timer')
      cy.get('button').eq(0).its('textContent').should('eq', 'Start timer')
      cy.get('button').eq(0).its('scrollWidth').should('be.greaterThan', 0)
      cy.get('button').eq(0).invoke('getAttribute', 'id').should('eq', 'start-timer')
    })

    it('a prevSubject: document command gets the document locator', () => {
      go()
      cy.document().pressEscape()
      cy.get('#page-event-result').should('have.text', 'document:keydown:Escape')
    })

    it('a prevSubject: window command gets the window locator', () => {
      go()
      cy.window().stubOpen()
      cy.get('#open').click()
      cy.get('@open').should('have.been.calledOnce')
    })

    it('.should(callback) fails on a locator', (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('can\'t take a callback when the subject is an element locator')

        done()
      })

      go()
      cy.get('#dbl').should(($el) => {
        expect($el).to.exist
      })
    })

    it('element alias reuse', () => {
      go()
      cy.get('#dbl').as('dbl')
      cy.get('@dbl').should('have.text', 'Double')
    })

    it('cy.wrap of a yielded element', () => {
      go()
      cy.get('#dbl').then(($el) => {
        cy.wrap($el).should('have.text', 'Double')
      })
    })
  })
}

describe('experimental driver isolation', () => {
  describe('AUT on baseUrl', () => probes(goBaseUrl))

  describe('AUT on another site', () => probes(goOtherSite))
})

describe('experimental driver page hooks', () => {
  // WebKit words it `Can't find variable: token`
  const TOKEN_NOT_DEFINED = /token is not defined|Can't find variable: token/

  const failsWith = (done: Mocha.Done, assert: (err: Error) => void) => {
    cy.on('fail', (err) => {
      assert(err)
      done()
    })
  }

  it('Cypress.onPage handlers run until removed', () => {
    const remove = Cypress.onPage('window:before:load', (win) => {
      Object.assign(win, { presetBeforeLoad: 'from Cypress.onPage' })
    })

    cy.visit('/fixtures/experimental-driver-isolation.html')
    cy.get('#preset').should('have.text', 'from Cypress.onPage')
    cy.then(remove)
    cy.reload()
    cy.get('#preset').should('have.text', 'none')
  })

  it('cy.onPage handlers last the test (1 of 2: adds one)', () => {
    cy.onPage('window:before:load', (win) => {
      Object.assign(win, { presetBeforeLoad: 'from the earlier test' })
    })

    cy.visit('/fixtures/experimental-driver-isolation.html')
    cy.get('#preset').should('have.text', 'from the earlier test')
  })

  it('cy.onPage handlers last the test (2 of 2: it no longer runs)', () => {
    cy.visit('/fixtures/experimental-driver-isolation.html')
    cy.get('#preset').should('have.text', 'none')
  })

  describe('Cypress.onPage handlers last the spec', () => {
    let remove: () => void

    it('1 of 2: adds one', () => {
      remove = Cypress.onPage('window:before:load', (win) => {
        Object.assign(win, { presetBeforeLoad: 'from the spec' })
      })

      cy.visit('/fixtures/experimental-driver-isolation.html')
      cy.get('#preset').should('have.text', 'from the spec')
    })

    it('2 of 2: it still runs', () => {
      cy.visit('/fixtures/experimental-driver-isolation.html')
      cy.get('#preset').should('have.text', 'from the spec')
      cy.then(() => remove())
    })
  })

  it('a handler added in .then() reaches the AUT before the next command', () => {
    cy.visit('/fixtures/experimental-driver-isolation.html')
    cy.then(() => {
      cy.onPage('window:before:load', (win) => {
        Object.assign(win, { presetBeforeLoad: 'added in .then()' })
      })
    })

    cy.reload()
    cy.get('#preset').should('have.text', 'added in .then()')
  })

  it('a page that navigates away while a window:load handler awaits resolves the visit on the page it went to', () => {
    cy.onPage('window:load', async (win) => {
      const result = win.document.getElementById('probe-result')

      if (win.location.search !== '?page=redirected') {
        win.location.href = '?page=redirected'
        await new Promise((resolve) => win.setTimeout(resolve, 2000))
      }

      if (result) {
        result.textContent = 'handled the page it went to'
      }
    })

    cy.visit('/fixtures/experimental-driver-isolation.html')
    cy.get('#page', { timeout: 0 }).should('have.text', 'redirected')
    cy.get('#probe-result', { timeout: 0 }).should('have.text', 'handled the page it went to')
  })

  it('a window:load handler that starts a slow navigation resolves the visit on the page it went to', () => {
    cy.onPage('window:load', async (win) => {
      if (win.location.pathname.endsWith('experimental-driver-isolation.html')) {
        win.location.href = '/timeout?ms=2500'
        await new Promise((resolve) => win.setTimeout(resolve, 5000))
      }
    })

    cy.visit('/fixtures/experimental-driver-isolation.html')
    cy.get('body', { timeout: 0 }).should('have.text', 'timeout')
  })

  it('a window:load handler that requests a 204 response still finishes the visit', () => {
    cy.onPage('window:load', async (win) => {
      win.location.href = '/status-code?code=204'
      await new Promise((resolve) => win.setTimeout(resolve, 500))
      win.document.title = 'stayed'
    })

    cy.visit('/fixtures/experimental-driver-isolation.html')
    cy.title().should('eq', 'stayed')
  })

  it('on refuses page events, pointing to onPage', () => {
    expect(() => cy.on('window:load', () => {}), 'cy.on').to.throw('Use `cy.onPage(')
    expect(() => Cypress.once('window:before:load', () => {}), 'Cypress.once').to.throw('Use `cy.onPage(')

    expect(cy.listeners('window:load')).to.have.length(0)
    expect(Cypress.listeners('window:before:load')).to.have.length(0)
  })

  it('onPage refuses other events', () => {
    // @ts-expect-error onPage only takes window:before:load and window:load
    expect(() => cy.onPage('url:changed', () => {})).to.throw('It was called with the event `url:changed`')
  })

  it('a handler does not run in iframes inside the AUT', () => {
    cy.onPage('window:before:load', (win) => {
      win.addEventListener('DOMContentLoaded', () => {
        const marker = win.document.createElement('p')

        marker.id = 'hook-ran'
        win.document.body.appendChild(marker)
      })
    })

    cy.visit('/fixtures/experimental-driver-frames.html')
    cy.get('#hook-ran').should('exist')
    cy.get('#same').frame().find('#label').should('have.text', 'same-origin')
    cy.get('#same').frame().find('#hook-ran').should('not.exist')
    cy.get('#cross').frame().find('#hook-ran').should('not.exist')
  })

  it('a window:before:load handler that closes over a test variable fails, naming args', (done) => {
    const token = 'tok_8f2c1a9e'

    failsWith(done, (err) => {
      expect(err.name).to.eq('ReferenceError')
      expect(err.message).to.match(TOKEN_NOT_DEFINED)
      expect(err.message).to.include('A `window:before:load` handler ran inside the AUT')
      expect(err.message).to.include('`args`')
    })

    cy.onPage('window:before:load', (win) => {
      win.localStorage.setItem('auth', token)
    })

    cy.visit('/fixtures/experimental-driver-isolation.html')
  })

  it('cy.visit waits for an async window:load handler', () => {
    cy.onPage('window:load', async (win) => {
      await new Promise((resolve) => win.setTimeout(resolve, 500))
      const result = win.document.getElementById('probe-result')

      if (result) {
        result.textContent = 'async window:load done'
      }
    })

    cy.visit('/fixtures/experimental-driver-isolation.html')
    cy.get('#probe-result', { timeout: 0 }).should('have.text', 'async window:load done')
  })

  it('an async window:load handler that rejects fails the test', (done) => {
    failsWith(done, (err) => {
      expect(err.message).to.include('load hook rejected')
    })

    cy.onPage('window:load', async () => {
      await null
      throw new Error('load hook rejected')
    })

    cy.visit('/fixtures/experimental-driver-isolation.html')
  })

  it('a window:load handler that throws fails the test', (done) => {
    failsWith(done, (err) => {
      expect(err.message).to.include('load hook boom')
    })

    cy.onPage('window:load', () => {
      throw new Error('load hook boom')
    })

    cy.visit('/fixtures/experimental-driver-isolation.html')
  })

  it('an onBeforeLoad that closes over a test variable fails, naming args', (done) => {
    const token = 'tok_8f2c1a9e'

    failsWith(done, (err) => {
      expect(err.name).to.eq('ReferenceError')
      expect(err.message).to.match(TOKEN_NOT_DEFINED)
      expect(err.message).to.include('The `onBeforeLoad` callback ran inside the AUT')
      expect(err.message).to.include('`args`')
    })

    cy.visit('/fixtures/experimental-driver-isolation.html', {
      onBeforeLoad (win) {
        win.localStorage.setItem('auth', token)
      },
    })
  })

  it('cy.stub inside onBeforeLoad fails, pointing to stubbing before cy.visit', (done) => {
    failsWith(done, (err) => {
      expect(err.message).to.include('The `onBeforeLoad` callback ran inside the AUT when the experimental driver is enabled, so it can\'t use `cy`')
      expect(err.message).to.include('cy.window().then((win) => cy.stub(win, \'fetch\'))')
    })

    cy.visit('/fixtures/experimental-driver-isolation.html', {
      onBeforeLoad (win) {
        cy.stub(win, 'fetch')
      },
    })
  })

  it('waits for an async onLoad', () => {
    cy.visit('/fixtures/experimental-driver-isolation.html', {
      async onLoad (win) {
        await new Promise((resolve) => win.setTimeout(resolve, 500))
        win.document.getElementById('page')!.textContent = 'async onLoad finished'
      },
    })

    // no retries, so this only passes if the visit waited for onLoad
    cy.get('#page', { timeout: 0 }).should('have.text', 'async onLoad finished')
  })

  it('fails the visit when an async onLoad rejects', (done) => {
    failsWith(done, (err) => {
      expect(err.message).to.include('async onLoad boom')
    })

    cy.visit('/fixtures/experimental-driver-isolation.html', {
      async onLoad () {
        await Promise.resolve()
        throw new Error('async onLoad boom')
      },
    })
  })
})

// eslint-disable-next-line mocha/no-exports -- exports nothing: it makes TypeScript and webpack treat this spec as a module
export {}
