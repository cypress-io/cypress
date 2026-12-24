const AGENTS_PAGE = 'http://www.foobar.com:3500/fixtures/experimental-driver-isolation.html'
const STUBS_PAGE = 'http://www.foobar.com:3500/fixtures/experimental-driver-stubs.html'

// The locator's type has no `sendEvent`, so reading it stays a type error; assigning one is forwarded to the AUT.
// Safe because the test only assigns to it.
const withSendEvent = (win: Cypress.WindowLocator) => win as Cypress.WindowLocator & { sendEvent?: unknown }

const expectStubFailure = (done: Mocha.Done, ...messages: string[]) => {
  cy.on('fail', (err) => {
    for (const message of messages) {
      expect(err.message).to.include(message)
    }

    done()
  })
}

describe('experimental driver: dialogs, stubs and spies', () => {
  describe('dialogs', () => {
    beforeEach(() => {
      cy.visit(AGENTS_PAGE)
    })

    it('reports an alert to window:alert and lets the page continue', () => {
      const alerts: string[] = []

      cy.on('window:alert', (text) => {
        alerts.push(text)
      })

      cy.get('#alert').click()
      cy.get('#dialog-result').should('have.text', 'alerted')
      cy.wrap(alerts).should('deep.equal', ['app alert'])
    })

    it('accepts a confirm and reports it to window:confirm', () => {
      const confirms: string[] = []

      cy.on('window:confirm', (text) => {
        confirms.push(text)
      })

      cy.get('#confirm').click()
      cy.get('#dialog-result').should('have.text', 'confirmed:true')
      cy.wrap(confirms).should('deep.equal', ['app confirm'])
    })

    it('answers a confirm with a stub', () => {
      cy.window().then((win) => {
        cy.stub(win, 'confirm').as('confirm').returns(false)
      })

      cy.get('#confirm').click()
      cy.get('#dialog-result').should('have.text', 'confirmed:false')
      cy.get('@confirm').should('have.been.calledOnceWith', 'app confirm')
    })

    it('leaves a prompt unanswered', () => {
      cy.get('#prompt').click()
      cy.get('#dialog-result').should('have.text', 'prompted:null')
    })
  })

  describe('stubs and spies on the AUT window', () => {
    it('stubs a method before the AUT loads', () => {
      cy.window().then((win) => {
        cy.stub(win, 'open').as('open').returns(null)
      })

      cy.visit(AGENTS_PAGE)
      cy.get('#open').click()
      cy.get('#probe-result').should('have.text', 'opened:null')
      cy.get('@open').should('have.been.calledOnceWith', 'http://www.foobar.com:3500/fixtures/experimental-driver-isolation.html?page=popup', '_blank')
    })

    it('spies on a method and still calls it', () => {
      cy.visit(AGENTS_PAGE)
      cy.window().its('console').then((console) => {
        // @ts-expect-error a window locator is a path into the AUT's window, not the value at it
        expect(console.log).to.be.undefined

        cy.spy(console, 'log').as('log')
      })

      cy.get('#log').click()
      cy.get('#probe-result').should('have.text', 'logged')
      cy.get('@log').should('have.been.calledWith', 'app log', { clicks: 0 })
    })

    it('picks a behavior by its arguments and runs a fake in the AUT', () => {
      cy.visit(AGENTS_PAGE)
      cy.window().its('appMath').then((appMath) => {
        const double = cy.stub(appMath, 'double').callsFake((n) => n * 10)

        double.withArgs(2).returns(40)
        cy.wrap(double).as('double')
      })

      cy.get('#compute').click()
      cy.get('#probe-result').should('have.text', 'computed:40,30')
      cy.get('@double').should('have.been.calledTwice').and('have.been.calledWith', 3)
    })

    it('restores the AUT\'s methods for the next test', () => {
      cy.visit(AGENTS_PAGE)
      cy.get('#compute').click()
      cy.get('#probe-result').should('have.text', 'computed:4,6')
    })
  })

  describe('objects the page creates and assigned stubs', () => {
    it('stubs a method on an object the page creates as it loads', () => {
      cy.window().its('analytics').then((analytics) => {
        cy.stub(analytics, 'track').as('track').returns('stubbed')
      })

      cy.visit(STUBS_PAGE)
      cy.get('#track').click()
      cy.get('#result').should('have.text', 'tracked:stubbed')
      cy.get('@track').should('have.been.calledWith', 'page viewed').and('have.been.calledWith', 'signed up')
    })

    it('waits for the next page when the current one lacks the object and the next command visits', () => {
      cy.visit(AGENTS_PAGE)
      cy.window().its('analytics').then((analytics) => {
        cy.stub(analytics, 'track').as('track').returns('stubbed')
      })

      cy.visit(STUBS_PAGE)
      cy.get('#track').click()
      cy.get('#result').should('have.text', 'tracked:stubbed')
      cy.get('@track').should('have.been.calledWith', 'signed up')
    })

    it('fails after a navigation that stays in the same document, which still lacks the object', (done) => {
      expectStubFailure(done, 'Cypress could not apply `analytics.track` in the AUT: `window.analytics` doesn\'t exist in the current page.')

      cy.visit(AGENTS_PAGE)
      cy.window().its('analytics').then((analytics) => {
        cy.stub(analytics, 'track')
      })

      cy.visit(`${AGENTS_PAGE}#later`)
      cy.get('#open')
    })

    it('defines a stub assigned to the window before the visit', () => {
      cy.window().then((win) => {
        withSendEvent(win).sendEvent = cy.stub().as('sendEvent').returns('accepted')
      })

      cy.visit(STUBS_PAGE)
      cy.get('#send-event').click()
      cy.get('#result').should('have.text', 'sent:accepted')
      cy.get('@sendEvent').should('have.been.calledOnceWith', 'click')
    })

    it('defines a stub assigned to the window after the visit, with behaviors set afterwards', () => {
      cy.visit(STUBS_PAGE)
      cy.window().then((win) => {
        const sendEvent = cy.stub().as('sendEvent')

        withSendEvent(win).sendEvent = sendEvent
        sendEvent.withArgs('click').returns('queued')
      })

      cy.get('#send-event').click()
      cy.get('#result').should('have.text', 'sent:queued')
      cy.get('@sendEvent').should('have.been.calledOnceWith', 'click')
    })

    it('fails when a value other than a stub or spy is assigned to the window', (done) => {
      expectStubFailure(done, 'Only a stub or spy from `cy.stub()` or `cy.spy()` can be assigned to a window locator, as in `win.sendEvent = cy.stub()`')

      cy.window().then((win) => {
        withSendEvent(win).sendEvent = () => 'accepted'
      })
    })
  })

  describe('stubs that can\'t be applied', () => {
    beforeEach(() => {
      cy.visit(STUBS_PAGE)
    })

    it('fails when the page has no such object', (done) => {
      expectStubFailure(done, 'Cypress could not apply `segment.track` in the AUT: `window.segment` doesn\'t exist in the current page.', 'create the stub before `cy.visit()`')

      cy.window().its('segment').then((segment) => {
        cy.stub(segment, 'track')
      })

      cy.get('#track').click()
    })

    it('fails when the object has no such method', (done) => {
      expectStubFailure(done, 'Cypress could not apply `analytics.trak` in the AUT: `window.analytics.trak` doesn\'t exist in the current page, so there\'s no method to stub.')

      cy.window().its('analytics').then((analytics) => {
        cy.stub(analytics, 'trak')
      })

      cy.get('#track').click()
    })

    it('fails for an element locator', (done) => {
      expectStubFailure(done, '`cy.stub()` can\'t replace a method on an element locator', 'cy.window().its(\'HTMLElement.prototype\')')

      cy.get('#name').then(($el) => {
        cy.stub($el, 'focus')
      })
    })

    it('fails for an element read from an element locator by index', (done) => {
      expectStubFailure(done, 'cy.window().its(\'HTMLElement.prototype\').then((proto) => cy.stub(proto, \'focus\'))')

      cy.get('#name').then(($el) => {
        cy.stub($el[0], 'focus')
      })
    })

    it('fails for a document locator', (done) => {
      expectStubFailure(done, '`cy.spy()` can\'t replace a method on a document locator', 'cy.window().its(\'document\').then((doc) => cy.spy(doc, \'execCommand\'))')

      cy.document().then((doc) => {
        cy.spy(doc, 'execCommand')
      })
    })

    it('fails for a value read from an element', (done) => {
      expectStubFailure(done, '`cy.stub()` can\'t replace a method on a value read from the AUT, which is a copy of it')

      cy.get('#name').its('dataset').then((dataset) => {
        cy.stub(dataset, 'toString')
      })
    })
  })

  describe('callsFake', () => {
    it('fails naming a test variable the fake reads', (done) => {
      const greeting = 'Good morning'

      expectStubFailure(done, 'The `callsFake` function for `app.greet` runs inside the AUT when the experimental driver is enabled, so it can\'t use `greeting`', 'Return static data with `.returns()`')

      cy.visit(STUBS_PAGE)
      cy.window().its('app').then((app) => {
        cy.stub(app, 'greet').callsFake((name) => `${greeting}, ${name}`)
      })

      cy.get('#greet').click()
    })

    it('leaves an async fake\'s rejection unhandled when the page ignores its promise', (done) => {
      cy.on('uncaught:exception', (err) => {
        expect(err.message).to.include('network down')
        done()

        return false
      })

      cy.visit(STUBS_PAGE)
      cy.window().its('api').then((api) => {
        cy.stub(api, 'save').callsFake(async () => {
          throw new Error('network down')
        })
      })

      cy.get('#save').click()
    })

    it('fails naming a test variable an async fake reads', (done) => {
      const greeting = 'Good morning'

      expectStubFailure(done, 'The `callsFake` function for `app.greet` runs inside the AUT when the experimental driver is enabled, so it can\'t use `greeting`')

      cy.visit(STUBS_PAGE)
      cy.window().its('app').then((app) => {
        cy.stub(app, 'greet').as('greet').callsFake(async (name) => `${greeting}, ${name}`)
      })

      cy.get('#greet').click()
      cy.get('@greet').should('have.been.calledOnceWith', 'Ada')
    })
  })
})
