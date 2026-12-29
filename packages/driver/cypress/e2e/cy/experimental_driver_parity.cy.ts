// Commands that behave as the legacy driver's do against a cross-origin AUT, run with the experimental driver
const AUDIT_PAGE = 'http://www.foobar.com:3500/fixtures/experimental-driver-audit.html'
const ROLES_PAGE = 'http://www.foobar.com:3500/fixtures/a11y/roles.html'
const SHADOW_DOM_PAGE = 'http://www.foobar.com:3500/fixtures/shadow-dom.html'

const expectStatus = (text: string) => cy.get('#status').should('have.text', text)

const expectFailure = (run: () => void, check: (message: string) => void) => {
  cy.on('fail', (err) => {
    check(err.message)
  })

  run()

  cy.then(() => {
    throw new Error('expected the command to fail')
  })
}

describe('experimental driver: parity with the legacy driver', { retries: 0, defaultCommandTimeout: 3000 }, () => {
  describe('cy.contains() with includeShadowDom', () => {
    beforeEach(() => {
      cy.visit(SHADOW_DOM_PAGE)
    })

    it('finds element within shadow dom based on text content', () => {
      cy
      .contains('Shadow Content 1', { includeShadowDom: true })
      .should('have.class', 'shadow-1')
    })

    it('finds element within shadow dom based on text content, scoped to selector', () => {
      cy
      .contains('.shadow-11-scope', 'Find Me With cy.contains', { includeShadowDom: true })
      .should('have.length', 1)
    })

    it('finds element within shadow dom based when already past shadow root', () => {
      cy
      .get('#shadow-element-1')
      .shadow()
      .contains('Shadow Content 1')
      .should('have.class', 'shadow-1')
    })

    it('finds element within shadow dom when includeShadowDom is set in config', { includeShadowDom: true }, () => {
      cy.contains('Shadow Content 1').should('have.class', 'shadow-1')
    })

    it('doesn\'t search shadow roots when includeShadowDom is off', () => {
      cy.contains('Shadow Content 1').should('not.exist')
    })
  })

  describe('cy.getByRole() failure', () => {
    beforeEach(() => {
      cy.visit(AUDIT_PAGE)
    })

    it('lists the roles on the page', () => {
      expectFailure(() => cy.getByRole('slider', { timeout: 100 }), (message) => {
        expect(message).to.include('Expected to find an accessible native element with the role "slider"')
        expect(message).to.include('Here are the accessible roles that were found')
        expect(message).to.match(/- button: .*"Role button"/)
      })
    })

    it('lists only the roles within its scope', () => {
      expectFailure(() => cy.get('#form').getByRole('slider', { timeout: 100 }), (message) => {
        expect(message).to.include('within the element: <form#form>')
        expect(message).to.include('- checkbox:')
        expect(message).not.to.include('"Role button"')
      })
    })

    it('names its scope when it should not exist', () => {
      expectFailure(() => cy.get('#form').getByRole('checkbox', { timeout: 100 }).should('not.exist'), (message) => {
        expect(message).to.include('Expected not to find an accessible native element with the role "checkbox" within the element: <form#form>, but continuously found it.')
      })
    })
  })

  describe('cy.getByRole() with an svg', () => {
    beforeEach(() => {
      cy.visit(ROLES_PAGE)
    })

    it('counts an svg with role="img" as native', () => {
      cy.getByRole('img', { name: 'Search' }).should('have.id', 'svg-title')
    })

    it('suggests role="img" when an svg without a role has the name', () => {
      expectFailure(() => cy.getByRole('img', { name: 'Settings', timeout: 100 }), (message) => {
        expect(message).to.include('An `<svg>` is named "Settings"')
      })
    })
  })

  describe('cy.getByText() failure', () => {
    beforeEach(() => {
      cy.visit(AUDIT_PAGE)
    })

    it('says what text it looked for', () => {
      expectFailure(() => cy.getByText('Order summary', { timeout: 100 }), (message) => {
        expect(message).to.include('Expected to find an element with the text "Order summary", but never did.')
      })
    })

    it('says what text it looked for with exact: false', () => {
      expectFailure(() => cy.getByText('Order summary', { exact: false, timeout: 100 }), (message) => {
        expect(message).to.include('Expected to find an element whose text contains "Order summary", but never did.')
      })
    })

    it('says what RegExp it looked for', () => {
      expectFailure(() => cy.getByText(/^order summary$/i, { timeout: 100 }), (message) => {
        expect(message).to.include('Expected to find an element with text matching /^order summary$/i, but never did.')
      })
    })

    it('names its scope', () => {
      expectFailure(() => cy.get('#form').getByText('Order summary', { timeout: 100 }), (message) => {
        expect(message).to.include('Expected to find an element with the text "Order summary" within the element: <form#form>, but never did.')
      })
    })

    it('points to cy.contains() when the text is split across elements', () => {
      expectFailure(() => cy.getByText('One Two Three', { timeout: 100 }), (message) => {
        expect(message).to.include('The text is on the page, but split across more than one element')
      })
    })

    it('points to cy.contains() when the text is split across elements in a shadow root', () => {
      expectFailure(() => cy.getByText('Shadow note', { includeShadowDom: true, timeout: 100 }), (message) => {
        expect(message).to.include('The text is on the page, but split across more than one element')
      })
    })

    it('says what text it found when it should not exist', () => {
      expectFailure(() => cy.getByText('Role button', { timeout: 100 }).should('not.exist'), (message) => {
        expect(message).to.include('Expected not to find an element with the text "Role button", but continuously found it.')
      })
    })

    it('names its scope when it should not exist', () => {
      expectFailure(() => cy.get('#form').getByText('Submit', { timeout: 100 }).should('not.exist'), (message) => {
        expect(message).to.include('Expected not to find an element with the text "Submit" within the element: <form#form>, but continuously found it.')
      })
    })
  })

  describe('cy.getByLabelText() failure', () => {
    beforeEach(() => {
      cy.visit(AUDIT_PAGE)
    })

    it('says what label it looked for', () => {
      expectFailure(() => cy.getByLabelText('Email', { timeout: 100 }), (message) => {
        expect(message).to.include('Expected to find an element with the label "Email", but never did.')
      })
    })

    it('names its scope', () => {
      expectFailure(() => cy.get('#list').getByLabelText('Full name', { timeout: 100 }), (message) => {
        expect(message).to.include('Expected to find an element with the label "Full name" within the element: <ul#list>, but never did.')
      })
    })

    it('says when the label points at an element that can\'t be labelled', () => {
      expectFailure(() => cy.getByLabelText('Fruit list', { timeout: 100 }), (message) => {
        expect(message).to.include('A label with this text was found, but its `for` attribute points at a `<ul>`')
      })
    })

    it('says what label it found when it should not exist', () => {
      expectFailure(() => cy.getByLabelText('Full name', { timeout: 100 }).should('not.exist'), (message) => {
        expect(message).to.include('Expected not to find an element with the label "Full name", but continuously found it.')
      })
    })
  })

  // the audit page's <title> is "Audit Page", text that appears nowhere in its body
  describe('cy.document().getByText()', () => {
    beforeEach(() => {
      cy.visit(AUDIT_PAGE)
    })

    it('searches the body', () => {
      cy.document().getByText('Role button').should('have.id', 'role-button')
    })

    it('does not match the <title>', () => {
      cy.document().getByText('Audit Page').should('not.exist')
    })

    it('fails without naming a scope, as an unscoped search does', () => {
      expectFailure(() => cy.document().getByText('Audit Page', { timeout: 100 }), (message) => {
        expect(message).to.include('Expected to find an element with the text "Audit Page", but never did.')
      })
    })
  })

  describe('.select()', () => {
    it('waits for a matching option to appear', () => {
      cy.visit(AUDIT_PAGE, {
        onLoad (win) {
          win.setTimeout(() => {
            const option = win.document.createElement('option')

            option.value = 'cherry'
            option.text = 'Cherry'
            win.document.getElementById('fruit')?.appendChild(option)
          }, 1000)
        },
      })

      cy.get('#fruit').select('Cherry')
      expectStatus('selected:cherry')
    })

    it('fails when no option matches before the timeout', () => {
      cy.visit(AUDIT_PAGE)

      expectFailure(() => cy.get('#fruit').select('Durian', { timeout: 200 }), (message) => {
        expect(message).to.include('Timed out retrying after 200ms')
        expect(message).to.include('could not find a single `<option>` with value, index, or text matching: `Durian`')
      })
    })
  })

  describe('cy.clearLocalStorage()', () => {
    it('yields the AUT\'s localStorage', () => {
      cy.visit(AUDIT_PAGE)

      // a window locator can't be asserted on, so its fields are compared instead
      cy.clearLocalStorage().then((storage) => {
        expect(storage.__cypressLocator).to.eq('window')
        expect(storage.selector).to.eq('window.localStorage')
        expect([...storage.path]).to.deep.equal(['localStorage'])
      })
    })
  })

  describe('.screenshot()', () => {
    it('fails on a subject of several elements', () => {
      cy.visit(AUDIT_PAGE)

      expectFailure(() => cy.get('.item').screenshot(), (message) => {
        expect(message).to.include('`cy.screenshot()` only works for a single element. You attempted to screenshot 3 elements.')
      })
    })
  })

  describe('cy.visit() that only changes the hash', () => {
    // a hash router: it renders the route into the body, and sends #/admin to #/login
    const visitWithRouter = () => {
      cy.visit(`${AUDIT_PAGE}#/home`, {
        onLoad (win) {
          win.addEventListener('hashchange', () => {
            if (win.location.hash === '#/admin') {
              win.location.hash = '#/login'

              return
            }

            win.document.body.setAttribute('data-route', win.location.hash)
          })
        },
      })
    }

    it('resolves after the app\'s hashchange listeners run', () => {
      visitWithRouter()

      cy.visit(`${AUDIT_PAGE}#/settings`, {
        onLoad (win) {
          if (win.document.body.getAttribute('data-route') !== '#/settings') {
            throw new Error(`onLoad ran before the router: data-route is ${win.document.body.getAttribute('data-route')}`)
          }
        },
      })

      cy.get('body').should('have.attr', 'data-route', '#/settings')
    })

    it('resolves when the app rewrites the hash', () => {
      visitWithRouter()

      cy.visit(`${AUDIT_PAGE}#/admin`, { timeout: 5000 })

      cy.hash().should('eq', '#/login')
      cy.get('body').should('have.attr', 'data-route', '#/login')
    })
  })
})

// eslint-disable-next-line mocha/no-exports -- exports nothing: it makes TypeScript and webpack treat this spec as a module
export {}
