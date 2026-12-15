/// <reference types="cypress/types/experimental-driver" />

// Every command that touches the AUT, one per test, run against a cross-origin AUT with the experimental driver.
// A command the experimental driver doesn't support yet is listed in UNSUPPORTED with the reason, and skipped.
const AUDIT_PAGE = 'http://www.foobar.com:3500/fixtures/experimental-driver-audit.html'
const AUDIT_ORIGIN = 'http://www.foobar.com:3500'

const expectStatus = (text: string) => cy.get('#status').should('have.text', text)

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
        expect(err.message).to.include('property: `notAProperty` does not exist on your subject')
      })

      cy.get('.item').its('notAProperty', { multiple: true, timeout: 100 }).then(() => {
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

      cy.document().invoke({ multiple: false, timeout: 100 }, 'fonts.load', 'not a font').then(() => {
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
    type: () => cy.get('#text').type('abc').should('have.value', 'abc'),
    clear: () => {
      cy.get('#text').type('abc')
      cy.get('#text').clear().should('have.value', '')
    },
    'type after clear': () => cy.get('#text').type('abc').clear().type('xyz').should('have.value', 'xyz'),
    'type {enter} fires change': () => {
      cy.get('#outside').type('abc{enter}')
      expectStatus('changed:abc')
    },
    'type fires change when the input blurs': () => {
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

  it('fails an action on an element that isn\'t in the AUT', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.include('`cy.click()` can only act on elements that a query such as `cy.get()` found in the AUT')
      done()
    })

    cy.wrap(Cypress.$(document.body)).click()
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

      cy.get('.item').its('textContent', { timeout: 100 })
    })

    it('suggests multiple or a single element when .invoke() calls a method the array lacks', (done) => {
      expectFailure(done,
        'property: `getAttribute` does not exist on your subject',
        'To call `getAttribute` on each element, pass `{ multiple: true }`',
        '`.invoke(\'0.getAttribute\')`')

      cy.get('.item').invoke({ multiple: false, timeout: 100 }, 'getAttribute', 'id')
    })

    it('suggests multiple or a single element when an assertion on an array\'s missing property fails', (done) => {
      expectFailure(done,
        'expected undefined to equal \'One\'',
        'To read `textContent` from each element, pass `{ multiple: true }`')

      cy.get('.item').its('textContent', { timeout: 100 }).should('eq', 'One')
    })

    it('suggests dropping the index when .its() indexes a single element', (done) => {
      expectFailure(done,
        'property: `0.textContent` does not exist on your subject',
        'The subject is a single element, not an array, so `cy.its()` looked for `0.textContent` on the element itself. Use `.its(\'textContent\')`.')

      cy.get('#two').its('0.textContent', { timeout: 100 })
    })

    it('suggests dropping the index when an assertion on an indexed single element fails', (done) => {
      expectFailure(done,
        'expected undefined to equal \'Two\'',
        'Use `.its(\'textContent\')`.')

      cy.get('#two').its('0.textContent', { timeout: 100 }).should('eq', 'Two')
    })

    it('suggests using the subject when .its() reads index 0 of a single element', (done) => {
      expectFailure(done, 'Use the subject as it is, without `.its(0)`.')

      cy.get('#two').its(0, { timeout: 100 })
    })

    it('suggests have.length when an assertion on a single element\'s length fails', (done) => {
      expectFailure(done,
        'expected undefined to equal 1',
        'To check how many elements a query found, use `.should(\'have.length\', n)`.')

      cy.get('#two').its('length', { timeout: 100 }).should('eq', 1)
    })

    it('suggests dropping the index when .invoke() indexes a single element', (done) => {
      expectFailure(done, 'Use `.invoke(\'getAttribute\')`.')

      cy.get('#two').invoke({ multiple: false, timeout: 100 }, '0.getAttribute', 'id')
    })

    it('fails { multiple: true } on a single element', (done) => {
      expectFailure(done, '`cy.its()` was passed `{ multiple: true }`, which should only be used when the subject is an array')

      cy.get('#two').its('textContent', { multiple: true, timeout: 100 })
    })
  })

  Object.entries(AUDIT_CASES).forEach(([group, cases]) => {
    describe(group, () => {
      Object.entries(cases).forEach(([name, run]) => {
        const reason = UNSUPPORTED[name] ?? (Cypress.isBrowser(UNSUPPORTED_IN[name]?.browser ?? '') ? UNSUPPORTED_IN[name].reason : undefined)

        if (reason) {
          // TODO: remove each entry from UNSUPPORTED once the experimental driver supports the command
          it.skip(`${name} (unsupported: ${reason})`, run)

          return
        }

        it(name, run)
      })
    })
  })
})
