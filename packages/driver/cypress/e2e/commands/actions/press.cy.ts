describe('src/cy/commands/actions/press', () => {
  // TODO: Webkit is not supported. https://github.com/cypress-io/cypress/issues/31054
  if (Cypress.isBrowser('webkit')) {
    return
  }

  beforeEach(() => {
    cy.visit('/fixtures/input_events.html')
  })

  it('fires the click event on the button when the named key for Space is sent', () => {
    cy.get('#button').focus()
    cy.get('#button').should('be.focused')
    cy.press(Cypress.Keyboard.Keys.SPACE)
    cy.get('#checkbox').should('be.checked')
  })

  it('fires the click event on the button when a space is sent', () => {
    cy.get('#button').focus()
    cy.get('#button').should('be.focused')
    cy.press(' ')
    cy.get('#checkbox').should('be.checked')
  })

  const testKeyDownUp = (key) => {
    it(`dispatches ${key} keypress to the AUT`, () => {
      cy.press(key)
      // spacebar is a special case - it's both a named key and a single character,
      // but when we dispatch the named key (via codepoint in bidi, via `Space` in CDP)
      // we get the space character, not the name of the key.
      cy.get('#keydown').should('have.value', key === 'Space' ? ' ' : key)
    })
  }

  Object.values(Cypress.Keyboard.Keys).forEach(testKeyDownUp)

  // sets truncated for speed

  // // Numbers
  ;['0', '1'].forEach(testKeyDownUp)

  ;[0, 1].forEach(testKeyDownUp)

  // // Letters
  ;['a', 'z'].forEach(testKeyDownUp)

  // // Special characters
  ;['!', ' ', '€', 'é'].forEach(testKeyDownUp)

  describe('native default actions of named keys', () => {
    const { Keys } = Cypress.Keyboard

    beforeEach(() => {
      cy.visit('/fixtures/press_default_actions.html')
    })

    const caret = (selector: string) => cy.get(selector).its('0.selectionStart')

    const typeIntoSearch = (...chars: string[]) => {
      cy.get('[data-cy="search"]').focus()
      chars.forEach((char) => cy.press(char))
    }

    const scrollTop = () => cy.get('[data-cy="scroller"]').its('0.scrollTop')

    const scrollToMiddle = () => {
      cy.get('[data-cy="scroller"]').scrollTo(0, 500)
      cy.get('[data-cy="scroller"]').focus()
    }

    it('submits the form when pressing Enter on the focused submit button', () => {
      cy.get('button[type="submit"]').focus()
      cy.press(Keys.ENTER)
      cy.get('[data-cy="success"]').should('be.visible')
    })

    it('submits the form when pressing Enter in a text input', () => {
      cy.get('[name="email"]').focus()
      cy.press(Keys.ENTER)
      cy.get('[data-cy="success"]').should('be.visible')
    })

    it('deletes the character before the caret with Backspace', () => {
      typeIntoSearch('a', 'b')
      cy.press(Keys.BACKSPACE)
      cy.get('[data-cy="search"]').should('have.value', 'a')
    })

    it('deletes the character after the caret with Delete', () => {
      typeIntoSearch('a', 'b')
      cy.press(Keys.LEFT)
      cy.press(Keys.LEFT)
      cy.press(Keys.DELETE)
      cy.get('[data-cy="search"]').should('have.value', 'b')
    })

    it('moves the caret with ArrowLeft and ArrowRight', () => {
      typeIntoSearch('a', 'b')
      cy.press(Keys.LEFT)
      caret('[data-cy="search"]').should('eq', 1)
      cy.press(Keys.RIGHT)
      caret('[data-cy="search"]').should('eq', 2)
    })

    it('moves the caret between lines with ArrowUp and ArrowDown', () => {
      const firstLineLength = 'Order #4821'.length

      cy.get('[data-cy="notes"]').focus()
      cy.get('[data-cy="notes"]').then(($el) => {
        const end = String($el.val()).length

        $el.prop({ selectionStart: end, selectionEnd: end })
      })

      cy.press(Keys.UP)
      caret('[data-cy="notes"]').should('be.at.most', firstLineLength)
      cy.press(Keys.DOWN)
      caret('[data-cy="notes"]').should('be.greaterThan', firstLineLength)
    })

    it('deletes and moves the caret with Backspace, Home, Delete and End', () => {
      // macOS binds Home and End to scrolling, so there they leave the caret
      // where it is and Delete has nothing after it to remove
      const homeAndEndMoveCaret = Cypress.platform !== 'darwin'

      typeIntoSearch('a', 'b')
      cy.press(Keys.BACKSPACE)
      cy.get('[data-cy="search"]').should('have.value', 'a')
      cy.press('b')
      cy.press(Keys.HOME)
      caret('[data-cy="search"]').should('eq', homeAndEndMoveCaret ? 0 : 2)
      cy.press(Keys.DELETE)
      cy.get('[data-cy="search"]').should('have.value', homeAndEndMoveCaret ? 'b' : 'ab')
      cy.press(Keys.END)
      caret('[data-cy="search"]').should('eq', homeAndEndMoveCaret ? 1 : 2)
    })

    it('scrolls a focused container with PageDown and PageUp', () => {
      scrollToMiddle()
      cy.press(Keys.PAGEDOWN)
      scrollTop().should('be.greaterThan', 500)
      cy.press(Keys.PAGEUP)
      scrollTop().should('be.lessThan', 550)
      cy.press(Keys.PAGEUP)
      scrollTop().should('be.lessThan', 450)
    })

    it('scrolls a focused container to its ends with End and Home', () => {
      scrollToMiddle()
      cy.press(Keys.END)
      scrollTop().should('be.greaterThan', 1800)
      cy.press(Keys.HOME)
      scrollTop().should('eq', 0)
    })

    it('moves a range input to its min and max with Home and End', () => {
      cy.get('[data-cy="volume"]').focus()
      cy.press(Keys.HOME)
      cy.get('[data-cy="volume"]').should('have.value', '0')
      cy.press(Keys.END)
      cy.get('[data-cy="volume"]').should('have.value', '10')
    })

    it('moves focus to the next element with Tab', () => {
      cy.get('[data-cy="volume"]').focus()
      cy.press(Keys.TAB)
      cy.get('[data-cy="toggle"]').should('be.focused')
    })

    it('clicks the focused button with Space', () => {
      cy.get('[data-cy="toggle"]').focus()
      cy.press(Keys.SPACE)
      cy.get('[data-cy="toggled"]').should('be.checked')
    })

    it('closes a modal dialog with Escape', () => {
      cy.document().then((doc) => doc.querySelector('dialog')?.showModal())
      cy.get('[data-cy="confirm"]').should('have.prop', 'open', true)
      cy.press(Keys.ESC)
      cy.get('[data-cy="confirm"]').should('have.prop', 'open', false)
    })

    // Browsers give Insert no default action, so the closest check is that
    // the keydown carries Insert's key code for the app to act on
    it('dispatches Insert with its key code', () => {
      cy.get('[data-cy="search"]').focus()
      cy.press(Keys.INSERT)
      cy.get('body').should('have.attr', 'data-last-key-code', '45')
    })
  })
})
