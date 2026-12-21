import { byDriver } from '../../../support/driver'

describe('src/cy/commands/querying/get_by_text', () => {
  const { _ } = Cypress

  beforeEach(() => {
    cy.visit('/fixtures/get_by_text.html')
  })

  const ids = ($el: JQuery) => $el.toArray().map((el) => el.id)

  // the experimental driver's counterpart, which runs in the AUT
  const idsIn = (els: Element[]) => els.map((el) => el.id)

  context('matching', () => {
    it('finds an element by its whole text', () => {
      cy.getByText('Order summary').should('have.id', 'basic-heading')
    })

    it('trims the text and collapses whitespace before matching', () => {
      cy.getByText('Order placed').should('have.id', 'spaced')
    })

    it('needs the whole text, with the same case, by default', () => {
      cy.getByText('Order').should('not.exist')
      cy.getByText('order placed today').should('not.exist')
    })

    it('matches part of the text, ignoring case, with exact: false', () => {
      byDriver({
        legacy: () => {
          cy.get('#basic').getByText('order placed', { exact: false }).then(($el) => {
            expect(ids($el)).to.deep.eq(['spaced', 'case'])
          })
        },
        experimental: () => {
          cy.get('#basic').getByText('order placed', { exact: false }).evaluate(idsIn).should('deep.eq', ['spaced', 'case'])
        },
      })
    })

    it('tests a regular expression against the text', () => {
      cy.getByText(/placed today$/i).should('have.id', 'case')
    })

    it('ignores exact: false for a regular expression', () => {
      cy.getByText(/PLACED TODAY$/, { exact: false }).should('not.exist')
    })

    it('matches a number as text', () => {
      cy.getByText(42).should('have.id', 'number')
    })

    it('calls a function with the text and the element', () => {
      byDriver({
        legacy: () => {
          cy.getByText((text, element) => text === 'Order summary' && element?.tagName === 'H2').should('have.id', 'basic-heading')
        },
        experimental: () => {
          // the experimental driver matches in the AUT, which a function can't be sent to. If nothing
          // rejects it, the last command throws, which fails the fail handler's assertion.
          const matcher = cy.stub()

          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.getByText()` can\'t take a function argument when the experimental driver is enabled')
            expect(matcher).not.to.be.called
          })

          cy.getByText(matcher).then(() => {
            throw new Error('`cy.getByText()` took a function')
          })
        },
      })
    })

    it('matches only an element\'s own text, not its children\'s', () => {
      cy.getByText('Save').should('have.id', 'split-button')
      cy.getByText('draft').should('have.id', 'draft')
      cy.getByText('Save draft').should('not.exist')
    })

    it('matches a submit, button or reset input by its value', () => {
      byDriver({
        legacy: () => {
          cy.getByText('Submit order').then(($el) => {
            expect(ids($el)).to.deep.eq(['submit-input'])
          })
        },
        experimental: () => {
          cy.getByText('Submit order').evaluate(idsIn).should('deep.eq', ['submit-input'])
        },
      })
    })

    it('does not match text inside a script', () => {
      cy.getByText('window.scriptText = \'Script text\'', { exact: false }).should('not.exist')
    })

    it('does not match text inside a style in the body', () => {
      cy.get('#ignored style').should('have.text', '.style-text { color: rebeccapurple; }')
      cy.getByText('.style-text { color: rebeccapurple; }').should('not.exist')
    })

    it('matches elements that are not visible', () => {
      cy.getByText('Hidden text').should('have.id', 'hidden-text').and('not.be.visible')
    })

    it('yields every match, in document order', () => {
      byDriver({
        legacy: () => {
          cy.getByText('Total').then(($el) => {
            expect(ids($el)).to.deep.eq(['first-total', 'second-total'])
          })
        },
        experimental: () => {
          cy.getByText('Total').evaluate(idsIn).should('deep.eq', ['first-total', 'second-total'])
        },
      })
    })

    it('matches every element with a global regular expression', () => {
      cy.getByText(/Total/g).should('have.length', 2)
    })

    // A global or sticky regex starts each test where its last match ended, so
    // a match on one element would make the element right after it fail.
    it('matches adjacent elements with a global regular expression', () => {
      byDriver({
        legacy: () => {
          cy.get('#adjacent').getByText(/Refund/g).then(($el) => {
            expect(ids($el)).to.deep.eq(['first-refund', 'second-refund'])
          })
        },
        experimental: () => {
          cy.get('#adjacent').getByText(/Refund/g).evaluate(idsIn).should('deep.eq', ['first-refund', 'second-refund'])
        },
      })
    })

    it('matches adjacent elements with a sticky regular expression', () => {
      byDriver({
        legacy: () => {
          cy.get('#adjacent').getByText(/Refund/y).then(($el) => {
            expect(ids($el)).to.deep.eq(['first-refund', 'second-refund'])
          })
        },
        experimental: () => {
          cy.get('#adjacent').getByText(/Refund/y).evaluate(idsIn).should('deep.eq', ['first-refund', 'second-refund'])
        },
      })
    })
  })

  context('scope', () => {
    it('searches inside .within()', () => {
      cy.get('#nested').within(() => {
        cy.getByText('Total').should('have.id', 'second-total')
      })
    })

    it('searches a chained subject', () => {
      cy.get('#repeated').getByText('Total').should('have.length', 2)
    })

    it('does not match the subject itself', () => {
      cy.get('#first-total').getByText('Total').should('not.exist')
    })

    // the fixture's <title> is "Text", text that appears nowhere in its body
    it('searches the body when chained off the document', () => {
      cy.document().getByText('Text').should('not.exist')
      cy.document().getByText('Order summary').should('have.id', 'basic-heading')
    })

    it('searches the body inside .within() on the document', () => {
      cy.document().within(() => {
        cy.getByText('Text').should('not.exist')
        cy.getByText('Order summary').should('have.id', 'basic-heading')
      })
    })

    it('searches shadow roots with includeShadowDom', () => {
      cy.getByText('Shadow text').should('not.exist')
      cy.getByText('Shadow text', { includeShadowDom: true }).should('have.id', 'shadow-text')
      cy.get('#shadow-host').shadow().getByText('Shadow text').should('have.id', 'shadow-text')
    })
  })

  context('retries', () => {
    it('retries until an element appears', () => {
      cy.getByText('Add message').click()
      cy.getByText('Saved').should('have.id', 'message')
    })

    it('retries until the text changes', () => {
      byDriver({
        legacy: () => {
          cy.get('#number').then(($el) => {
            setTimeout(() => {
              $el.text('43')
            }, 100)
          })
        },
        experimental: () => {
          cy.get('#number').evaluate(([el]) => {
            setTimeout(() => {
              el.textContent = '43'
            }, 100)
          })
        },
      })

      cy.getByText('43').should('have.id', 'number')
    })
  })

  context('logging', () => {
    beforeEach(function () {
      this.logs = []

      cy.on('log:added', (attrs, log) => {
        if (attrs.name === 'getByText') {
          this.lastLog = log
          this.logs.push(log)
        }
      })
    })

    it('logs the text and options', function () {
      byDriver({
        legacy: () => {
          cy.getByText('order', { exact: false }).then(function ($el) {
            const { lastLog } = this

            expect(lastLog.get('message')).to.eq('order, {exact: false}')
            expect(lastLog.get('type')).to.eq('parent')
            expect(lastLog.get('$el').get(0)).to.eq($el.get(0))
          })
        },
        experimental: () => {
          cy.getByText('order', { exact: false }).then(function ($el) {
            const { lastLog } = this

            expect(lastLog.get('message')).to.eq('order, {exact: false}')
            expect(lastLog.get('type')).to.eq('parent')
            expect(_.isEqual(lastLog.remoteSubject, $el)).to.be.true
          })
        },
      })
    })

    it('logs as a child command when chained', function () {
      cy.get('#repeated').getByText('Total').then(function () {
        expect(this.lastLog.get('type')).to.eq('child')
      })
    })

    it('includes the query in the console props', function () {
      byDriver({
        legacy: () => {
          cy.get('#basic').getByText('Order summary').then(function ($el) {
            const consoleProps = this.lastLog.invoke('consoleProps')

            expect(consoleProps.name).to.eq('getByText')
            expect(consoleProps.props).to.deep.eq({
              Text: 'Order summary',
              'Applied To': cy.$$('#basic').get(0),
              Yielded: $el.get(0),
              Elements: 1,
            })
          })
        },
        experimental: () => {
          cy.get('#basic').getByText('Order summary').then(function () {
            const consoleProps = this.lastLog.invoke('consoleProps')

            expect(consoleProps.name).to.eq('getByText')
            expect(consoleProps.props).to.deep.eq({
              Text: 'Order summary',
              'Applied To': '<section#basic>',
              Yielded: '<h2#basic-heading>',
              Elements: 1,
            })
          })
        },
      })
    })
  })

  context('errors', {
    defaultCommandTimeout: 100,
  }, () => {
    const expectError = (message: string, done: Mocha.Done, check?: (err: Cypress.CypressError) => void) => {
      cy.on('fail', (err) => {
        expect(err.message).to.include(message)
        check?.(err)
        done()
      })
    }

    _.each([
      {
        title: 'throws when the text is not a matcher',
        args: [{}],
        message: '`cy.getByText()` requires the text to find as its first argument: a string, number, regular expression, or function. You passed: `{}`',
      },
      {
        title: 'throws when the text is blank',
        args: ['  '],
        message: '`cy.getByText()` requires the text to find as its first argument',
      },
      {
        title: 'throws when the options are not an object',
        args: ['Total', true],
        message: '`cy.getByText()` only accepts an options object as its second argument. You passed: `true`',
      },
      {
        title: 'throws when exact is not a boolean',
        args: ['Total', { exact: 'no' }],
        message: '`cy.getByText()` only accepts a `boolean` for its `exact` option. You passed: `no`',
      },
      {
        title: 'points to .filter() for the selector option',
        args: ['Total', { selector: 'p' }],
        message: '`cy.getByText()` does not accept the `selector` option. Instead of `selector`, use `.filter()` with that selector. It accepts: `exact`, `timeout`, `log`, `includeShadowDom`.',
      },
      {
        title: 'points to chaining for the container option',
        args: ['Total', { container: document.body }],
        message: 'Instead of `container`, use chaining off that element, as in `cy.get(selector).getByText(text)`, or `.within()`.',
      },
      {
        title: 'points to .not() for the ignore option',
        args: ['Total', { ignore: 'p' }],
        message: 'Instead of `ignore`, use `.not()` with that selector.',
      },
      {
        title: 'points to a regular expression for the normalizer option',
        args: ['Total', { normalizer: (text) => text }],
        message: 'Instead of `normalizer`, use a regular expression as the text, such as `/^order placed$/i`.',
      },
    ], ({ title, args, message }) => {
      it(title, (done) => {
        expectError(message, done)

        // @ts-expect-error the arguments are invalid on purpose
        cy.getByText(...args)
      })
    })

    it('describes what it looked for and where', (done) => {
      expectError('Expected to find an element with the text "Missing" within the element: <section#basic>, but never did.', done, (err) => {
        expect(err.docsUrl).to.eq('https://on.cypress.io/getbytext')
        expect(err.message).not.to.include('cy.contains()')
      })

      cy.get('#basic').getByText('Missing')
    })

    it('describes a partial match', (done) => {
      expectError('Expected to find an element whose text contains "missing", but never did.', done)

      cy.getByText('missing', { exact: false })
    })

    it('shows a regular expression as written', (done) => {
      expectError('Expected to find an element with text matching /missing/i, but never did.', done)

      cy.getByText(/missing/i)
    })

    it('points to cy.contains() when the text is split across elements', (done) => {
      expectError('Expected to find an element with the text "Save draft", but never did.', done, (err) => {
        expect(err.message).to.include('The text is on the page, but split across more than one element')
        expect(err.message).to.include('use `cy.contains()`')
      })

      cy.getByText('Save draft')
    })

    it('describes an element that was expected not to exist', (done) => {
      expectError('Expected not to find an element with the text "Order summary", but continuously found it.', done)

      cy.getByText('Order summary').should('not.exist')
    })

    it('fails when chained off a subject that is not an element', (done) => {
      expectError('`cy.getByText()` failed because it requires', done)

      cy.wrap('text').getByText('Total')
    })
  })
})
