describe('experimental driver: actions in a cross-origin AUT', () => {
  beforeEach(() => {
    cy.visit('/fixtures/primary-origin.html')
  })

  it('.type()', () => {
    cy.get('a[data-cy="dom-link"]').click()

    cy.get('#input').type('foo')
    cy.get('#input').should('have.value', 'foo')
  })

  it('.focus()', () => {
    cy.get('a[data-cy="dom-link"]').click()

    cy.get('#input').focus()
    cy.get('#input').should('be.focused')
  })

  it('.blur()', () => {
    cy.get('a[data-cy="dom-link"]').click()

    cy.get('#input').type('foo')
    cy.get('#input').blur()
    cy.get('#input').should('not.be.focused')
  })

  it('.clear()', () => {
    cy.get('a[data-cy="dom-link"]').click()

    cy.get('#input').type('foo')
    cy.get('#input').should('have.value', 'foo')
    cy.get('#input').clear()
    cy.get('#input').should('have.value', '')
  })

  // inline handlers stand in for listeners, since the spec can't attach any to the AUT's elements
  it('.submit()', () => {
    cy.get('a[data-cy="dom-link"]').click()

    cy.get('#input-type-submit').invoke('setAttribute', 'onsubmit', 'this.dataset.submitted = "true"; return false')
    cy.get('#input-type-submit').submit()
    cy.get('#input-type-submit').should('have.attr', 'data-submitted', 'true')
  })

  it('.click()', () => {
    cy.get('a[data-cy="dom-link"]').click()

    cy.get('#button').invoke('setAttribute', 'onclick', 'this.textContent = "clicked"')
    cy.get('#button').click()
    cy.get('#button').should('have.text', 'clicked')
  })

  it('.dblclick()', () => {
    cy.get('a[data-cy="dom-link"]').click()

    cy.get('#button').invoke('setAttribute', 'ondblclick', 'this.textContent = "dblclicked"')
    cy.get('#button').dblclick()
    cy.get('#button').should('have.text', 'dblclicked')
  })

  it('.rightclick()', () => {
    cy.get('a[data-cy="dom-link"]').click()

    cy.get('#button').invoke('setAttribute', 'oncontextmenu', 'this.textContent = "rightclicked"')
    cy.get('#button').rightclick()
    cy.get('#button').should('have.text', 'rightclicked')
  })

  it('.check()', () => {
    cy.get('a[data-cy="dom-link"]').click()

    cy.get(':checkbox[name="colors"][value="blue"]').check()
    cy.get(':checkbox[name="colors"][value="blue"]').should('be.checked')
  })

  it('.uncheck()', () => {
    cy.get('a[data-cy="dom-link"]').click()

    cy.get(':checkbox[name="colors"][value="blue"]').check()
    cy.get(':checkbox[name="colors"][value="blue"]').should('be.checked')
    cy.get(':checkbox[name="colors"][value="blue"]').uncheck()
    cy.get(':checkbox[name="colors"][value="blue"]').should('not.be.checked')
  })

  it('.select()', () => {
    cy.get('a[data-cy="dom-link"]').click()

    cy.get('select[name="foods"]').select('Japanese')
    cy.get('select[name="foods"]').should('have.value', 'Japanese')
  })

  it('.scrollIntoView()', () => {
    cy.get('a[data-cy="scrolling-link"]').click()

    cy.get('#scroll-into-view-vertical').its('scrollTop').should('eq', 0)
    cy.get('#scroll-into-view-vertical h5').scrollIntoView()
    cy.get('#scroll-into-view-vertical h5').should('be.visible')
    cy.get('#scroll-into-view-vertical').its('scrollTop').should('be.greaterThan', 0)
  })

  it('.scrollTo()', () => {
    cy.get('a[data-cy="scrolling-link"]').click()

    cy.get('#scroll-into-view-vertical').its('scrollTop').should('eq', 0)
    cy.get('#scroll-into-view-vertical').scrollTo(0, 300)
    cy.get('#scroll-into-view-vertical').its('scrollTop').should('eq', 300)
    cy.get('#scroll-into-view-vertical h5').should('be.visible')
  })

  it('.trigger()', () => {
    cy.get('a[data-cy="dom-link"]').click()

    cy.get('#button').invoke('setAttribute', 'onclick', 'this.textContent = "triggered"')
    cy.get('#button').trigger('click')
    cy.get('#button').should('have.text', 'triggered')
  })

  it('.selectFile()', () => {
    cy.get('a[data-cy="files-form-link"]').click()

    cy.wrap(Cypress.Buffer.from('foo')).as('foo')

    cy.get('#basic').selectFile({ contents: '@foo', fileName: 'foo.txt' })
    cy.get('#basic').its('files.0.name').should('eq', 'foo.txt')
    cy.get('#basic').its('files.0.size').should('eq', 3)
  })

  context('an action that fails its checks', () => {
    const timeout = 100
    const failures: [string, (subject: Cypress.Chainable<JQuery<HTMLElement>>) => unknown, string][] = [
      ['submit', (subject) => subject.submit({ timeout }), '`cy.submit()` can only be called on a `<form>`'],
      ['trigger', (subject) => subject.trigger('mouseover', { timeout }), '`cy.trigger()` can only be called on a single element'],
      ['blur', (subject) => subject.blur({ timeout }), '`cy.blur()` can only be called when there is a currently focused element'],
    ]

    for (const [name, act, message] of failures) {
      it(`fails its own log with the error, for .${name}()`, (done) => {
        const logs: Cypress.Log[] = []

        cy.on('log:added', (attrs, log) => {
          if (attrs.name === name) {
            logs.push(log)
          }
        })

        cy.on('fail', (err) => {
          expect(err.message).to.include(message)
          expect(logs).to.have.length(1)
          expect(logs[0].get('state')).to.eq('failed')
          expect(logs[0].get('error')).to.eq(err)

          done()
        })

        cy.get('a[data-cy="dom-link"]').click()
        act(cy.get<HTMLElement>(name === 'blur' ? '#input' : 'input'))
      })
    }
  })

  context('commands that read or navigate the AUT', () => {
    beforeEach(() => {
      cy.get('a[data-cy="dom-link"]').click()
    })

    // Firefox restores typed form values on reload, so the page marks itself instead
    it('.reload()', () => {
      cy.get('body').invoke('setAttribute', 'data-before-reload', 'true')
      cy.reload()
      cy.get('body').should('not.have.attr', 'data-before-reload')
    })

    it('.url()', () => {
      cy.url().should('eq', 'http://www.foobar.com:3500/fixtures/dom.html')
    })

    it('.hash()', () => {
      cy.hash().should('eq', '')
    })

    it('.location()', () => {
      cy.location('href').should('eq', 'http://www.foobar.com:3500/fixtures/dom.html')
    })

    it('.title()', () => {
      cy.title().should('eq', 'DOM Fixture')
    })

    it('.go()', () => {
      cy.go('back')
      cy.url().should('contain', '/fixtures/primary-origin.html')
    })

    it('.document()', () => {
      cy.document().its('title').should('eq', 'DOM Fixture')
    })

    it('.scrollTo() the window', () => {
      cy.scrollTo('bottom')
      cy.document().its('scrollingElement.scrollTop').should('be.greaterThan', 0)
    })
  })
})
