/// <reference types="cypress/types/experimental-driver" />

// Every command that touches the AUT, one per test, run against a cross-origin AUT with the experimental driver.
// A command the experimental driver doesn't support yet is listed in UNSUPPORTED with the reason, and skipped.
const AUDIT_PAGE = 'http://www.foobar.com:3500/fixtures/experimental-driver-audit.html'
const AUDIT_ORIGIN = 'http://www.foobar.com:3500'
// for a failing .its() or .invoke(), whose timeout has to cover the AUT's first answer for the test to see the
// error it's checking. A slow browser can take more than 100ms to give it.
const ANSWER_TIMEOUT = 1000

const expectStatus = (text: string) => cy.get('#status').should('have.text', text)

// what the audit page and these tests keep on the AUT's window, which cy.evaluate callbacks read
interface Window {
  auditStore: { getState: () => { users: Record<number, { name: string }> } }
  auditCalls?: number
  // set some time after the page loads
  lateStore: { value: string }
  elements?: string
}

const AUDIT_CASES: Record<string, Record<string, () => void>> = {
  queries: {
    first: () => cy.get('.item').first().should('have.text', 'One'),
    last: () => cy.get('.item').last().should('have.text', 'Three'),
    filter: () => cy.get('.item').filter('.two').should('have.text', 'Two'),
    not: () => cy.get('.item').not('.two').should('have.length', 2),
    children: () => cy.get('#list').children().should('have.length', 3),
    parent: () => cy.get('#two').parent().should('have.id', 'list'),
    parents: () => cy.get('#two').parents('body').should('have.length', 1),
    parentsUntil: () => cy.get('#two').parentsUntil('body').should('have.length', 1),
    closest: () => cy.get('#two').closest('ul').should('have.id', 'list'),
    siblings: () => cy.get('#two').siblings().should('have.length', 2),
    next: () => cy.get('#two').next().should('have.text', 'Three'),
    nextAll: () => cy.get('.item').first().nextAll().should('have.length', 2),
    nextUntil: () => cy.get('.item').first().nextUntil('.item:last').should('have.length', 1),
    prev: () => cy.get('#two').prev().should('have.text', 'One'),
    prevAll: () => cy.get('.item').last().prevAll().should('have.length', 2),
    prevUntil: () => cy.get('.item').last().prevUntil('.item:first').should('have.length', 1),
    shadow: () => cy.get('#host').shadow().find('#in-shadow').should('have.text', 'In shadow'),
    includeShadowDom: () => cy.get('#in-shadow', { includeShadowDom: true }).should('have.text', 'In shadow'),
    root: () => cy.root().find('#two').should('have.text', 'Two'),
    focused: () => {
      cy.get('#text').click()
      cy.focused().should('have.id', 'text')
    },
    document: () => cy.document().its('title').should('eq', 'Audit Page'),
    'document find': () => cy.document().find('#two').should('have.text', 'Two'),
    title: () => cy.title().should('eq', 'Audit Page'),
    url: () => cy.url().should('eq', AUDIT_PAGE),
    location: () => cy.location('pathname').should('eq', '/fixtures/experimental-driver-audit.html'),
    hash: () => {
      cy.visit(`${AUDIT_PAGE}#section`)
      cy.hash().should('eq', '#section')
    },
    getByRole: () => cy.getByRole('button', { name: 'Role button', native: false }).should('have.id', 'role-button'),
    'getByRole with a RegExp name': () => cy.getByRole('button', { name: /^submit$/i }).should('have.id', 'submit-button'),
    'getByRole within': () => {
      cy.get('#form').within(() => {
        cy.getByRole('checkbox').should('have.id', 'check')
      })
    },
    'getByRole off .shadow()': () => cy.get('#host').shadow().getByRole('button', { name: 'In shadow' }).should('have.id', 'in-shadow'),
    getByText: () => cy.getByText('Role button').should('have.id', 'role-button'),
    'getByText with a RegExp': () => cy.getByText(/^submit$/i).should('have.id', 'submit-button'),
    'getByText with a global RegExp on adjacent elements': () => cy.getByText(/^(One|Two|Three)$/g).should('have.length', 3),
    'getByText with a submit input\'s value': () => cy.getByText('Sign up now').should('have.id', 'sign-up'),
    'getByText with a number': () => cy.getByText(1).should('have.id', 'page'),
    'getByText with exact: false': () => cy.getByText('role BUTTON', { exact: false }).should('have.id', 'role-button'),
    'getByText with includeShadowDom': () => cy.getByText('In shadow', { includeShadowDom: true }).should('have.id', 'in-shadow'),
    'getByText off .shadow()': () => cy.get('#host').shadow().getByText('In shadow').should('have.id', 'in-shadow'),
    'getByText within': () => {
      cy.get('#form').within(() => {
        cy.getByText('Submit').should('have.id', 'submit-button')
      })
    },
    'getByText within the document': () => {
      cy.document().within(() => {
        cy.getByText('Submit').should('have.id', 'submit-button')
      })
    },
    getByLabelText: () => cy.getByLabelText('Full name').should('have.id', 'text'),
    'getByLabelText with a RegExp': () => cy.getByLabelText(/^full name$/i).should('have.id', 'text'),
    'getByLabelText with exact: false': () => cy.getByLabelText('FULL', { exact: false }).should('have.id', 'text'),
    'getByLabelText with includeShadowDom': () => cy.getByLabelText('Shadow email', { includeShadowDom: true }).should('have.id', 'shadow-email'),
    'getByLabelText off .shadow()': () => cy.get('#host').shadow().getByLabelText('Shadow email').should('have.id', 'shadow-email'),
    'getByLabelText within': () => {
      cy.get('#form').within(() => {
        cy.getByLabelText('Full name').should('have.id', 'text')
      })
    },
    'as and get(@alias)': () => {
      cy.get('#two').as('two')
      cy.get('@two').should('have.text', 'Two')
    },
    its: () => cy.get('#two').its('textContent').should('eq', 'Two'),
    invoke: () => cy.get('#two').invoke('getAttribute', 'data-count').should('eq', '2'),
    each: () => {
      const texts: string[] = []

      cy.get('.item').each(($el) => {
        cy.wrap($el).its('textContent').then((text) => texts.push(text))
      })

      cy.wrap(texts).should('deep.equal', ['One', 'Two', 'Three'])
    },
    within: () => {
      cy.get('#list').within(() => {
        cy.get('.two').should('have.text', 'Two')
      })
    },
    'then($el)': () => {
      cy.get('#two').then(($el) => {
        cy.wrap($el).should('have.text', 'Two')
      })
    },
    'its a property of an array of elements': () => cy.get('.item').its('length').should('eq', 3),
    'its the element a single match of get yields': () => cy.get('#two').its('dataset.label').should('eq', 'two'),
    'its an element of an array by index': () => cy.get('.item').its('0.textContent').should('eq', 'One'),
    'its an index yields the element': () => cy.get('.item').its(1).should('have.text', 'Two'),
    'its with multiple reads each element': () => {
      cy.get('.item').its('textContent', { multiple: true }).should('deep.equal', ['One', 'Two', 'Three'])
    },
    'its with multiple keeps null values': () => {
      cy.get('.item').its('onclick', { multiple: true }).should('deep.equal', [null, null, null])
    },
    'its with multiple fails on a property the elements lack': () => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('`cy.its()` found no `notAProperty` on the element while reading `notAProperty`')
      })

      cy.get('.item').its('notAProperty', { multiple: true, timeout: ANSWER_TIMEOUT }).then(() => {
        throw new Error('expected .its() to fail')
      })
    },
    'invoke with multiple calls each element': () => {
      cy.get('.item').invoke({ multiple: true }, 'getAttribute', 'class').should('deep.equal', ['item', 'item two', 'item'])
    },
    'its the element first yields': () => cy.get('.item').first().its('textContent').should('eq', 'One'),
    'invoke the element eq yields': () => cy.get('.item').eq(1).invoke('getAttribute', 'class').should('eq', 'item two'),
    'its the element contains yields': () => cy.contains('Two').its('dataset.label').should('eq', 'two'),
    'its the element root yields': () => cy.root().its('tagName').should('eq', 'HTML'),
    'its a null property': () => cy.get('#two').last().its('onclick').should('be.null'),
    'invoke a method that changes the element': () => {
      cy.get('#text').invoke('setAttribute', 'placeholder', 'from invoke')
      cy.get('#text').should('have.attr', 'placeholder', 'from invoke')
    },
    'invoke a method that returns the element yields the subject': () => {
      cy.get('#two').first().invoke('closest', 'li').should('have.text', 'Two')
    },
    'invoke a method that returns a DOMRect': () => {
      cy.get('#two').first().invoke('getBoundingClientRect').should((rect) => {
        expect(rect).to.include.all.keys('x', 'y', 'width', 'height', 'top', 'right', 'bottom', 'left')
        expect(rect.width).to.be.greaterThan(0)
      })
    },
    'its an element yields a locator': () => {
      cy.get('.item').first().its('nextElementSibling').should('have.class', 'two').click()
      expectStatus('item:Two')
    },
    'its an element chains like an element subject': () => {
      cy.get('#text').its('form').submit()
      expectStatus('submitted:')
    },
    'invoke a method that returns another element yields a locator': () => {
      cy.get('#two').invoke('closest', 'ul').find('li').should('have.length', 3)
    },
    'its an HTMLCollection yields a locator for its elements': () => {
      cy.get('#list').its('children').should('have.length', 3).last().should('have.text', 'Three')
    },
    'its a subclass of HTMLCollection yields a locator for its elements': () => {
      cy.get('#form').its('elements').should('have.length', 5)
      cy.get('#fruit').its('options').last().should('have.value', 'banana')
    },
    'its an empty element list yields a value': () => {
      cy.get('#table').its('rows').should('be.empty')
      cy.get('#table').its('rows').then((rows) => {
        expect(rows).to.have.property('length', 0)
      })

      cy.get('#outside').its('labels').should('have.property', 'length', 0)
    },
    'invoke a method that returns a NodeList yields a locator for its elements': () => {
      cy.get('#list').invoke('querySelectorAll', '.item').eq(1).should('have.id', 'two')
    },
    'its with multiple yields a locator for each element': () => {
      cy.get('.item').its('nextElementSibling', { multiple: true }).then((siblings) => {
        expect(siblings).to.have.length(3)
        cy.wrap(siblings[0]).should('have.id', 'two')
        cy.wrap(siblings[1]).should('have.text', 'Three')
        expect(siblings[2]).to.be.null
      })
    },
    'invoke reruns a method with side effects each time its locator is used': () => {
      cy.get('#table').invoke('insertRow').then(($row) => {
        cy.get('#table').its('rows.length').then((rows) => {
          cy.wrap($row).should('exist')
          cy.get('#table').its('rows.length').should('eq', rows + 1)
        })
      })
    },
    'its an object with prototype getters yields their values': () => {
      cy.get('#text').its('validity').should('include', { valid: true, valueMissing: false, typeMismatch: false })
    },
    'its a DOMTokenList yields its values': () => {
      cy.get('#two').its('classList').should('include', { 0: 'item', 1: 'two', length: 2, value: 'item two' })
    },
    'its a CSSStyleDeclaration yields its values': () => {
      cy.get('#scroller').its('style').should('include', { height: '50px', overflow: 'auto' })
    },
    'invoke a nested method': () => cy.get('#two').first().invoke('classList.contains', 'two').should('be.true'),
    'invoke yields what a returned promise resolves to': () => cy.document().invoke('hasStorageAccess').should('be.a', 'boolean'),
    'invoke fails when a returned promise rejects': () => {
      cy.on('fail', (err) => {
        // FontFaceSet.load rejects a font it can't parse with a SyntaxError
        expect(err.name).to.eq('SyntaxError')
      })

      cy.document().invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, 'fonts.load', 'not a font').then(() => {
        throw new Error('expected .invoke() to fail')
      })
    },
    'each acts on each element': () => {
      cy.get('.item').each(($el, index) => {
        if (index === 1) {
          cy.wrap($el).click()
        }
      })

      expectStatus('item:Two')
    },
    'within scopes contains and root': () => {
      cy.get('#list').within(() => {
        cy.contains('Three').should('have.class', 'item')
        cy.root().should('have.id', 'list')
      })
    },
    'a locator fails loudly when it\'s used directly': () => {
      cy.get('#two').then(($el) => {
        expect(() => $el.css('color')).to.throw('`.css()` can\'t be used on an element locator')
        expect(() => $el.find('span')).to.throw('`.find()` can\'t be used on an element locator')
        expect(() => expect($el).to.have.text('Two')).to.throw('An element locator can\'t be asserted on directly')
      })
    },
    'locators can\'t be compared': () => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('Locators can\'t be compared')
      })

      cy.get('#two').then(($el) => {
        cy.get('#two').should('eq', $el).then(() => {
          throw new Error('expected the comparison to fail')
        })
      })
    },
    'should(callback) on a locator fails': () => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('can\'t take a callback when the subject is an element locator')
      })

      cy.get('#two').should(($el) => {
        expect($el).to.exist
      }).then(() => {
        throw new Error('expected the callback to fail')
      })
    },
  },
  actions: {
    click: () => {
      cy.get('#role-button').click()
      expectStatus('clicked')
    },
    dblclick: () => {
      cy.get('#role-button').dblclick()
      expectStatus('dblclicked')
    },
    rightclick: () => {
      cy.get('#role-button').rightclick()
      expectStatus('rightclicked')
    },
    type: () => {
      cy.get('#text').type('abc')
      cy.get('#text').should('have.value', 'abc')
    },
    clear: () => {
      cy.get('#text').type('abc')
      cy.get('#text').clear()
      cy.get('#text').should('have.value', '')
    },
    // eslint-disable-next-line cypress/unsafe-to-chain-command -- checks that type and clear each yield a remote subject the next action accepts
    'type after clear': () => cy.get('#text').type('abc').clear().type('xyz').should('have.value', 'xyz'),
    'type {enter} fires change': () => {
      cy.get('#outside').type('abc{enter}')
      expectStatus('changed:abc')
    },
    'type fires change when the input blurs': () => {
      // eslint-disable-next-line cypress/unsafe-to-chain-command -- checks that blur accepts the remote subject type yields
      cy.get('#outside').type('abc').blur()
      expectStatus('changed:abc')
    },
    'type {enter} submits the form': () => {
      cy.get('#text').type('abc{enter}')
      expectStatus('submitted:abc')
    },
    check: () => {
      cy.get('#check').check()
      expectStatus('checked:true')
    },
    uncheck: () => {
      cy.get('#check').click()
      cy.get('#check').uncheck()
      expectStatus('checked:false')
    },
    select: () => {
      cy.get('#fruit').select('banana')
      expectStatus('selected:banana')
    },
    'select several options': () => {
      cy.get('#fruits').select(['Apple', 'Banana'])
      expectStatus('selected:apple,banana')
    },
    'select adds to a multiple selection': () => {
      cy.get('#fruits').select(['Apple'])
      cy.get('#fruits').select(['Apple', 'Banana'])
      expectStatus('selected:apple,banana')
    },
    selectFile: () => {
      cy.get('#file').selectFile({ contents: Cypress.Buffer.from('audit'), fileName: 'audit.txt' })
      expectStatus('file:audit.txt')
    },
    focus: () => {
      cy.get('#text').focus()
      expectStatus('focus:text')
    },
    blur: () => {
      cy.get('#text').click()
      cy.get('#text').blur()
      expectStatus('blur:text')
    },
    submit: () => {
      cy.get('#form').submit()
      expectStatus('submitted:')
    },
    trigger: () => {
      cy.get('#two').trigger('custom-event')
      expectStatus('custom-event')
    },
    scrollIntoView: () => {
      cy.get('#far').scrollIntoView()
      expectStatus('scrolled')
    },
    'scrollTo an element': () => {
      cy.get('#scroller').scrollTo('bottom')
      expectStatus('scrolled')
    },
    'scrollTo the window': () => {
      cy.scrollTo('bottom')
      cy.get('#window-scroll').should('have.text', 'window-scrolled')
    },
    press: () => {
      cy.get('#text').click()
      cy.press(Cypress.Keyboard.Keys.TAB)
      expectStatus('blur:text')
    },
  },
  navigation: {
    reload: () => {
      cy.get('#text').type('abc')
      cy.reload()
      cy.get('#text').should('have.value', '')
    },
    go: () => {
      cy.get('#next-page').click()
      cy.get('#page').should('have.text', '2')
      cy.go('back')
      cy.get('#page').should('have.text', '1')
    },
  },
  'cookies and storage': {
    getCookie: () => cy.getCookie('audit').should('have.property', 'value', '1'),
    getCookies: () => cy.getCookies().should('have.length.at.least', 1),
    getAllCookies: () => cy.getAllCookies().should('have.length.at.least', 1),
    setCookie: () => {
      cy.setCookie('extra', 'yes')
      cy.getCookie('extra').should('have.property', 'value', 'yes')
    },
    clearCookie: () => {
      cy.clearCookie('audit')
      cy.getCookie('audit').should('be.null')
    },
    clearCookies: () => {
      cy.clearCookies()
      cy.getCookie('audit').should('be.null')
    },
    clearAllCookies: () => {
      cy.clearAllCookies()
      cy.getAllCookies().should('have.length', 0)
    },
    getAllLocalStorage: () => cy.getAllLocalStorage().should('deep.include', { [AUDIT_ORIGIN]: { audit: 'local' } }),
    clearLocalStorage: () => {
      cy.clearLocalStorage()
      cy.getAllLocalStorage().should('deep.equal', {})
    },
    clearAllLocalStorage: () => {
      cy.clearAllLocalStorage()
      cy.getAllLocalStorage().should('deep.equal', {})
    },
    getAllSessionStorage: () => cy.getAllSessionStorage().should('deep.include', { [AUDIT_ORIGIN]: { audit: 'session' } }),
    clearAllSessionStorage: () => {
      cy.clearAllSessionStorage()
      cy.getAllSessionStorage().should('deep.equal', {})
    },
  },
  assertions: {
    'match a simple selector': () => cy.get('#two').should('match', 'li.item.two').and('match', 'p, #two').and('not.match', 'ul'),
    'match any selector': () => {
      cy.get('#two')
      .should('match', 'ul > li')
      .and('match', 'li:nth-child(2)')
      .and('not.match', 'li:nth-child(1)')
      .and('match', '[data-count="2"]')
      .and('match', 'p, #list > .two')
    },
    'match an invalid selector fails at once': () => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('Syntax error, unrecognized expression: li[')
      })

      cy.get('#two', { timeout: 10000 }).should('match', 'li[').then(() => {
        throw new Error('expected the assertion to fail')
      })
    },
    'have.prop beyond the snapshot': () => {
      cy.get('#next-page')
      .should('have.prop', 'href', `${AUDIT_ORIGIN}/fixtures/experimental-driver-audit.html?page=2`)
      .and('have.prop', 'hash', '')
      .and('not.have.prop', 'indeterminate')
    },
    // have.prop with only a name yields the property, so each runs on its own subject
    'have.prop with a name every object inherits': () => {
      cy.get('#next-page').should('not.have.prop', 'constructor')
      cy.get('#next-page').should('not.have.prop', 'toString')
    },
    'match a selector named like an object property': () => cy.get('#two').should('not.match', 'constructor'),
    'reads named __proto__': () => {
      cy.get('#next-page').should('not.have.prop', '__proto__')
      cy.get('#two').should('not.match', '__proto__')
      cy.get('#list').should('not.have.descendants', '__proto__')
    },
    'have.prop in a .should() after .then()': () => {
      cy.get('#next-page').then(($el) => $el).should('have.prop', 'pathname', '/fixtures/experimental-driver-audit.html')
    },
    'have.prop and match on a shadow root': () => cy.get('#host').shadow().should('have.prop', 'mode', 'open').and('not.match', '#host > button'),
    'have.prop and match retry until the element changes': () => {
      cy.get('#check').should('have.prop', 'indeterminate', false).and('not.match', '[data-state="ready"]')
      cy.get('#check').trigger('delayed-change')
      cy.get('#check').should('have.prop', 'indeterminate', true).and('match', '[data-state="ready"]')
    },
    'contain on a submit input matches whole words of its value': () => {
      cy.get('#sign-up')
      .should('contain', 'up')
      .and('contain', 'Sign up')
      .and('contain', 'Sign up now')
      .and('not.contain', 'Sig')
      .and('not.contain', 'up no')
    },
    'be.visible on a hidden element says why': () => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('This element `<li#two.item.two>` is not visible').and.include('Computed: `display: none`')
      })

      cy.get('#two').invoke('setAttribute', 'style', 'display: none')
      cy.get('#two', { timeout: 100 }).should('be.visible').then(() => {
        throw new Error('expected the assertion to fail')
      })
    },
    'have.css': () => cy.get('#scroller').should('have.css', 'overflow', 'auto').and('not.have.css', 'display', 'none'),
    'have.css retries until the style changes': () => {
      cy.get('#scroller').invoke('setAttribute', 'style', 'height: 50px; overflow: hidden')
      cy.get('#scroller').should('have.css', 'overflow', 'hidden')
    },
    '.css() in a then callback': () => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('`.css()` can\'t be used on an element locator')
      })

      cy.get('#two').then(($el) => $el.css('display')).then(() => {
        throw new Error('expected .css() to fail')
      })
    },
    'have.data': () => {
      cy.get('#two').should('have.data', 'count', 2)
      cy.get('#two').should('have.data', 'label', 'two')
      cy.get('#two').should('not.have.data', 'missing')
    },
    'have.descendants': () => cy.get('#list').should('have.descendants', '#two').and('not.have.descendants', '#far'),
  },
  other: {
    'screenshot of the page': () => cy.screenshot('experimental-driver-audit-page'),
    'screenshot of an element': () => cy.get('#two').screenshot('experimental-driver-audit-element'),
    viewport: () => {
      cy.viewport(400, 600)
      expectStatus('width:400')
    },
    session: () => {
      cy.session('experimental-driver-audit', () => {
        cy.visit(AUDIT_PAGE)
        cy.setCookie('session-cookie', 'kept')
      })

      cy.visit(AUDIT_PAGE)
      cy.getCookie('session-cookie').should('have.property', 'value', 'kept')
    },
  },
}

