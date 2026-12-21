describe('src/cy/commands/querying/get_by_label_text', () => {
  const { _ } = Cypress

  beforeEach(() => {
    cy.visit('/fixtures/get_by_label_text.html')
  })

  const ids = ($el: JQuery) => $el.toArray().map((el) => el.id)

  context('label sources', () => {
    it('finds a control by a <label> whose for names its id', () => {
      cy.getByLabelText('Email').should('have.id', 'email')
    })

    it('finds a control inside a <label>', () => {
      cy.getByLabelText('Remember me').should('have.id', 'remember')
    })

    it('finds a control inside a <label> whose text is in a child element', () => {
      cy.getByLabelText('Username').should('have.id', 'username')
    })

    it('finds an element by the elements its aria-labelledby names', () => {
      cy.getByLabelText('Billing Name on card').should('have.id', 'billing-name')
    })

    it('finds an element by its aria-label', () => {
      cy.getByLabelText('Close dialog').should('have.id', 'close')
    })

    it('uses aria-labelledby in place of the element\'s <label>', () => {
      cy.getByLabelText('Search products').should('have.id', 'search')
      cy.getByLabelText('Find').should('not.exist')
    })

    it('falls back to the <label> when none of the aria-labelledby ids exist', () => {
      cy.getByLabelText('Coupon code').should('have.id', 'coupon')
    })

    it('finds the element an aria-labelledby outside the search scope points from', () => {
      cy.get('#shipping-form').getByLabelText('Shipping address').should('have.id', 'street')
    })

    it('keeps a non-breaking space inside an aria-labelledby id', () => {
      cy.getByLabelText('Gift card number').should('have.id', 'gift-card')
    })

    it('splits aria-labelledby ids on tabs and newlines', () => {
      cy.getByLabelText('Delivery instructions').should('have.id', 'delivery-notes')
    })

    it('reads a <select> an aria-labelledby names by its selected option\'s text, not its value', () => {
      cy.getByLabelText('United States').should('have.id', 'ship')
      cy.getByLabelText('us').should('not.exist')
    })

    it('reads a multiple <select> an aria-labelledby names by its selected options\' text joined with spaces', () => {
      cy.getByLabelText('Canada United States').should('have.id', 'route')
    })

    it('reads a <select> an aria-labelledby names by its selected option\'s label attribute over its text', () => {
      cy.getByLabelText('Japanese yen').should('have.id', 'convert')
      cy.getByLabelText('JPY').should('not.exist')
    })

    it('reads a <button> an aria-labelledby names by its text, not its value', () => {
      cy.getByLabelText('Save draft').should('have.id', 'draft-title')
      cy.getByLabelText('save-draft').should('not.exist')
    })

    it('reads an <option> an aria-labelledby names by its text, not its value', () => {
      cy.getByLabelText('New Zealand').should('have.id', 'postcode')
      cy.getByLabelText('nz').should('not.exist')
    })

    it('reads a <data> an aria-labelledby names by its text, not its value', () => {
      cy.getByLabelText('Extra large').should('have.id', 'size-notes')
      cy.getByLabelText('xl').should('not.exist')
    })

    it('reads a submit <input> an aria-labelledby names by its value', () => {
      cy.getByLabelText('Send message').should('have.id', 'send-notes')
    })

    it('reads a <textarea> an aria-labelledby names by its value', () => {
      cy.getByLabelText('Fragile items').should('have.id', 'packing-notes')
    })

    it('reads a cleared <textarea> an aria-labelledby names as empty, not by its default text', () => {
      cy.get('#note-label').clear()
      cy.getByLabelText('Fragile items').should('not.exist')
    })

    it('reads a <textarea> an aria-labelledby names by the value typed into it', () => {
      cy.get('#note-label').clear()
      cy.get('#note-label').type('Keep upright')
      cy.getByLabelText('Keep upright').should('have.id', 'packing-notes')
    })
  })

  context('matching', () => {
    it('trims the label and collapses whitespace before matching', () => {
      cy.getByLabelText('Company name').should('have.id', 'company')
    })

    it('leaves out the text of a control inside the label', () => {
      cy.getByLabelText('Country').should('have.id', 'country')
      cy.getByLabelText('Country United States').should('not.exist')
    })

    it('needs the whole label, with the same case, by default', () => {
      cy.getByLabelText('Mail').should('not.exist')
      cy.getByLabelText('email').should('not.exist')
    })

    it('matches part of the label, ignoring case, with exact: false', () => {
      cy.get('#associations').getByLabelText('NAME', { exact: false }).then(($el) => {
        expect(ids($el)).to.deep.eq(['billing-name', 'username'])
      })
    })

    it('tests a regular expression against the label', () => {
      cy.getByLabelText(/^remember/i).should('have.id', 'remember')
    })

    it('ignores exact: false for a regular expression', () => {
      cy.getByLabelText(/^EMAIL$/, { exact: false }).should('not.exist')
    })

    it('matches a number as the label', () => {
      cy.getByLabelText(101).should('have.id', 'room')
    })

    it('calls a function with the label and the element', () => {
      cy.getByLabelText((text, element) => text === 'Email' && element?.tagName === 'INPUT').should('have.id', 'email')
    })

    it('matches elements that are not visible', () => {
      cy.getByLabelText('Secret answer').should('have.id', 'secret').and('not.be.visible')
    })

    it('matches every label of an element joined, or any one of them', () => {
      cy.getByLabelText('Phone (mobile)').should('have.id', 'phone')
      cy.getByLabelText('Phone').should('have.id', 'phone')
      cy.getByLabelText('(mobile)').should('have.id', 'phone')
    })

    it('matches all but one of three or more labels', () => {
      cy.getByLabelText('Start date').should('have.id', 'start')
      cy.getByLabelText('Start (required)').should('have.id', 'start')
    })

    it('matches only the element a <label>\'s for names, not a control inside it', () => {
      cy.getByLabelText('Nickname').then(($el) => {
        expect(ids($el)).to.deep.eq(['nickname'])
      })
    })

    it('matches only the first control inside a <label>', () => {
      cy.getByLabelText('Bio').then(($el) => {
        expect(ids($el)).to.deep.eq(['bio-summary'])
      })
    })

    // A global or sticky regex's `test()` starts where its last match ended, so
    // after it matches one element it would fail on the next.
    it('matches adjacent elements with a global regular expression', () => {
      cy.getByLabelText(/Remove item/g).then(($el) => {
        expect(ids($el)).to.deep.eq(['remove-first', 'remove-second'])
      })
    })

    it('matches adjacent elements with a sticky regular expression', () => {
      cy.getByLabelText(/Remove item/y).then(($el) => {
        expect(ids($el)).to.deep.eq(['remove-first', 'remove-second'])
      })
    })
  })

  context('scope', () => {
    it('searches inside .within()', () => {
      cy.get('#several-labels').within(() => {
        cy.getByLabelText('Phone').should('have.id', 'phone')
        cy.getByLabelText('Email').should('not.exist')
      })
    })

    it('searches a chained subject', () => {
      cy.get('#associations').getByLabelText('Email').should('have.id', 'email')
      cy.get('#text').getByLabelText('Email').should('not.exist')
    })

    it('does not match the subject itself', () => {
      cy.get('#email').getByLabelText('Email').should('not.exist')
    })

    it('searches the body when chained off the document', () => {
      cy.document().getByLabelText('Email').should('have.id', 'email')
    })

    it('searches the body inside .within() on the document', () => {
      cy.document().within(() => {
        cy.getByLabelText('Email').should('have.id', 'email')
      })
    })

    it('searches shadow roots with includeShadowDom', () => {
      cy.getByLabelText('Shadow email').should('not.exist')
      cy.getByLabelText('Shadow email', { includeShadowDom: true }).should('have.id', 'shadow-email')
      cy.get('#shadow-host').shadow().getByLabelText('Shadow email').should('have.id', 'shadow-email')
    })

    it('looks up aria-labelledby ids in the element\'s shadow root', () => {
      cy.getByLabelText('Shadow phone', { includeShadowDom: true }).should('have.id', 'shadow-phone')
    })
  })

  context('retries', () => {
    it('retries until an element appears', () => {
      cy.get('#add-field').click()
      cy.getByLabelText('Promo code').should('have.id', 'promo')
    })

    it('retries until the label changes', () => {
      cy.get('label[for=email]').then(($el) => {
        setTimeout(() => {
          $el.text('Work email')
        }, 100)
      })

      cy.getByLabelText('Work email').should('have.id', 'email')
    })
  })

  context('logging', () => {
    beforeEach(function () {
      this.logs = []

      cy.on('log:added', (attrs, log) => {
        if (attrs.name === 'getByLabelText') {
          this.lastLog = log
          this.logs.push(log)
        }
      })
    })

    it('logs the label text and options', function () {
      cy.getByLabelText('email', { exact: false }).then(function ($el) {
        const { lastLog } = this

        expect(lastLog.get('message')).to.eq('email, {exact: false}')
        expect(lastLog.get('type')).to.eq('parent')
        expect(lastLog.get('$el').get(0)).to.eq($el.get(0))
      })
    })

    it('logs as a child command when chained', function () {
      cy.get('#associations').getByLabelText('Email').then(function () {
        expect(this.lastLog.get('type')).to.eq('child')
      })
    })

    it('includes the query in the console props', function () {
      cy.get('#associations').getByLabelText('Email').then(function ($el) {
        const consoleProps = this.lastLog.invoke('consoleProps')

        expect(consoleProps.name).to.eq('getByLabelText')
        expect(consoleProps.props).to.deep.eq({
          'Label Text': 'Email',
          'Applied To': cy.$$('#associations').get(0),
          Yielded: $el.get(0),
          Elements: 1,
        })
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
        title: 'throws when the label text is not a matcher',
        args: [{}],
        message: '`cy.getByLabelText()` requires the label text to find as its first argument: a string, number, regular expression, or function. You passed: `{}`',
      },
      {
        title: 'throws when the label text is blank',
        args: ['  '],
        message: '`cy.getByLabelText()` requires the label text to find as its first argument',
      },
      {
        title: 'throws when the options are not an object',
        args: ['Email', true],
        message: '`cy.getByLabelText()` only accepts an options object as its second argument. You passed: `true`',
      },
      {
        title: 'throws when exact is not a boolean',
        args: ['Email', { exact: 'no' }],
        message: '`cy.getByLabelText()` only accepts a `boolean` for its `exact` option. You passed: `no`',
      },
      {
        title: 'points to .filter() for the selector option',
        args: ['Email', { selector: 'input' }],
        message: '`cy.getByLabelText()` does not accept the `selector` option. Instead of `selector`, use `.filter()` with that selector. It accepts: `exact`, `timeout`, `log`, `includeShadowDom`.',
      },
      {
        title: 'points to chaining for the container option',
        args: ['Email', { container: document.body }],
        message: 'Instead of `container`, use chaining off that element, as in `cy.get(selector).getByLabelText(text)`, or `.within()`.',
      },
      {
        title: 'points to a regular expression for the normalizer option',
        args: ['Email', { normalizer: (text) => text }],
        message: 'Instead of `normalizer`, use a regular expression as the label text, such as `/^full name$/i`.',
      },
    ], ({ title, args, message }) => {
      it(title, (done) => {
        expectError(message, done)

        // @ts-expect-error the arguments are invalid on purpose
        cy.getByLabelText(...args)
      })
    })

    it('describes what it looked for and where', (done) => {
      expectError('Expected to find an element with the label "Missing" within the element: <section#associations>, but never did.', done, (err) => {
        expect(err.docsUrl).to.eq('https://on.cypress.io/getbylabeltext')
        expect(err.message).not.to.include('A label with this text was found')
      })

      cy.get('#associations').getByLabelText('Missing')
    })

    it('describes a partial match', (done) => {
      expectError('Expected to find an element with a label containing "missing", but never did.', done)

      cy.getByLabelText('missing', { exact: false })
    })

    it('shows a regular expression as written', (done) => {
      expectError('Expected to find an element with a label matching /missing/i, but never did.', done)

      cy.getByLabelText(/missing/i)
    })

    it('says when the label points at an element that can\'t be labelled', (done) => {
      expectError('Expected to find an element with the label "Photos", but never did.', done, (err) => {
        expect(err.message).to.include('A label with this text was found, but its `for` attribute points at a `<section>`, which a label can\'t label.')
        expect(err.message).to.include('Only `<button>`, `<input>`, `<meter>`, `<output>`, `<progress>`, `<select>`, and `<textarea>` elements can have a label.')
        expect(err.message).to.include('give it an `aria-label` or `aria-labelledby` attribute instead')
      })

      cy.getByLabelText('Photos')
    })

    it('says when the label points at a hidden input', (done) => {
      expectError('Expected to find an element with the label "Billing region", but never did.', done, (err) => {
        expect(err.message).to.include('A label with this text was found, but its `for` attribute points at an `<input type="hidden">`, which a label can\'t label')
        expect(err.message).to.include('give it an `aria-labelledby` attribute with the label\'s `id`')
        expect(err.message).to.include('HTML lets a label label every `<input>` type except `hidden`.')
        expect(err.message).not.to.include('shown on the page')
        expect(err.message).not.to.include('points at a `<input>`')
      })

      cy.getByLabelText('Billing region')
    })

    it('says when the label isn\'t tied to a control', (done) => {
      expectError('Expected to find an element with the label "Delivery notes", but never did.', done, (err) => {
        expect(err.message).to.include('A label with this text was found, but it isn\'t tied to a form control.')
      })

      cy.getByLabelText('Delivery notes')
    })

    it('describes an element that was expected not to exist', (done) => {
      expectError('Expected not to find an element with the label "Email", but continuously found it.', done)

      cy.getByLabelText('Email').should('not.exist')
    })

    it('fails when chained off a subject that is not an element', (done) => {
      expectError('`cy.getByLabelText()` failed because it requires', done)

      cy.wrap('text').getByLabelText('Email')
    })
  })
})