const UNSUPPORTED: Record<string, string> = {}

// unsupported in a browser for reasons the experimental driver doesn't change, or a bug in one browser
const UNSUPPORTED_IN: Record<string, { browser: string, reason: string }> = {
  press: { browser: 'webkit', reason: 'cy.press() isn\'t supported in WebKit' },
}

describe('experimental driver: commands against a cross-origin AUT', { retries: 0, defaultCommandTimeout: 3000 }, () => {
  beforeEach(() => {
    cy.visit(AUDIT_PAGE)
  })

  it('fails cy.origin, which a cross-origin AUT doesn\'t need', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.include('`cy.origin()` is not available when the experimental driver is enabled')
      done()
    })

    cy.origin(AUDIT_ORIGIN, () => {
      cy.get('#two')
    })
  })

  it('fails cy.prompt without waiting for its Cloud code', (done) => {
    const backend = cy.stub(Cypress, 'backend').log(false).callThrough()

    cy.on('fail', (err) => {
      expect(err.message).to.eq('`cy.prompt` is currently not supported with the experimental driver, but will be supported in a future release.\n\nTo use `cy.prompt`, use the legacy driver.')
      expect(backend).not.to.be.calledWith('wait:for:prompt:ready')
      done()
    })

    cy.prompt(['Click the "Two" item'])
  })

  it('fails an action on an element that isn\'t in the AUT', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.include('`cy.click()` can only act on elements that a query such as `cy.get()` found in the AUT')
      done()
    })

    cy.wrap(Cypress.$(document.body)).click()
  })

  it('fails cy.getByText with a function, which can\'t be sent to the AUT', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.include('`cy.getByText()` can\'t take a function argument when the experimental driver is enabled')
      done()
    })

    cy.getByText((text) => text === 'Role button')
  })

  it('fails cy.getByLabelText with a function, which can\'t be sent to the AUT', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.include('`cy.getByLabelText()` can\'t take a function argument when the experimental driver is enabled')
      done()
    })

    cy.getByLabelText((text) => text === 'Full name')
  })

  describe('the page\'s document.cookie after cy.clearCookie', () => {
    // the agent reads the browser's cookies, so the page copies the document.cookie it sees where the agent can read it
    const visitWritingCookies = (cookies: string[]) => {
      cy.visit(AUDIT_PAGE, {
        args: cookies,
        onLoad (win, args?: string[]) {
          args?.forEach((cookie) => {
            win.document.cookie = cookie
          })

          win.setInterval(() => win.document.body.setAttribute('data-page-cookie', win.document.cookie), 20)
        },
      })
    }

    const pageCookies = () => cy.get('body').invoke('getAttribute', 'data-page-cookie')

    it('drops a cookie set for a parent domain', () => {
      visitWritingCookies(['parentKey=value; Domain=foobar.com; Path=/'])
      pageCookies().should('include', 'parentKey=value')

      cy.clearCookie('parentKey')

      cy.getCookie('parentKey').should('be.null')
      pageCookies().should('not.include', 'parentKey=value')
    })

    it('keeps the cookies the browser still has at other paths', () => {
      visitWritingCookies(['pathKey=root; Path=/', 'pathKey=fixtures; Path=/fixtures'])
      pageCookies().should('include', 'pathKey=root').and('include', 'pathKey=fixtures')

      cy.clearCookie('pathKey')

      cy.getAllCookies().then((cookies) => {
        const remaining = cookies.filter(({ name }) => name === 'pathKey').map(({ value }) => `pathKey=${value}`).sort()

        pageCookies().should((pageCookie) => {
          expect(String(pageCookie).split('; ').filter((cookie) => cookie.startsWith('pathKey=')).sort()).to.deep.eq(remaining)
        })
      })
    })
  })

  describe('its and invoke on an array of elements', () => {
    const expectFailure = (done: Mocha.Done, ...messages: string[]) => {
      cy.on('fail', (err) => {
        messages.forEach((message) => expect(err.message).to.include(message))
        done()
      })
    }

    it('suggests multiple or a single element when .its() reads a path the array lacks', (done) => {
      expectFailure(done,
        'property: `textContent` does not exist on your subject',
        'To read `textContent` from each element, pass `{ multiple: true }`',
        '`cy.first()` or use a path such as `.its(\'0.textContent\')`')

      cy.get('.item').its('textContent', { timeout: ANSWER_TIMEOUT })
    })

    it('suggests multiple or a single element when .invoke() calls a method the array lacks', (done) => {
      expectFailure(done,
        'property: `getAttribute` does not exist on your subject',
        'To call `getAttribute` on each element, pass `{ multiple: true }`',
        '`.invoke(\'0.getAttribute\')`')

      cy.get('.item').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, 'getAttribute', 'id')
    })

    it('suggests multiple or a single element when an assertion on an array\'s missing property fails', (done) => {
      expectFailure(done,
        'expected undefined to equal \'One\'',
        'To read `textContent` from each element, pass `{ multiple: true }`')

      cy.get('.item').its('textContent', { timeout: ANSWER_TIMEOUT }).should('eq', 'One')
    })

    it('suggests dropping the index when .its() indexes a single element', (done) => {
      expectFailure(done,
        'property: `0.textContent` does not exist on your subject',
        'The subject is a single element, not an array, so `cy.its()` looked for `0.textContent` on the element itself. Use `.its(\'textContent\')`.')

      cy.get('#two').its('0.textContent', { timeout: ANSWER_TIMEOUT })
    })

    it('suggests dropping the index when an assertion on an indexed single element fails', (done) => {
      expectFailure(done,
        'expected undefined to equal \'Two\'',
        'Use `.its(\'textContent\')`.')

      cy.get('#two').its('0.textContent', { timeout: ANSWER_TIMEOUT }).should('eq', 'Two')
    })

    it('suggests using the subject when .its() reads index 0 of a single element', (done) => {
      expectFailure(done, 'Use the subject as it is, without `.its(0)`.')

      cy.get('#two').its(0, { timeout: ANSWER_TIMEOUT })
    })

    it('suggests have.length when an assertion on a single element\'s length fails', (done) => {
      expectFailure(done,
        'expected undefined to equal 1',
        'To check how many elements a query found, use `.should(\'have.length\', n)`.')

      cy.get('#two').its('length', { timeout: ANSWER_TIMEOUT }).should('eq', 1)
    })

    it('suggests dropping the index when .invoke() indexes a single element', (done) => {
      expectFailure(done, 'Use `.invoke(\'getAttribute\')`.')

      cy.get('#two').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, '0.getAttribute', 'id')
    })

    it('fails { multiple: true } on a single element', (done) => {
      expectFailure(done, '`cy.its()` was passed `{ multiple: true }`, which should only be used when the subject is an array')

      cy.get('#two').its('textContent', { multiple: true, timeout: ANSWER_TIMEOUT })
    })
  })

  describe('its and invoke on what the app sets', () => {
    const expectFailure = (done: Mocha.Done, ...messages: string[]) => {
      cy.on('fail', (err) => {
        messages.forEach((message) => expect(err.message).to.include(message))
        done()
      })
    }

    it('still reads built-in properties of an element', () => {
      cy.get('#check').its('checked').should('be.false')
      cy.get('#text').invoke('setAttribute', 'value', 'Grace Hopper')
      cy.get('#text').its('value').should('eq', 'Grace Hopper')
      cy.get('.item').its('0.dataset').should('deep.equal', {})
    })

    it('explains that .its() can\'t see a property the app set on an element', (done) => {
      expectFailure(done,
        '`cy.its()` found no `__vue_app__` on the element while reading `0.__vue_app__.config.globalProperties.$store.state.user`',
        'reads elements in an isolated world',
        '`cy.evaluate()`')

      cy.get('#list').its('0.__vue_app__.config.globalProperties.$store.state.user', { timeout: ANSWER_TIMEOUT })
    })

    it('explains that .its() can\'t see a custom element\'s class property', (done) => {
      expectFailure(done, '`cy.its()` found no `value` on the element while reading `value`', 'reads elements in an isolated world')

      cy.get('#slider').its('value', { timeout: ANSWER_TIMEOUT })
    })

    it('asks to check the name of a property the element lacks', (done) => {
      expectFailure(done, '`cy.its()` found no `valeu` on the element while reading `valeu`. Check the property\'s name. If it\'s one the app sets')

      cy.get('#text').its('valeu', { timeout: ANSWER_TIMEOUT })
    })

    it('explains an assertion on a property the app set on an element', (done) => {
      expectFailure(done, 'expected undefined to equal 40', '`cy.its()` found no `value` on the element')

      cy.get('#slider').its('value', { timeout: ANSWER_TIMEOUT }).should('eq', 40)
    })

    it('explains that .invoke() can\'t see a method the app set on an element', (done) => {
      expectFailure(done, '`cy.invoke()` found no `__vue_app__` on the element while reading `__vue_app__.mount`', '`cy.evaluate()`')

      cy.get('#list').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, '__vue_app__.mount')
    })

    it('explains that .invoke() calls a jQuery method on the element itself', (done) => {
      expectFailure(done,
        '`cy.invoke()` calls `prop` on the element itself when the experimental driver is enabled, not on a jQuery object',
        'To read a property, use `.its(\'gridApi\')`')

      cy.get('#list').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, 'prop', 'gridApi')
    })

    it('suggests the element\'s own property for .invoke(\'val\')', (done) => {
      expectFailure(done, 'To read its value, use `.its(\'value\')`')

      cy.get('#text').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, 'val')
    })

    it('suggests setting the element\'s own property for .invoke(\'val\') with a value', (done) => {
      expectFailure(done, 'To set it, use `cy.evaluate()`, as in `.evaluate((elements) => { elements[0].value = \'Ada Lovelace\' })`')

      cy.get('#text').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, 'val', 'Ada Lovelace')
    })

    it('suggests setAttribute() for .invoke(\'attr\') with a value', (done) => {
      expectFailure(done, 'To set an attribute, use `.invoke(\'setAttribute\', \'title\', \'Ada Lovelace\')`')

      cy.get('#text').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, 'attr', 'title', 'Ada Lovelace')
    })

    it('escapes the values it puts in a suggestion', (done) => {
      expectFailure(done, 'To set an attribute, use `.invoke(\'setAttribute\', \'title\', \'O\\\'Brien\')`')

      cy.get('#text').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, 'attr', 'title', 'O\'Brien')
    })

    it('suggests a statement for each entry of an object passed to a jQuery setter', (done) => {
      expectFailure(done, '`.evaluate((elements) => { elements[0].setAttribute(\'title\', \'Ada Lovelace\'); elements[0].setAttribute(\'aria-label\', \'Name\') })`')

      cy.get('#text').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, 'attr', { title: 'Ada Lovelace', 'aria-label': 'Name' })
    })

    it('maps a jQuery property name to the element\'s own property', (done) => {
      expectFailure(done, '`.evaluate((elements) => { elements[0].readOnly = true; elements[0][\'aria-checked\'] = \'true\' })`')

      cy.get('#text').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, 'prop', { readonly: true, 'aria-checked': 'true' })
    })

    it('writes style names as a style declaration takes them and adds jQuery\'s px to a number', (done) => {
      expectFailure(done, '`.evaluate((elements) => { elements[0].style.marginTop = \'8px\'; elements[0].style.opacity = 0.5; elements[0].style.WebkitTransform = \'none\'; elements[0].style.cssFloat = \'left\'; elements[0].style.setProperty(\'--accent\', \'teal\') })`')

      cy.get('#text').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, 'css', { 'margin-top': 8, opacity: 0.5, '-webkit-transform': 'none', cssFloat: 'left', '--accent': 'teal' })
    })

    it('suggests getAttribute() for .invoke(\'attr\')', (done) => {
      expectFailure(done, 'To read an attribute, use `.invoke(\'getAttribute\', \'id\')`')

      cy.get('#text').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, 'attr', 'id')
    })

    it('suggests getComputedStyle() in cy.evaluate() for .invoke(\'css\')', (done) => {
      expectFailure(done, '`.evaluate((elements) => getComputedStyle(elements[0]).color)`')

      cy.get('#text').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, 'css', 'color')
    })

    it('suggests cy.evaluate() for a method with a jQuery name that the app defines', (done) => {
      expectFailure(done,
        'If the app defines `show` on the element',
        '.evaluate((elements) => elements[0].show())')

      cy.get('#slider').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, 'show')
    })

    it('explains that .invoke() calls an indexed jQuery method on the element itself', (done) => {
      expectFailure(done,
        '`cy.invoke()` calls `text` on the element itself when the experimental driver is enabled, not on a jQuery object',
        'To read its text, use `.its(\'0.textContent\')`',
        '.evaluate((elements) => elements[0].text())')

      cy.get('.item').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, '0.text')
    })

    it('drops the index from the suggestion when it was passed over on a single element', (done) => {
      expectFailure(done, 'To read its text, use `.its(\'textContent\')`')

      cy.get('#two').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, '0.text')
    })

    it('keeps an index that read an element\'s own child in the suggestion', (done) => {
      expectFailure(done, 'To read a property, use `.its(\'1.value\')`', '.evaluate((elements) => elements[0][1].prop())')

      cy.get('#form').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, '1.prop', 'value')
    })

    it('treats a nested method with a jQuery name as the app\'s', (done) => {
      expectFailure(done, '`cy.invoke()` found no `show` on the element while reading `form.show`', '`cy.evaluate()`')

      cy.get('#text').invoke({ multiple: false, timeout: ANSWER_TIMEOUT }, 'form.show')
    })

    it('reads a form\'s own index 0 rather than passing over it', (done) => {
      expectFailure(done, '`cy.its()` found no `__vue_app__` on the element while reading `0.form.__vue_app__`')

      cy.get('#form').its('0.form.__vue_app__', { timeout: ANSWER_TIMEOUT })
    })

    it('fails .invoke() with a function argument right away, naming cy.evaluate()', (done) => {
      const start = Date.now()

      cy.on('fail', () => {
        expect(Date.now() - start).to.be.lessThan(5000)
      })

      expectFailure(done,
        '`cy.invoke()` can\'t take a function argument when the experimental driver is enabled',
        'chain a query such as `cy.filter()` or `cy.find()`',
        'use `cy.evaluate()`')

      cy.get('.item').invoke({ multiple: false, timeout: 5000 }, 'filter', (i: number, el: HTMLElement) => el.textContent?.includes('Two'))
    })
  })

  describe('cy.evaluate', () => {
    const expectFailure = (done: Mocha.Done, message: string) => {
      cy.on('fail', (err) => {
        expect(err.message).to.include(message)
        done()
      })
    }

    it('yields what the callback returns in the AUT\'s window', () => {
      cy.evaluate(() => window.auditStore.getState().users[7].name).should('eq', 'Ada Lovelace')
    })

    it('passes args as the first argument', () => {
      cy.evaluate({ args: { id: 7 } }, ({ id }) => window.auditStore.getState().users[id].name).should('eq', 'Ada Lovelace')
    })

    it('passes the elements a locator finds, then args', () => {
      cy.get('.item').evaluate({ args: { separator: ', ' } }, (els: HTMLElement[], { separator }) => els.map((el) => el.textContent).join(separator))
      .should('eq', 'One, Two, Three')
    })

    it('chains off any command that yields elements', () => {
      const ids = (els: HTMLElement[]) => els.map((el) => el.id || el.textContent)

      cy.contains('li', 'Two').evaluate(ids).should('deep.equal', ['two'])
      cy.get('.item').first().evaluate(ids).should('deep.equal', ['One'])
      cy.get('.item').last().evaluate(ids).should('deep.equal', ['Three'])
      cy.get('#list').find('.two').evaluate(ids).should('deep.equal', ['two'])
      cy.get('#two').siblings().evaluate(ids).should('deep.equal', ['One', 'Three'])
      cy.getByRole('button', { name: 'Role button', native: false }).evaluate(ids).should('deep.equal', ['role-button'])
      cy.get('#host').shadow().find('#in-shadow').evaluate(ids).should('deep.equal', ['in-shadow'])
    })

    it('reads a custom element\'s class property', () => {
      cy.get('audit-slider').evaluate(([slider]: (HTMLElement & { value: number })[]) => slider.value).should('eq', 40)
    })

    it('reads a property the app set on an element', () => {
      cy.get('#list').evaluate(([list]) => list.__vue_app__.config.globalProperties.$store.state.user).should('eq', 'Grace Hopper')
    })

    it('passes the document after cy.document()', () => {
      cy.document().evaluate((doc: Document) => [doc.title, doc === document]).should('deep.equal', ['Audit Page', true])
    })

    it('passes the window after cy.window(), or the value at the path .its() added', () => {
      cy.window().evaluate({ args: { id: 7 } }, (win: Window, { id }) => win.auditStore.getState().users[id].name).should('eq', 'Ada Lovelace')
      cy.window().its('auditStore').evaluate((store: Window['auditStore']) => store.getState().users[7].name).should('eq', 'Ada Lovelace')
    })

    it('awaits a returned promise', () => {
      cy.evaluate(() => new Promise((resolve) => setTimeout(() => resolve('resolved'), 50))).should('eq', 'resolved')
      cy.evaluate(async () => 'async').should('eq', 'async')
    })

    it('yields undefined, and what toJSON returns, as JSON.stringify does', () => {
      cy.evaluate(() => ({ missing: undefined, at: new Date(0), list: [1, 'two'] }))
      .should('deep.equal', { missing: undefined, at: '1970-01-01T00:00:00.000Z', list: [1, 'two'] })
    })

    it('resolves a name the callback doesn\'t declare to the page\'s global', () => {
      cy.evaluate(() => {
        window.elements = 'the page\'s global'

        // @ts-expect-error - a bare global, which the call's own variables mustn't shadow
        return elements
      }).should('eq', 'the page\'s global')
    })

    it('runs the callback again only when an assertion retries it', () => {
      cy.evaluate(() => window.auditCalls = (window.auditCalls ?? 0) + 1)
      cy.evaluate(() => window.auditCalls).should('eq', 1)
      cy.evaluate(() => window.auditCalls = (window.auditCalls ?? 0) + 1).should('eq', 4)
    })

    it('retries a callback that throws until it stops', () => {
      cy.visit(AUDIT_PAGE, {
        onLoad (win) {
          win.setTimeout(() => win.lateStore = { value: 'ready' }, 300)
        },
      })

      cy.evaluate(() => window.lateStore.value).should('eq', 'ready')
    })

    it('fails with the error the callback threw', (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('The `cy.evaluate()` callback threw an error in the AUT:\n\n> TypeError: no store yet')
        done()
      })

      // long enough for the first call to come back, which a slow browser can take more than 100ms to do
      cy.evaluate({ timeout: 1000 }, () => {
        throw new TypeError('no store yet')
      })
    })

    it('fails naming the callback when its promise never settles', (done) => {
      expectFailure(done, '`cy.evaluate()` is waiting for its callback to finish in the AUT. If the callback returns a promise, the promise hasn\'t settled.')

      cy.evaluate({ timeout: 300 }, () => new Promise(() => {}))
    })

    it('fails when timeout isn\'t a number', (done) => {
      expectFailure(done, '`cy.evaluate()` only accepts a `number` for its `timeout` option. You passed: `soon`')

      // @ts-expect-error - a string timeout
      cy.evaluate({ timeout: 'soon' }, () => 'ready')
    })

    it('shows the callback in the console props when it fails', (done) => {
      let evaluateLog

      cy.on('log:added', (attrs, log) => {
        if (attrs.name === 'evaluate') {
          evaluateLog = log
        }
      })

      cy.on('fail', () => {
        const { props } = evaluateLog.invoke('consoleProps')

        expect(props.Function).to.include('no store yet')
        expect(props).not.to.have.property('Yielded')
        done()
      })

      cy.evaluate({ timeout: 1000 }, () => {
        throw new TypeError('no store yet')
      })
    })

    it('shows only what the last attempt yielded in the console props', (done) => {
      let evaluateLog

      cy.on('log:added', (attrs, log) => {
        if (attrs.name === 'evaluate') {
          evaluateLog = log
        }
      })

      cy.on('fail', () => {
        expect(evaluateLog.invoke('consoleProps').props).not.to.have.property('Yielded')
        done()
      })

      // yields once, then the assertion retries it and it throws
      cy.evaluate({ timeout: 1000 }, () => {
        window.auditCalls = (window.auditCalls ?? 0) + 1

        if (window.auditCalls > 1) {
          throw new TypeError('the store reset')
        }

        return window.auditCalls
      }).should('eq', 2)
    })

    it('doesn\'t log with { log: false }', () => {
      const logNames: string[] = []

      cy.on('log:added', (attrs) => logNames.push(attrs.name))
      cy.evaluate({ log: false }, () => window.auditStore.getState().users[7].name).should('eq', 'Ada Lovelace')
      cy.then(() => expect(logNames).not.to.include('evaluate'))
    })

    it('fails without a callback', (done) => {
      expectFailure(done, '`cy.evaluate()` must be passed a callback function, optionally after an options object.')

      // @ts-expect-error - a selector instead of a callback
      cy.evaluate('#list')
    })

    it('fails when args holds a function', (done) => {
      expectFailure(done, '`cy.evaluate()` only takes arguments that can be sent to the AUT as JSON')

      cy.evaluate({ args: { onSave: () => {} } }, ({ onSave }) => typeof onSave)
    })

    it('fails with the query\'s error when it finds no elements', (done) => {
      expectFailure(done, 'Expected to find element: `.not-an-item`, but never found it.')

      cy.get('.not-an-item', { timeout: 100 }).evaluate((els) => els.length)
    })

    it('retries while a property on the window path is missing, then names it', (done) => {
      expectFailure(done, 'The subject of `cy.evaluate()` doesn\'t exist: `window.checkout` is `undefined` in the AUT.')

      cy.window().its('checkout.total').evaluate({ timeout: 1000 }, (total) => total)
    })

    it('retries while a property on the window path throws when read, then names it', (done) => {
      expectFailure(done, 'The subject of `cy.evaluate()` can\'t be read: reading `window.lockedStore` in the AUT threw:\n\n> the store is locked')

      cy.visit(AUDIT_PAGE, {
        onLoad (win) {
          Object.defineProperty(win, 'lockedStore', {
            get () {
              throw new Error('the store is locked')
            },
          })
        },
      })

      cy.window().its('lockedStore.value').evaluate({ timeout: 1000 }, (value) => value)
    })

    it('waits for a window path the app sets later', () => {
      cy.visit(AUDIT_PAGE, {
        onLoad (win) {
          win.setTimeout(() => win.lateStore = { value: 'ready' }, 300)
        },
      })

      cy.window().its('lateStore').evaluate((store: Window['lateStore']) => store.value).should('eq', 'ready')
    })

    it('yields a deep value up to its depth limit', () => {
      cy.evaluate(() => {
        let value: Record<string, unknown> = { leaf: 'Ada Lovelace' }

        for (let depth = 0; depth < 25; depth++) {
          value = { child: value }
        }

        return value
      }).then((value) => {
        let node: any = value

        for (let depth = 0; depth < 21; depth++) {
          node = node.child
        }

        expect(node).to.eq('[Object]')
      })
    })

    it('fails when the result is too large to send to the test', (done) => {
      expectFailure(done, 'The `cy.evaluate()` callback returned a value larger than 1,000,000 characters of JSON')

      cy.evaluate(() => Array.from({ length: 50000 }, (_, id) => ({ id, name: 'Ada Lovelace', email: 'ada.lovelace@example.com' })))
    })

    it('waits for the page a callback navigates to before the next command', () => {
      const logNames: string[] = []

      cy.on('log:added', (attrs) => logNames.push(attrs.name))
      cy.evaluate(() => {
        location.assign('experimental-driver-audit.html?page=2')
      })

      cy.evaluate(() => location.search).then((search) => {
        expect(search).to.eq('?page=2')
        expect(logNames).to.include('page load')
      })
    })

    it('fails without running the callback again when the page unloads before it finishes', (done) => {
      expectFailure(done, 'The page unloaded before the callback finished, so it has no result to yield.')

      cy.evaluate(() => {
        location.assign('experimental-driver-audit.html?page=2')

        return new Promise(() => {})
      })
    })

    it('fails when the callback returns an element', (done) => {
      expectFailure(done, 'The `cy.evaluate()` callback returned an element, which can\'t be sent to the test')

      cy.evaluate(() => document.body)
    })

    it('fails when the callback returns a list of elements', (done) => {
      expectFailure(done, 'The `cy.evaluate()` callback returned an element, which can\'t be sent to the test')

      cy.get('.item').evaluate((els) => els)
    })

    it('fails when the callback returns a subclass of an element list', (done) => {
      expectFailure(done, 'The `cy.evaluate()` callback returned an element, which can\'t be sent to the test')

      cy.get('#fruit').evaluate(([select]: HTMLSelectElement[]) => select.options)
    })

    it('fails when chained off a value from the test', (done) => {
      expectFailure(done, '`cy.evaluate()` can only be chained off elements, a document or a window from the AUT')

      cy.wrap({ id: 7 }).evaluate(() => 1)
    })
  })

  Object.entries(AUDIT_CASES).forEach(([group, cases]) => {
    describe(group, () => {
      Object.entries(cases).forEach(([name, run]) => {
        const reason = UNSUPPORTED[name] ?? (Cypress.isBrowser(UNSUPPORTED_IN[name]?.browser ?? '') ? UNSUPPORTED_IN[name].reason : undefined)

        if (reason) {
          // TODO: remove each entry from UNSUPPORTED once the experimental driver supports the command
          // eslint-disable-next-line mocha/no-conditional-tests -- every case is declared; an unsupported one is skipped with its reason in the title
          it.skip(`${name} (unsupported: ${reason})`, run)

          return
        }

        it(name, run)
      })
    })
  })
})
