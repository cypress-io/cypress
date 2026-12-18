import {
  attachKeyListeners,
  attachListeners,
  shouldBeCalledOnce,
  shouldNotBeCalled,
  trimInnerText,
} from '../../../support/utils'
import { byDriver } from '../../../support/driver'

const { _ } = Cypress

// `.invoke('val' | 'text' | 'html', value)` calls jQuery, which the experimental driver doesn't have,
// so its bodies set the element's own property in the AUT
const setProp = (selector: string, prop: 'value' | 'textContent' | 'innerHTML', value: string) => {
  cy.get(selector).evaluate({ args: { prop, value } }, (els: HTMLElement[], { prop, value }: { prop: string, value: string }) => {
    els.forEach((el) => {
      el[prop] = value
    })
  })
}

// Calls preventDefault() on `event` in the AUT, for every key, or only when the event's keyCode is `keyCode`
const preventDefaultOn = (selector: string, event: string, keyCode?: number) => {
  cy.get(selector).evaluate({ args: { event, keyCode: keyCode ?? null } }, (els: HTMLElement[], { event, keyCode }: { event: string, keyCode: number | null }) => {
    els.forEach((el) => {
      el.addEventListener(event, (e) => {
        if (keyCode === null || (e as KeyboardEvent).keyCode === keyCode) {
          e.preventDefault()
        }
      })
    })
  })
}

describe('src/cy/commands/actions/type - #type special chars', () => {
  before(function () {
    byDriver({
      legacy: () => {
        cy
        .visit('/fixtures/dom.html')
        .then(function () {
          const el = cy.$$('[contenteditable]:first').get(0)

          // by default... the last new line by itself
          // will only ever count as a single new line...
          // but new lines above it will count as 2 new lines...
          // so by adding "3" new lines, the last counts as 1
          // and the first 2 count as 2...
          el.innerHTML = '<div><br></div>'.repeat(3)

          // browsers changed their implementation
          // of the number of newlines that <div><br></div>
          // create. newer versions of chrome set 2 new lines
          // per set - whereas older ones create only 1 new line.
          // so we grab the current sets for the assertion later
          // so this test is browser version agnostic
          const newLines = el.innerText

          // disregard the last new line, and divide by 2...
          // this tells us how many multiples of new lines
          // the browser inserts for new lines other than
          // the last new line
          this.multiplierNumNewLines = (newLines.length - 1) / 2
        })
      },
      experimental: () => {
        cy.visit('/fixtures/dom.html')
        cy.get('[contenteditable]:first').evaluate(([el]: HTMLElement[]) => {
          el.innerHTML = '<div><br></div>'.repeat(3)

          return (el.innerText.length - 1) / 2
        }).then((multiplierNumNewLines) => {
          this.multiplierNumNewLines = multiplierNumNewLines
        })
      },
    })
  })

  beforeEach(() => {
    cy.visit('/fixtures/dom.html')
  })

  // https://github.com/cypress-io/cypress/issues/5502
  describe('moves the cursor from in-between to the start or the end', () => {
    it('input', () => {
      cy.get('input:first')
      .type('123{moveToStart}456{moveToEnd}789')
      .should('have.value', '456123789')
    })

    describe('contenteditable', () => {
      it('basic tests', () => {
        byDriver({
          legacy: () => {
            cy.get('[contenteditable]:first')
            .type('123{enter}456{enter}789{enter}abc{moveToStart}def{moveToEnd}ghi')
            .then(($div) => {
              expect($div.get(0).innerText.trim()).to.eql('def123\n456\n789\nabcghi')
            })
          },
          experimental: () => {
            cy.get('[contenteditable]:first')
            .type('123{enter}456{enter}789{enter}abc{moveToStart}def{moveToEnd}ghi')
            .its('innerText')
            .should((text) => {
              expect(text.trim()).to.eql('def123\n456\n789\nabcghi')
            })
          },
        })
      })

      it('bare text in front and back of an element', () => {
        byDriver({
          legacy: () => {
            cy.get('[contenteditable]:first')
            .invoke('html', '123<div>456</div>789')
            .type('abc{moveToStart}def{moveToEnd}ghi')
            .then(($div) => {
              const div = $div[0] as unknown as HTMLElement

              expect(div.innerText.trim()).to.eql('def123\n456\n789abcghi')
            })
          },
          experimental: () => {
            setProp('[contenteditable]:first', 'innerHTML', '123<div>456</div>789')
            cy.get('[contenteditable]:first')
            .type('abc{moveToStart}def{moveToEnd}ghi')
            .its('innerText')
            .should((text) => {
              expect(text.trim()).to.eql('def123\n456\n789abcghi')
            })
          },
        })
      })
    })

    it('textarea', () => {
      cy.get('textarea:first')
      .type('123{enter}456{enter}789{enter}abc{moveToStart}def{moveToEnd}ghi')
      .should('have.value', 'def123\n456\n789\nabcghi')
    })
  })

  context('parseSpecialCharSequences: false', () => {
    it('types special character sequences literally', () => {
      byDriver({
        legacy: () => {
          cy.get(':text:first').invoke('val', 'foo')
          .type('{{}{backspace}', { parseSpecialCharSequences: false }).then(($input) => {
            expect($input).to.have.value('foo{{}{backspace}')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'foo')
          cy.get(':text:first')
          .type('{{}{backspace}', { parseSpecialCharSequences: false })
          .should('have.value', 'foo{{}{backspace}')
        },
      })
    })
  })

  context('{{}', () => {
    // TODO: fix flaky test https://github.com/cypress-io/cypress/issues/23160
    it('sets which and keyCode to 219', { retries: 15 }, (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keydown', (e) => {
            expect(e.which).to.eq(219)
            expect(e.keyCode).to.eq(219)

            done()
          })

          cy.get(':text:first').invoke('val', 'ab').type('{{}')
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{{}')

          cy.get('@input:keydown').should('be.calledWithMatch', { which: 219, keyCode: 219 })
          cy.then(() => done())
        },
      })
    })

    it('fires keypress event with 123 charCode', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keypress', (e) => {
            expect(e.charCode).to.eq(123)
            expect(e.which).to.eq(123)
            expect(e.keyCode).to.eq(123)

            done()
          })

          cy.get(':text:first').invoke('val', 'ab').type('{{}')
          .then(() => {
            done(new Error('keypress event did not fire as expected'))
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{{}')

          cy.get('@input:keypress').should('be.calledWithMatch', { charCode: 123, which: 123, keyCode: 123 })
          cy.then(() => done())
        },
      })
    })

    it('fires textInput event with e.data', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('textInput', (e) => {
            if (Cypress.isBrowser('webkit')) {
              // For WebKit, the simulated textInput event is not
              // emitted with the char data to prevent double entry.
              // @ts-expect-error - TODO: Figure out why data is not on this jQuery event
              expect(e.originalEvent.data).to.eq('')
            } else {
              // @ts-expect-error - TODO: Figure out why data is not on this jQuery event
              expect(e.originalEvent.data).to.eq('{')
            }

            done()
          })

          cy.get(':text:first').invoke('val', 'ab').type('{{}')
          .then(() => {
            done(new Error('textInput event did not fire as expected'))
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{{}')

          // WebKit's simulated textInput event carries no data, so the character isn't entered twice
          cy.get('@input:textInput').should('be.calledWithMatch', { data: Cypress.isBrowser('webkit') ? '' : '{' })
          cy.then(() => done())
        },
      })
    })

    it('fires input event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('input', (e) => {
            done()
          })

          cy.get(':text:first').invoke('val', 'ab').type('{{}')
          .then(() => {
            done(new Error('input event did not fire'))
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{{}')

          cy.get('@input:input').should('be.called')
          cy.then(() => done())
        },
      })
    })

    it('can prevent default character insertion', () => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keydown', (e) => {
            if (e.keyCode === 219) {
              e.preventDefault()
            }
          })

          cy.get(':text:first').invoke('val', 'foo').type('{{}').then(($input) => {
            expect($input).to.have.value('foo')
          })
        },
        experimental: () => {
          preventDefaultOn(':text:first', 'keydown', 219)
          setProp(':text:first', 'value', 'foo')
          cy.get(':text:first').type('{{}').should('have.value', 'foo')
        },
      })
    })
  })

  context('{esc}', () => {
    it('sets which and keyCode to 27 and does not fire keypress events', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keypress', () => {
            done('should not have received keypress')
          })

          cy.$$(':text:first').on('keydown', (e) => {
            expect(e.which).to.eq(27)
            expect(e.keyCode).to.eq(27)
            expect(e.key).to.eq('Escape')

            done()
          })

          cy.get(':text:first').invoke('val', 'ab').type('{esc}')
          .then(() => {
            done(new Error('events did not fire as expected'))
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{esc}')

          cy.get('@input:keydown').should('be.calledWithMatch', { which: 27, keyCode: 27, key: 'Escape' })
          cy.get('@input:keypress').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire textInput event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('textInput', (e) => {
            done(new Error('textInput should not have fired'))
          })

          cy.get(':text:first').invoke('val', 'ab').type('{esc}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{esc}')

          cy.get('@input:keydown').should('be.called')
          cy.get('@input:textInput').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire input event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('input', (e) => {
            done(new Error('input should not have fired'))
          })

          cy.get(':text:first').invoke('val', 'ab').type('{esc}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{esc}')

          cy.get('@input:keydown').should('be.called')
          cy.get('@input:input').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('can prevent default esc movement', () => {
      byDriver({
        legacy: () => {
          let didPreventDefault = false

          cy.$$(':text:first').on('keydown', (e) => {
            if (e.keyCode === 27) {
              e.preventDefault()
              didPreventDefault = true
            }
          })

          cy.get(':text:first').invoke('val', 'foo').type('d{esc}').then(($input) => {
            expect($input).to.have.value('food')
            expect(didPreventDefault).to.be.true
          })
        },
        experimental: () => {
          preventDefaultOn(':text:first', 'keydown', 27)
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'foo')
          cy.get(':text:first').type('d{esc}').should('have.value', 'food')

          cy.get('@input:keydown').should('be.calledWithMatch', { keyCode: 27, defaultPrevented: true })
        },
      })
    })
  })

  context('{backspace}', () => {
    it('backspaces character to the left', () => {
      byDriver({
        legacy: () => {
          cy.get(':text:first').invoke('val', 'bar').type('{leftarrow}{backspace}u').then(($input) => {
            expect($input).to.have.value('bur')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').type('{leftarrow}{backspace}u').should('have.value', 'bur')
        },
      })
    })

    it('can delete all with {selectall}{backspace} in non-selectionrange element', () => {
      byDriver({
        legacy: () => {
          cy.get('input[type=email]:first')
          .should(($el) => $el.val('sdfsdf'))
          .type('{selectall}{backspace}')
          .should('have.value', '')
        },
        experimental: () => {
          setProp('input[type=email]:first', 'value', 'sdfsdf')
          cy.get('input[type=email]:first')
          .type('{selectall}{backspace}')
          .should('have.value', '')
        },
      })
    })

    it('can backspace a selection range of characters', () => {
      byDriver({
        legacy: () => {
          // select the 'ar' characters
          cy
          .get(':text:first').invoke('val', 'bar')
          .focus()
          .should(($input) => {
            const input = $input?.[0] as HTMLInputElement

            input.setSelectionRange(1, 3)
          })
          .type('{backspace}')
          .should('have.value', 'b')
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').focus()
          cy.get(':text:first').invoke('setSelectionRange', 1, 3)
          cy.get(':text:first').type('{backspace}').should('have.value', 'b')
        },
      })
    })

    // TODO: fix flaky test https://github.com/cypress-io/cypress/issues/23160
    it('sets which and keyCode to 8 and does not fire keypress events', { retries: 15 }, (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keypress', () => {
            done('should not have received keypress')
          })

          cy.$$(':text:first').on('keydown', _.after(2, (e) => {
            expect(e.which).to.eq(8)
            expect(e.keyCode).to.eq(8)
            expect(e.key).to.eq('Backspace')

            done()
          }))

          cy.get(':text:first').invoke('val', 'ab').type('{leftarrow}{backspace}')
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{leftarrow}{backspace}')

          cy.get('@input:keydown').should('be.calledTwice').and('be.calledWithMatch', { which: 8, keyCode: 8, key: 'Backspace' })
          cy.get('@input:keypress').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    // TODO: fix flaky test https://github.com/cypress-io/cypress/issues/23160
    it('does not fire textInput event', { retries: 15 }, (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('textInput', (e) => {
            done(new Error('textInput should not have fired'))
          })

          cy.get(':text:first').invoke('val', 'ab').type('{backspace}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{backspace}')

          cy.get('@input:keydown').should('be.called')
          cy.get('@input:textInput').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    // TODO: fix flaky test https://github.com/cypress-io/cypress/issues/23160
    it('can prevent default backspace movement', { retries: 15 }, (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keydown', (e) => {
            if (e.keyCode === 8) {
              e.preventDefault()
            }
          })

          cy.get(':text:first').invoke('val', 'foo').type('{leftarrow}{backspace}').then(($input) => {
            expect($input).to.have.value('foo')

            done()
          })
        },
        experimental: () => {
          preventDefaultOn(':text:first', 'keydown', 8)
          setProp(':text:first', 'value', 'foo')
          cy.get(':text:first').type('{leftarrow}{backspace}').should('have.value', 'foo')

          cy.then(() => done())
        },
      })
    })

    it('correct events in input', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$(':text:first')

          attachKeyListeners({ input })

          cy.get(':text:first').invoke('val', 'ab')
          .focus()
          .type('{backspace}')
          .should('have.value', 'a')
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')

          cy.get(':text:first')
          .focus()
          .type('{backspace}')
          .should('have.value', 'a')
        },
      })

      cy.getAll('input', 'keydown input keyup').each(shouldBeCalledOnce)
      cy.getAll('input', 'keypress textInput').each(shouldNotBeCalled)
    })

    it('correct events in input with selection', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$(':text:first')

          attachKeyListeners({ input })

          cy.get(':text:first').invoke('val', 'ab')
          .focus()
          .type('{selectall}{backspace}')
          .should('have.value', '')
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')

          cy.get(':text:first')
          .focus()
          .type('{selectall}{backspace}')
          .should('have.value', '')
        },
      })

      cy.getAll('input', 'keydown input keyup').each(shouldBeCalledOnce)
      cy.getAll('input', 'keypress textInput').each(shouldNotBeCalled)
    })

    it('correct events in input when noop', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$(':text:first')

          attachKeyListeners({ input })

          cy.get(':text:first').invoke('val', 'ab')
          .focus()
          .then(($input) => $input?.[0].setSelectionRange(0, 0))
          .type('{backspace}')
          .should('have.value', 'ab')
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')

          cy.get(':text:first').focus()
          cy.get(':text:first').invoke('setSelectionRange', 0, 0)
          cy.get(':text:first').type('{backspace}').should('have.value', 'ab')
        },
      })

      cy.getAll('input', 'keydown keyup').each(shouldBeCalledOnce)
      cy.getAll('input', 'keypress textInput input').each(shouldNotBeCalled)
    })

    it('correct events in textarea', () => {
      byDriver({
        legacy: () => {
          const textarea = cy.$$('textarea:first')

          attachKeyListeners({ textarea })

          cy.get('textarea:first').invoke('val', 'ab')
          .focus()
          .type('{backspace}')
          .should('have.value', 'a')
        },
        experimental: () => {
          attachKeyListeners({ textarea: 'textarea:first' })
          setProp('textarea:first', 'value', 'ab')

          cy.get('textarea:first')
          .focus()
          .type('{backspace}')
          .should('have.value', 'a')
        },
      })

      cy.getAll('textarea', 'keydown input keyup').each(shouldBeCalledOnce)
      cy.getAll('textarea', 'keypress textInput').each(shouldNotBeCalled)
    })

    it('correct events in textarea with selection', () => {
      byDriver({
        legacy: () => {
          const textarea = cy.$$('textarea:first')

          attachKeyListeners({ textarea })

          cy.get('textarea:first').invoke('val', 'ab')
          .focus()
          .type('{selectall}{backspace}')
          .should('have.value', '')
        },
        experimental: () => {
          attachKeyListeners({ textarea: 'textarea:first' })
          setProp('textarea:first', 'value', 'ab')

          cy.get('textarea:first')
          .focus()
          .type('{selectall}{backspace}')
          .should('have.value', '')
        },
      })

      cy.getAll('textarea', 'keydown input keyup').each(shouldBeCalledOnce)
      cy.getAll('textarea', 'keypress textInput').each(shouldNotBeCalled)
    })

    it('correct events in textarea when noop', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$('textarea:first')

          attachKeyListeners({ input })

          cy.get('textarea:first').invoke('val', 'ab')
          .focus()
          .then(($textarea) => $textarea?.[0].setSelectionRange(0, 0))
          .type('{backspace}')
          .should('have.value', 'ab')
        },
        experimental: () => {
          attachKeyListeners({ input: 'textarea:first' })
          setProp('textarea:first', 'value', 'ab')

          cy.get('textarea:first').focus()
          cy.get('textarea:first').invoke('setSelectionRange', 0, 0)
          cy.get('textarea:first').type('{backspace}').should('have.value', 'ab')
        },
      })

      cy.getAll('input', 'keydown keyup').each(shouldBeCalledOnce)
      cy.getAll('input', 'keypress textInput input').each(shouldNotBeCalled)
    })

    it('correct events in contenteditable', () => {
      byDriver({
        legacy: () => {
          const ce = cy.$$('[contenteditable]:first')

          attachKeyListeners({ ce })

          cy.get('[contenteditable]:first').invoke('text', 'ab')
          .scrollIntoView()
          .type('{backspace}')
          .should('have.text', 'a')
        },
        experimental: () => {
          attachKeyListeners({ ce: '[contenteditable]:first' })
          setProp('[contenteditable]:first', 'textContent', 'ab')

          cy.get('[contenteditable]:first')
          .scrollIntoView()
          .type('{backspace}')
          .should('have.text', 'a')
        },
      })

      cy.getAll('ce', 'keydown input keyup').each(shouldBeCalledOnce)
      cy.getAll('ce', 'keypress textInput').each(shouldNotBeCalled)
    })

    it('correct events in contenteditable with selection', () => {
      byDriver({
        legacy: () => {
          const ce = cy.$$('[contenteditable]:first')

          attachKeyListeners({ ce })

          cy.get('[contenteditable]:first').invoke('text', 'ab')
          .scrollIntoView()
          .type('{moveToEnd}')
          .then(($el) => {
            const el = $el[0] as unknown as HTMLElement

            el.ownerDocument.getSelection()?.modify('extend', 'backward', 'character')
          })
          .type('{backspace}')
          .should('have.text', 'a')
        },
        experimental: () => {
          attachKeyListeners({ ce: '[contenteditable]:first' })
          setProp('[contenteditable]:first', 'textContent', 'ab')

          cy.get('[contenteditable]:first').scrollIntoView().type('{moveToEnd}')
          cy.get('[contenteditable]:first').evaluate(([el]: HTMLElement[]) => {
            const selection = el.ownerDocument.getSelection()

            if (selection) {
              selection.modify('extend', 'backward', 'character')
            }
          })

          cy.get('[contenteditable]:first').type('{backspace}').should('have.text', 'a')
        },
      })

      cy.getAll('ce', 'keydown input keyup').each(shouldBeCalledOnce)
      cy.getAll('ce', 'keypress textInput').each(shouldNotBeCalled)
    })

    it('correct events in contenteditable when noop', () => {
      byDriver({
        legacy: () => {
          const ce = cy.$$('[contenteditable]:first')

          attachKeyListeners({ ce })

          cy.get('[contenteditable]:first').invoke('text', 'ab')
          .focus()
          .type('{backspace}')
          .should('have.text', 'ab')
        },
        experimental: () => {
          attachKeyListeners({ ce: '[contenteditable]:first' })
          setProp('[contenteditable]:first', 'textContent', 'ab')

          cy.get('[contenteditable]:first')
          .focus()
          .type('{backspace}')
          .should('have.text', 'ab')
        },
      })

      cy.getAll('ce', 'keydown keyup').each(shouldBeCalledOnce)
      cy.getAll('ce', 'keypress textInput input').each(shouldNotBeCalled)
    })
  })

  context('{del}', () => {
    it('deletes character to the right', () => {
      byDriver({
        legacy: () => {
          cy.get(':text:first').invoke('val', 'bar').type('{leftarrow}{del}').then(($input) => {
            expect($input).to.have.value('ba')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').type('{leftarrow}{del}').should('have.value', 'ba')
        },
      })
    })

    it('can delete a selection range of characters', () => {
      byDriver({
        legacy: () => {
          // select the 'ar' characters
          cy
          .get(':text:first').invoke('val', 'bar').focus().then(($input) => {
            const input = $input?.[0] as HTMLInputElement

            input.setSelectionRange(1, 3)
          }).get(':text:first').type('{del}').then(($input) => {
            expect($input).to.have.value('b')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').focus()
          cy.get(':text:first').invoke('setSelectionRange', 1, 3)
          cy.get(':text:first').type('{del}').should('have.value', 'b')
        },
      })
    })

    it('sets which and keyCode to 46 and does not fire keypress events', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keypress', () => {
            done('should not have received keypress')
          })

          cy.$$(':text:first').on('keydown', _.after(2, (e) => {
            expect(e.which).to.eq(46)
            expect(e.keyCode).to.eq(46)
            expect(e.key).to.eq('Delete')

            done()
          }))

          cy.get(':text:first').invoke('val', 'ab').type('{leftarrow}{del}')
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{leftarrow}{del}')

          cy.get('@input:keydown').should('be.calledTwice').and('be.calledWithMatch', { which: 46, keyCode: 46, key: 'Delete' })
          cy.get('@input:keypress').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('correct events in input', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$(':text:first')

          attachKeyListeners({ input })

          cy.get(':text:first').invoke('val', 'ab')
          .focus()
          .then(($input) => $input?.[0].setSelectionRange(0, 0))
          .type('{del}')
          .should('have.value', 'b')
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')

          cy.get(':text:first').focus()
          cy.get(':text:first').invoke('setSelectionRange', 0, 0)
          cy.get(':text:first').type('{del}').should('have.value', 'b')
        },
      })

      cy.getAll('input', 'keydown input keyup').each(shouldBeCalledOnce)
      cy.getAll('input', 'keypress textInput').each(shouldNotBeCalled)
    })

    it('correct events in input with selection', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$(':text:first')

          attachKeyListeners({ input })

          cy.get(':text:first').invoke('val', 'ab')

          .then(($input) => $input?.[0].setSelectionRange(0, 0))
          .focus()
          .type('{selectall}{del}')
          .should('have.value', '')
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')

          cy.get(':text:first').invoke('setSelectionRange', 0, 0)
          cy.get(':text:first').focus().type('{selectall}{del}').should('have.value', '')
        },
      })

      cy.getAll('input', 'keydown input keyup').each(shouldBeCalledOnce)
      cy.getAll('input', 'keypress textInput').each(shouldNotBeCalled)
    })

    it('correct events in input when noop', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$(':text:first')

          attachKeyListeners({ input })

          cy.get(':text:first').invoke('val', 'ab')
          .focus()
          .type('{del}')
          .should('have.value', 'ab')
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')

          cy.get(':text:first')
          .focus()
          .type('{del}')
          .should('have.value', 'ab')
        },
      })

      cy.getAll('input', 'keydown keyup').each(shouldBeCalledOnce)
      cy.getAll('input', 'keypress textInput input').each(shouldNotBeCalled)
    })

    it('correct events in textarea', () => {
      byDriver({
        legacy: () => {
          const textarea = cy.$$('textarea:first')

          attachKeyListeners({ textarea })

          cy.get('textarea:first').invoke('val', 'ab')
          .focus()
          .then(($textarea) => $textarea?.[0].setSelectionRange(0, 0))
          .type('{del}')
          .should('have.value', 'b')
        },
        experimental: () => {
          attachKeyListeners({ textarea: 'textarea:first' })
          setProp('textarea:first', 'value', 'ab')

          cy.get('textarea:first').focus()
          cy.get('textarea:first').invoke('setSelectionRange', 0, 0)
          cy.get('textarea:first').type('{del}').should('have.value', 'b')
        },
      })

      cy.getAll('textarea', 'keydown input keyup').each(shouldBeCalledOnce)
      cy.getAll('textarea', 'keypress textInput').each(shouldNotBeCalled)
    })

    it('correct events in textarea with selection', () => {
      byDriver({
        legacy: () => {
          const textarea = cy.$$('textarea:first')

          attachKeyListeners({ textarea })

          cy.get('textarea:first').invoke('val', 'ab')
          .then(($textarea) => $textarea?.[0].setSelectionRange(0, 0))
          .focus()
          .type('{selectall}{del}')
          .should('have.value', '')
        },
        experimental: () => {
          attachKeyListeners({ textarea: 'textarea:first' })
          setProp('textarea:first', 'value', 'ab')

          cy.get('textarea:first').invoke('setSelectionRange', 0, 0)
          cy.get('textarea:first').focus().type('{selectall}{del}').should('have.value', '')
        },
      })

      cy.getAll('textarea', 'keydown input keyup').each(shouldBeCalledOnce)
      cy.getAll('textarea', 'keypress textInput').each(shouldNotBeCalled)
    })

    it('correct events in textarea when noop', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$('textarea:first')

          attachKeyListeners({ input })

          cy.get('textarea:first').invoke('val', 'ab')
          .scrollIntoView()
          .type('{del}')
          .should('have.value', 'ab')
        },
        experimental: () => {
          attachKeyListeners({ input: 'textarea:first' })
          setProp('textarea:first', 'value', 'ab')

          cy.get('textarea:first')
          .scrollIntoView()
          .type('{del}')
          .should('have.value', 'ab')
        },
      })

      cy.getAll('input', 'keydown keyup').each(shouldBeCalledOnce)
      cy.getAll('input', 'keypress textInput input').each(shouldNotBeCalled)
    })

    it('correct events in contenteditable', () => {
      byDriver({
        legacy: () => {
          const ce = cy.$$('[contenteditable]:first')

          attachKeyListeners({ ce })

          cy.get('[contenteditable]:first').invoke('text', 'ab')
          .focus()
          .type('{del}')
          .should('have.text', 'b')
        },
        experimental: () => {
          attachKeyListeners({ ce: '[contenteditable]:first' })
          setProp('[contenteditable]:first', 'textContent', 'ab')

          cy.get('[contenteditable]:first')
          .focus()
          .type('{del}')
          .should('have.text', 'b')
        },
      })

      cy.getAll('ce', 'keydown input keyup').each(shouldBeCalledOnce)
      cy.getAll('ce', 'keypress textInput').each(shouldNotBeCalled)
    })

    it('correct events in contenteditable with selection', () => {
      byDriver({
        legacy: () => {
          const ce = cy.$$('[contenteditable]:first')

          attachKeyListeners({ ce })

          cy.get('[contenteditable]:first').invoke('text', 'ab')
          .type('{moveToStart}')
          .then(($el) => {
            const el = $el[0] as unknown as HTMLInputElement

            el.ownerDocument.getSelection()?.modify('extend', 'forward', 'character')
          })
          .type('{del}')
          .should('have.text', 'b')
        },
        experimental: () => {
          attachKeyListeners({ ce: '[contenteditable]:first' })
          setProp('[contenteditable]:first', 'textContent', 'ab')

          cy.get('[contenteditable]:first').type('{moveToStart}')
          cy.get('[contenteditable]:first').evaluate(([el]: HTMLElement[]) => {
            const selection = el.ownerDocument.getSelection()

            if (selection) {
              selection.modify('extend', 'forward', 'character')
            }
          })

          cy.get('[contenteditable]:first').type('{del}').should('have.text', 'b')
        },
      })

      cy.getAll('ce', 'keydown input keyup').each(shouldBeCalledOnce)
      cy.getAll('ce', 'keypress textInput').each(shouldNotBeCalled)
    })

    it('correct events in contenteditable when noop', () => {
      byDriver({
        legacy: () => {
          const ce = cy.$$('[contenteditable]:first')

          attachKeyListeners({ ce })

          cy.get('[contenteditable]:first').invoke('text', 'ab')
          .scrollIntoView()
          .type('{del}')
          .should('have.text', 'ab')
        },
        experimental: () => {
          attachKeyListeners({ ce: '[contenteditable]:first' })
          setProp('[contenteditable]:first', 'textContent', 'ab')

          cy.get('[contenteditable]:first')
          .scrollIntoView()
          .type('{del}')
          .should('have.text', 'ab')
        },
      })

      cy.getAll('ce', 'keydown keyup').each(shouldBeCalledOnce)
      cy.getAll('ce', 'keypress textInput input').each(shouldNotBeCalled)
    })

    // TODO: fix flaky test https://github.com/cypress-io/cypress/issues/23160
    it('can prevent default del movement', { retries: 15 }, (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keydown', (e) => {
            if (e.keyCode === 46) {
              e.preventDefault()
            }
          })

          cy.get(':text:first').invoke('val', 'foo').type('{leftarrow}{del}').then(($input) => {
            expect($input).to.have.value('foo')

            done()
          })
        },
        experimental: () => {
          preventDefaultOn(':text:first', 'keydown', 46)
          setProp(':text:first', 'value', 'foo')
          cy.get(':text:first').type('{leftarrow}{del}').should('have.value', 'foo')

          cy.then(() => done())
        },
      })
    })
  })

  context('{leftarrow}', () => {
    it('can move the cursor from the end to end - 1', () => {
      byDriver({
        legacy: () => {
          cy.get(':text:first').invoke('val', 'bar').type('{leftarrow}n').then(($input) => {
            expect($input).to.have.value('banr')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').type('{leftarrow}n').should('have.value', 'banr')
        },
      })
    })

    it('does not move the cursor if already at bounds 0', () => {
      byDriver({
        legacy: () => {
          cy.get(':text:first').invoke('val', 'bar').type('{selectall}{leftarrow}n').then(($input) => {
            expect($input).to.have.value('nbar')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').type('{selectall}{leftarrow}n').should('have.value', 'nbar')
        },
      })
    })

    it('sets the cursor to the left bounds', () => {
      byDriver({
        legacy: () => {
          // select the 'a' character
          cy
          .get(':text:first').invoke('val', 'bar').focus().then(($input) => {
            const input = $input?.[0] as HTMLInputElement

            input.setSelectionRange(1, 2)
          }).get(':text:first').type('{leftarrow}n').then(($input) => {
            expect($input).to.have.value('bnar')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').focus()
          cy.get(':text:first').invoke('setSelectionRange', 1, 2)
          cy.get(':text:first').type('{leftarrow}n').should('have.value', 'bnar')
        },
      })
    })

    it('sets the cursor to the very beginning', () => {
      byDriver({
        legacy: () => {
          // select the 'a' character
          cy
          .get(':text:first').invoke('val', 'bar').focus().then(($input) => {
            const input = $input?.[0] as HTMLInputElement

            input.setSelectionRange(0, 1)
          }).get(':text:first').type('{leftarrow}n').then(($input) => {
            expect($input).to.have.value('nbar')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').focus()
          cy.get(':text:first').invoke('setSelectionRange', 0, 1)
          cy.get(':text:first').type('{leftarrow}n').should('have.value', 'nbar')
        },
      })
    })

    it('sets which and keyCode to 37 and does not fire keypress events', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keypress', () => {
            done('should not have received keypress')
          })

          cy.$$(':text:first').on('keydown', (e) => {
            expect(e.which).to.eq(37)
            expect(e.keyCode).to.eq(37)
            expect(e.key).to.eq('ArrowLeft')

            done()
          })

          cy.get(':text:first').invoke('val', 'ab').type('{leftarrow}').then(($input) => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{leftarrow}')

          cy.get('@input:keydown').should('be.calledWithMatch', { which: 37, keyCode: 37, key: 'ArrowLeft' })
          cy.get('@input:keypress').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire textInput event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('textInput', (e) => {
            done('textInput should not have fired')
          })

          cy.get(':text:first').invoke('val', 'ab').type('{leftarrow}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{leftarrow}')

          cy.get('@input:keydown').should('be.called')
          cy.get('@input:textInput').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire input event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('input', (e) => {
            done('input should not have fired')
          })

          cy.get(':text:first').invoke('val', 'ab').type('{leftarrow}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{leftarrow}')

          cy.get('@input:keydown').should('be.called')
          cy.get('@input:input').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('can prevent default left arrow movement', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keydown', (e) => {
            if (e.keyCode === 37) {
              e.preventDefault()
            }
          })

          cy.get(':text:first').invoke('val', 'foo').type('{leftarrow}d').then(($input) => {
            expect($input).to.have.value('food')

            done()
          })
        },
        experimental: () => {
          preventDefaultOn(':text:first', 'keydown', 37)
          setProp(':text:first', 'value', 'foo')
          cy.get(':text:first').type('{leftarrow}d').should('have.value', 'food')

          cy.then(() => done())
        },
      })
    })
  })

  context('{rightarrow}', () => {
    it('can move the cursor from the beginning to beginning + 1', () => {
      byDriver({
        legacy: () => {
          // select the beginning
          cy.get(':text:first').invoke('val', 'bar').focus().then(($input) => {
            const input = $input?.[0] as HTMLInputElement

            input.setSelectionRange(0, 0)
          }).get(':text:first').type('{rightarrow}n').then(($input) => {
            expect($input).to.have.value('bnar')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').focus()
          cy.get(':text:first').invoke('setSelectionRange', 0, 0)
          cy.get(':text:first').type('{rightarrow}n').should('have.value', 'bnar')
        },
      })
    })

    it('does not move the cursor if already at end of bounds', () => {
      byDriver({
        legacy: () => {
          cy.get(':text:first').invoke('val', 'bar').type('{selectall}{rightarrow}n').then(($input) => {
            expect($input).to.have.value('barn')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').type('{selectall}{rightarrow}n').should('have.value', 'barn')
        },
      })
    })

    it('sets the cursor to the rights bounds', () => {
      byDriver({
        legacy: () => {
          // select the 'a' character
          cy
          .get(':text:first').invoke('val', 'bar').focus().then(($input) => {
            const input = $input?.[0] as HTMLInputElement

            input.setSelectionRange(1, 2)
          }).get(':text:first').type('{rightarrow}n').then(($input) => {
            expect($input).to.have.value('banr')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').focus()
          cy.get(':text:first').invoke('setSelectionRange', 1, 2)
          cy.get(':text:first').type('{rightarrow}n').should('have.value', 'banr')
        },
      })
    })

    it('sets the cursor to the very beginning', () => {
      byDriver({
        legacy: () => {
          cy
          .get(':text:first').invoke('val', 'bar').focus().then(($input) => {
            const input = $input?.[0] as HTMLInputElement

            return input.select()
          }).get(':text:first').type('{leftarrow}n').then(($input) => {
            expect($input).to.have.value('nbar')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').focus().evaluate(([input]: HTMLInputElement[]) => {
            input.select()
          })

          cy.get(':text:first').type('{leftarrow}n').should('have.value', 'nbar')
        },
      })
    })

    it('sets which and keyCode to 39 and does not fire keypress events', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keypress', () => {
            done('should not have received keypress')
          })

          cy.$$(':text:first').on('keydown', (e) => {
            expect(e.which).to.eq(39)
            expect(e.keyCode).to.eq(39)
            expect(e.key).to.eq('ArrowRight')

            done()
          })

          cy.get(':text:first').invoke('val', 'ab').type('{rightarrow}').then(($input) => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{rightarrow}')

          cy.get('@input:keydown').should('be.calledWithMatch', { which: 39, keyCode: 39, key: 'ArrowRight' })
          cy.get('@input:keypress').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire textInput event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('textInput', (e) => {
            done('textInput should not have fired')
          })

          cy.get(':text:first').invoke('val', 'ab').type('{rightarrow}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{rightarrow}')

          cy.get('@input:keydown').should('be.called')
          cy.get('@input:textInput').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire input event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('input', (e) => {
            done('input should not have fired')
          })

          cy.get(':text:first').invoke('val', 'ab').type('{rightarrow}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{rightarrow}')

          cy.get('@input:keydown').should('be.called')
          cy.get('@input:input').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('can prevent default right arrow movement', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keydown', (e) => {
            if (e.keyCode === 39) {
              e.preventDefault()
            }
          })

          cy.get(':text:first').invoke('val', 'foo').type('{leftarrow}{rightarrow}d').then(($input) => {
            expect($input).to.have.value('fodo')

            done()
          })
        },
        experimental: () => {
          preventDefaultOn(':text:first', 'keydown', 39)
          setProp(':text:first', 'value', 'foo')
          cy.get(':text:first').type('{leftarrow}{rightarrow}d').should('have.value', 'fodo')

          cy.then(() => done())
        },
      })
    })
  })

  context('{home}', () => {
    it('sets which and keyCode to 36 and does not fire keypress events', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#comments').on('keypress', () => {
            done('should not have received keypress')
          })

          cy.$$('#comments').on('keydown', (e) => {
            expect(e.which).to.eq(36)
            expect(e.keyCode).to.eq(36)
            expect(e.key).to.eq('Home')

            done()
          })

          cy.get('#comments').type('{home}').then(($input) => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ comments: '#comments' })
          cy.get('#comments').type('{home}')

          cy.get('@comments:keydown').should('be.calledWithMatch', { which: 36, keyCode: 36, key: 'Home' })
          cy.get('@comments:keypress').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire textInput event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#comments').on('textInput', (e) => {
            done('textInput should not have fired')
          })

          cy.get('#comments').type('{home}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ comments: '#comments' })
          cy.get('#comments').type('{home}')

          cy.get('@comments:keydown').should('be.called')
          cy.get('@comments:textInput').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire input event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#comments').on('input', (e) => {
            done('input should not have fired')
          })

          cy.get('#comments').type('{home}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ comments: '#comments' })
          cy.get('#comments').type('{home}')

          cy.get('@comments:keydown').should('be.called')
          cy.get('@comments:input').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('can move the cursor to input start', () => {
      byDriver({
        legacy: () => {
          cy.get(':text:first').invoke('val', 'bar').type('{home}n').then(($input) => {
            expect($input).to.have.value('nbar')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').type('{home}n').should('have.value', 'nbar')
        },
      })
    })

    it('does not move the cursor if already at bounds 0', () => {
      byDriver({
        legacy: () => {
          cy.get(':text:first').invoke('val', 'bar').type('{selectall}{leftarrow}{home}n').then(($input) => {
            expect($input).to.have.value('nbar')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').type('{selectall}{leftarrow}{home}n').should('have.value', 'nbar')
        },
      })
    })

    it('should move the cursor to the start of each line in textarea', () => {
      byDriver({
        legacy: () => {
          const textarea = cy.$$('textarea:first').get(0) as HTMLTextAreaElement

          textarea.value = 'foo\nbar\nbaz'
        },
        experimental: () => {
          setProp('textarea:first', 'value', 'foo\nbar\nbaz')
        },
      })

      cy.get('textarea:first')
      .type('{home}11{uparrow}{home}22{uparrow}{home}33').should('have.value', '33foo\n22bar\n11baz')
    })

    it('should move cursor to the start of each line in contenteditable', () => {
      byDriver({
        legacy: () => {
          cy.$$('[contenteditable]:first').get(0).innerHTML =
            '<div>foo</div>' +
            '<div>bar</div>' +
            '<div>baz</div>'

          cy.get('[contenteditable]:first')
          .type('{home}11{uparrow}{home}22{uparrow}{home}33').then(($div) => {
            expect(trimInnerText($div)).to.eql('33foo\n22bar\n11baz')
          })
        },
        experimental: () => {
          setProp('[contenteditable]:first', 'innerHTML', '<div>foo</div><div>bar</div><div>baz</div>')

          cy.get('[contenteditable]:first')
          .type('{home}11{uparrow}{home}22{uparrow}{home}33')
          .its('innerText')
          .should((text) => {
            expect(_.trimEnd(text, '\n')).to.eql('33foo\n22bar\n11baz')
          })
        },
      })
    })
  })

  context('{end}', () => {
    it('sets which and keyCode to 35 and does not fire keypress events', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#comments').on('keypress', () => {
            done('should not have received keypress')
          })

          cy.$$('#comments').on('keydown', (e) => {
            expect(e.which).to.eq(35)
            expect(e.keyCode).to.eq(35)
            expect(e.key).to.eq('End')

            done()
          })

          cy.get('#comments').type('{end}').then(($input) => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ comments: '#comments' })
          cy.get('#comments').type('{end}')

          cy.get('@comments:keydown').should('be.calledWithMatch', { which: 35, keyCode: 35, key: 'End' })
          cy.get('@comments:keypress').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire textInput event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#comments').on('textInput', (e) => {
            done('textInput should not have fired')
          })

          cy.get('#comments').type('{end}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ comments: '#comments' })
          cy.get('#comments').type('{end}')

          cy.get('@comments:keydown').should('be.called')
          cy.get('@comments:textInput').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire input event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#comments').on('input', (e) => {
            done('input should not have fired')
          })

          cy.get('#comments').type('{end}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ comments: '#comments' })
          cy.get('#comments').type('{end}')

          cy.get('@comments:keydown').should('be.called')
          cy.get('@comments:input').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('can move the cursor to input end', () => {
      byDriver({
        legacy: () => {
          cy.get(':text:first').invoke('val', 'bar').type('{selectall}{leftarrow}{end}n').then(($input) => {
            expect($input).to.have.value('barn')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').type('{selectall}{leftarrow}{end}n').should('have.value', 'barn')
        },
      })
    })

    it('does not move the cursor if already at end of bounds', () => {
      byDriver({
        legacy: () => {
          cy.get(':text:first').invoke('val', 'bar').type('{selectall}{rightarrow}{end}n').then(($input) => {
            expect($input).to.have.value('barn')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', 'bar')
          cy.get(':text:first').type('{selectall}{rightarrow}{end}n').should('have.value', 'barn')
        },
      })
    })

    it('should move the cursor to the end of each line in textarea', () => {
      byDriver({
        legacy: () => {
          const textarea = cy.$$('textarea:first').get(0) as HTMLTextAreaElement

          textarea.value = 'foo\nbar\nbaz'
        },
        experimental: () => {
          setProp('textarea:first', 'value', 'foo\nbar\nbaz')
        },
      })

      cy.get('textarea:first')
      .type('{end}11{uparrow}{end}22{uparrow}{end}33').should('have.value', 'foo33\nbar22\nbaz11')
    })

    it('should move cursor to the end of each line in contenteditable', () => {
      byDriver({
        legacy: () => {
          cy.$$('[contenteditable]:first').get(0).innerHTML =
            '<div>foo</div>' +
            '<div>bar</div>' +
            '<div>baz</div>'

          cy.get('[contenteditable]:first')
          .type('{end}11{uparrow}{end}22{uparrow}{end}33').then(($div) => {
            expect(trimInnerText($div)).to.eql('foo33\nbar22\nbaz11')
          })
        },
        experimental: () => {
          setProp('[contenteditable]:first', 'innerHTML', '<div>foo</div><div>bar</div><div>baz</div>')

          cy.get('[contenteditable]:first')
          .type('{end}11{uparrow}{end}22{uparrow}{end}33')
          .its('innerText')
          .should((text) => {
            expect(_.trimEnd(text, '\n')).to.eql('foo33\nbar22\nbaz11')
          })
        },
      })
    })
  })

  context('{uparrow}', () => {
    beforeEach(() => {
      byDriver({
        legacy: () => {
          cy.$$('#comments').val('foo\nbar\nbaz')
        },
        experimental: () => {
          setProp('#comments', 'value', 'foo\nbar\nbaz')
        },
      })
    })

    it('sets which and keyCode to 38 and does not fire keypress events', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#comments').on('keypress', () => {
            done('should not have received keypress')
          })

          cy.$$('#comments').on('keydown', (e) => {
            expect(e.which).to.eq(38)
            expect(e.keyCode).to.eq(38)
            expect(e.key).to.eq('ArrowUp')

            done()
          })

          cy.get('#comments').type('{uparrow}').then(($input) => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ comments: '#comments' })
          cy.get('#comments').type('{uparrow}')

          cy.get('@comments:keydown').should('be.calledWithMatch', { which: 38, keyCode: 38, key: 'ArrowUp' })
          cy.get('@comments:keypress').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire textInput event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#comments').on('textInput', (e) => {
            done('textInput should not have fired')
          })

          cy.get('#comments').type('{uparrow}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ comments: '#comments' })
          cy.get('#comments').type('{uparrow}')

          cy.get('@comments:keydown').should('be.called')
          cy.get('@comments:textInput').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire input event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#comments').on('input', (e) => {
            done('input should not have fired')
          })

          cy.get('#comments').type('{uparrow}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ comments: '#comments' })
          cy.get('#comments').type('{uparrow}')

          cy.get('@comments:keydown').should('be.called')
          cy.get('@comments:input').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('up and down arrow on contenteditable', () => {
      byDriver({
        legacy: () => {
          cy.$$('[contenteditable]:first').get(0).innerHTML =
                      '<div>foo</div>' +
                      '<div>bar</div>' +
                      '<div>baz</div>'

          cy.get('[contenteditable]:first')
          .type('{leftarrow}{leftarrow}{uparrow}11{uparrow}22{downarrow}{downarrow}33')
          .then(($div) => {
            expect(trimInnerText($div)).to.eql('foo22\nb11ar\nbaz33')
          })
        },
        experimental: () => {
          setProp('[contenteditable]:first', 'innerHTML', '<div>foo</div><div>bar</div><div>baz</div>')

          cy.get('[contenteditable]:first')
          .type('{leftarrow}{leftarrow}{uparrow}11{uparrow}22{downarrow}{downarrow}33')
          .its('innerText')
          .should((text) => {
            expect(_.trimEnd(text, '\n')).to.eql('foo22\nb11ar\nbaz33')
          })
        },
      })
    })

    it('uparrow ignores current selection', () => {
      byDriver({
        legacy: () => {
          const ce = cy.$$('[contenteditable]:first').get(0)

          ce.innerHTML =
                      '<div>foo</div>' +
                      '<div>bar</div>' +
                      '<div>baz</div>'

          // select 'bar'
          const line = cy.$$('[contenteditable]:first div:nth-child(1)').get(0)

          cy.document().then((doc) => {
            ce.focus()

            doc.getSelection()?.selectAllChildren(line)
          })

          cy.get('[contenteditable]:first')
          .type('{uparrow}11').then(($div) => {
            expect(trimInnerText($div)).to.eql('11foo\nbar\nbaz')
          })
        },
        experimental: () => {
          setProp('[contenteditable]:first', 'innerHTML', '<div>foo</div><div>bar</div><div>baz</div>')
          cy.get('[contenteditable]:first').evaluate(([ce]: HTMLElement[]) => {
            const selection = ce.ownerDocument.getSelection()

            ce.focus()

            if (selection) {
              selection.selectAllChildren(ce.children[0])
            }
          })

          cy.get('[contenteditable]:first')
          .type('{uparrow}11')
          .its('innerText')
          .should((text) => {
            expect(_.trimEnd(text, '\n')).to.eql('11foo\nbar\nbaz')
          })
        },
      })
    })

    it('up and down arrow on textarea', () => {
      byDriver({
        legacy: () => {
          const textarea = cy.$$('textarea:first').get(0) as HTMLTextAreaElement

          textarea.value = 'foo\nbar\nbaz'
        },
        experimental: () => {
          setProp('textarea:first', 'value', 'foo\nbar\nbaz')
        },
      })

      cy.get('textarea:first')
      .type('{leftarrow}{leftarrow}{uparrow}11{uparrow}22{downarrow}{downarrow}33')
      .should('have.value', 'foo22\nb11ar\nbaz33')
    })

    it('increments input[type=number]', () => {
      byDriver({
        legacy: () => {
          cy.get('input[type="number"]:first')
          .invoke('val', '12.34')
          .type('{uparrow}{uparrow}')
          // WebKit does not round to the step value when calling stepUp/stepDown,
          // as we do here for the ArrowUp handler.
          // https://bugs.webkit.org/show_bug.cgi?id=244206
          .should('have.value', Cypress.isBrowser('webkit') ? '14.34' : '14')
        },
        experimental: () => {
          setProp('input[type="number"]:first', 'value', '12.34')
          cy.get('input[type="number"]:first')
          .type('{uparrow}{uparrow}')
          .should('have.value', Cypress.isBrowser('webkit') ? '14.34' : '14')
        },
      })
    })
  })

  context('{downarrow}', () => {
    beforeEach(() => {
      byDriver({
        legacy: () => {
          cy.$$('#comments').val('foo\nbar\nbaz')
        },
        experimental: () => {
          setProp('#comments', 'value', 'foo\nbar\nbaz')
        },
      })
    })

    it('sets which and keyCode to 40 and does not fire keypress events', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#comments').on('keypress', () => {
            done('should not have received keypress')
          })

          cy.$$('#comments').on('keydown', (e) => {
            expect(e.which).to.eq(40)
            expect(e.keyCode).to.eq(40)
            expect(e.key).to.eq('ArrowDown')

            done()
          })

          cy.get('#comments').type('{downarrow}').then(($input) => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ comments: '#comments' })
          cy.get('#comments').type('{downarrow}')

          cy.get('@comments:keydown').should('be.calledWithMatch', { which: 40, keyCode: 40, key: 'ArrowDown' })
          cy.get('@comments:keypress').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire textInput event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#comments').on('textInput', (e) => {
            done('textInput should not have fired')
          })

          cy.get('#comments').type('{downarrow}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ comments: '#comments' })
          cy.get('#comments').type('{downarrow}')

          cy.get('@comments:keydown').should('be.called')
          cy.get('@comments:textInput').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire input event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#comments').on('input', (e) => {
            done('input should not have fired')
          })

          cy.get('#comments').type('{downarrow}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ comments: '#comments' })
          cy.get('#comments').type('{downarrow}')

          cy.get('@comments:keydown').should('be.called')
          cy.get('@comments:input').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('{downarrow} will move to EOL on textarea', () => {
      byDriver({
        legacy: () => {
          const textarea = cy.$$('textarea:first').get(0) as HTMLTextAreaElement

          textarea.value = 'foo\nbar\nbaz'
        },
        experimental: () => {
          setProp('textarea:first', 'value', 'foo\nbar\nbaz')
        },
      })

      cy.get('textarea:first')
      .type('{leftarrow}{leftarrow}{uparrow}11{uparrow}22{downarrow}{downarrow}33{leftarrow}{downarrow}44').should('have.value', 'foo22\nb11ar\nbaz3344')
    })

    it('decrements input[type=\'number\']', () => {
      byDriver({
        legacy: () => {
          cy.get('input[type="number"]:first')
          .invoke('val', '12.34')
          .type('{downarrow}{downarrow}')
          // WebKit does not round to the step value when calling stepUp/stepDown,
          // as we do here for the ArrowDown handler
          // https://bugs.webkit.org/show_bug.cgi?id=244206
          .should('have.value', Cypress.isBrowser('webkit') ? '10.34' : '11')
        },
        experimental: () => {
          setProp('input[type="number"]:first', 'value', '12.34')
          cy.get('input[type="number"]:first')
          .type('{downarrow}{downarrow}')
          .should('have.value', Cypress.isBrowser('webkit') ? '10.34' : '11')
        },
      })
    })

    it('downarrow ignores current selection', () => {
      byDriver({
        legacy: () => {
          const ce = cy.$$('[contenteditable]:first').get(0)

          ce.innerHTML =
                      '<div>foo</div>' +
                      '<div>bar</div>' +
                      '<div>baz</div>'

          // select 'foo'
          const line = cy.$$('[contenteditable]:first div:first').get(0)

          cy.document().then((doc) => {
            ce.focus()

            doc.getSelection()?.selectAllChildren(line)
          })

          cy.get('[contenteditable]:first')
          .type('{downarrow}22').then(($div) => {
            if (Cypress.isBrowser('firefox')) {
              expect(trimInnerText($div)).to.eq('foo22\nbar\nbaz')
            } else if (Cypress.isBrowser({ family: 'chromium' }) && Cypress.browserMajorVersion() >= 131) {
              // Chromium >=131 moves the cursor to the location of the end of the selection
              // on the next line when typing the downarrow (in this case, behind 'bar')
              expect(trimInnerText($div)).to.eql('foo\nbar22\nbaz')
            } else {
              // Chromium <=130 moves the cursor to the location of the beginning of the selection
              // on the next line when typing the downarrow (in this case, in front of 'bar')
              expect(trimInnerText($div)).to.eql('foo\n22bar\nbaz')
            }
          })
        },
        experimental: () => {
          setProp('[contenteditable]:first', 'innerHTML', '<div>foo</div><div>bar</div><div>baz</div>')
          cy.get('[contenteditable]:first').evaluate(([ce]: HTMLElement[]) => {
            const selection = ce.ownerDocument.getSelection()

            ce.focus()

            if (selection) {
              selection.selectAllChildren(ce.children[0])
            }
          })

          cy.get('[contenteditable]:first')
          .type('{downarrow}22')
          .its('innerText')
          .should((text) => {
            const trimmed = _.trimEnd(text, '\n')

            if (Cypress.isBrowser('firefox')) {
              expect(trimmed).to.eq('foo22\nbar\nbaz')
            } else if (Cypress.isBrowser({ family: 'chromium' }) && Cypress.browserMajorVersion() >= 131) {
              expect(trimmed).to.eql('foo\nbar22\nbaz')
            } else {
              expect(trimmed).to.eql('foo\n22bar\nbaz')
            }
          })
        },
      })
    })
  })

  context('{selectall}{del}', () => {
    it('can select all the text and delete', () => {
      byDriver({
        legacy: () => {
          cy.get(':text:first').invoke('val', '1234').type('{selectall}{del}').type('foo').then(($text) => {
            expect($text).to.have.value('foo')
          })
        },
        experimental: () => {
          setProp(':text:first', 'value', '1234')
          cy.get(':text:first').type('{selectall}{del}').type('foo').should('have.value', 'foo')
        },
      })
    })

    it('can select all [contenteditable] and delete', () => {
      byDriver({
        legacy: () => {
          cy.get('#input-types [contenteditable]').invoke('text', '1234').type('{selectall}{del}').type('foo').then(($div) => {
            expect($div).to.have.text('foo')
          })
        },
        experimental: () => {
          setProp('#input-types [contenteditable]', 'textContent', '1234')
          cy.get('#input-types [contenteditable]').type('{selectall}{del}').type('foo').should('have.text', 'foo')
        },
      })
    })
  })

  context('{selectall} then type something', () => {
    it('replaces the text', () => {
      byDriver({
        legacy: () => {
          cy.get('#input-with-value').type('{selectall}new').then(($text) => {
            expect($text).to.have.value('new')
          })
        },
        experimental: () => {
          cy.get('#input-with-value').type('{selectall}new').should('have.value', 'new')
        },
      })
    })
  })

  context('{enter}', () => {
    beforeEach(function () {
      byDriver({
        legacy: () => {
          this.$forms = cy.$$('#form-submits')
        },
        experimental: () => {
          // the experimental bodies find the forms by selector
        },
      })
    })

    it('sets which and keyCode to 13 and prevents EOL insertion', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#input-types textarea').on('keypress', _.after(2, (e) => {
            done('should not have received keypress event')
          }))

          cy.$$('#input-types textarea').on('keydown', _.after(2, (e) => {
            expect(e.which).to.eq(13)
            expect(e.keyCode).to.eq(13)
            expect(e.key).to.eq('Enter')

            e.preventDefault()
          }))

          cy.get('#input-types textarea').invoke('val', 'foo').type('d{enter}').then(($textarea) => {
            expect($textarea).to.have.value('food')

            done()
          })
        },
        experimental: () => {
          preventDefaultOn('#input-types textarea', 'keydown', 13)
          attachKeyListeners({ textarea: '#input-types textarea' })
          setProp('#input-types textarea', 'value', 'foo')
          cy.get('#input-types textarea').type('d{enter}').should('have.value', 'food')

          cy.get('@textarea:keydown').should('be.calledTwice').and('be.calledWithMatch', { which: 13, keyCode: 13, key: 'Enter' })
          cy.get('@textarea:keypress').should('be.calledOnce')
          cy.then(() => done())
        },
      })
    })

    it('sets which and keyCode and charCode to 13 and prevents EOL insertion', (done) => {
      byDriver({
        legacy: () => {
          cy.$$('#input-types textarea').on('keypress', _.after(2, (e) => {
            expect(e.which).to.eq(13)
            expect(e.keyCode).to.eq(13)
            expect(e.charCode).to.eq(13)
            expect(e.key).to.eq('Enter')

            e.preventDefault()
          }))

          cy.get('#input-types textarea').invoke('val', 'foo').type('d{enter}').then(($textarea) => {
            expect($textarea).to.have.value('food')

            done()
          })
        },
        experimental: () => {
          preventDefaultOn('#input-types textarea', 'keypress', 13)
          attachKeyListeners({ textarea: '#input-types textarea' })
          setProp('#input-types textarea', 'value', 'foo')
          cy.get('#input-types textarea').type('d{enter}').should('have.value', 'food')

          cy.get('@textarea:keypress').should('be.calledTwice').and('be.calledWithMatch', { which: 13, keyCode: 13, charCode: 13, key: 'Enter' })
          cy.then(() => done())
        },
      })
    })

    it('{enter} correct events in input', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$(':text:first')

          attachKeyListeners({ input })

          cy.get(':text:first')
          .invoke('val', 'ab')
          .type('{enter}')
          .should('have.value', 'ab')
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')

          cy.get(':text:first')
          .type('{enter}')
          .should('have.value', 'ab')
        },
      })

      cy.getAll('input', 'keydown keypress keyup').each(shouldBeCalledOnce)
      cy.getAll('input', 'textInput input').each(shouldNotBeCalled)
    })

    it('{enter} correct events in [contenteditable]', () => {
      byDriver({
        legacy: () => {
          const ce = cy.$$('[contenteditable]:first')

          attachKeyListeners({ ce })

          cy.get('[contenteditable]:first')
          .focus()
          .invoke('val', 'ab')
          .type('{enter}')
          .should('have.value', 'ab')
        },
        experimental: () => {
          attachKeyListeners({ ce: '[contenteditable]:first' })

          cy.get('[contenteditable]:first').focus()
          setProp('[contenteditable]:first', 'value', 'ab')
          cy.get('[contenteditable]:first').type('{enter}')
          cy.get('[contenteditable]:first').evaluate(([ce]: HTMLElement[]) => Reflect.get(ce, 'value')).should('eq', 'ab')
        },
      })

      cy.getAll('ce', 'keydown keypress keyup input textInput').each(shouldBeCalledOnce)
    })

    it('{enter} correct events in textarea', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$('textarea:first')

          attachKeyListeners({ input })

          cy.get('textarea:first')
          .invoke('val', 'foo')
          .scrollIntoView()
          .type('{enter}')
          .should('have.value', 'foo\n')
        },
        experimental: () => {
          attachKeyListeners({ input: 'textarea:first' })
          setProp('textarea:first', 'value', 'foo')

          cy.get('textarea:first')
          .scrollIntoView()
          .type('{enter}')
          .should('have.value', 'foo\n')
        },
      })

      cy.getAll('input', 'keydown keyup keypress input textInput').each(shouldBeCalledOnce)
    })

    it('{enter} correct events in textarea when preventDefault', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$('textarea:first')

          attachKeyListeners({ input })

          input.on('keydown', (e) => {
            if (e.key === 'Enter') {
              e.stopPropagation()
              e.preventDefault()
            }
          })

          cy.get('textarea:first')
          .invoke('val', 'foo')
          .scrollIntoView()
          .type('{enter}')
          .should('have.value', 'foo')
        },
        experimental: () => {
          attachKeyListeners({ input: 'textarea:first' })

          cy.get('textarea:first').evaluate(([textarea]: HTMLTextAreaElement[]) => {
            textarea.addEventListener('keydown', (e) => {
              if (e.key === 'Enter') {
                e.stopPropagation()
                e.preventDefault()
              }
            })
          })

          setProp('textarea:first', 'value', 'foo')

          cy.get('textarea:first')
          .scrollIntoView()
          .type('{enter}')
          .should('have.value', 'foo')
        },
      })

      cy.getAll('input', 'keydown keyup').each(shouldBeCalledOnce)
      cy.getAll('input', 'keypress textInput input').each(shouldNotBeCalled)
    })

    it('does not fire input event when no text inserted', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('input', (e) => {
            done('input should not have fired')
          })

          cy.get(':text:first').invoke('val', 'ab').type('{enter}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{enter}')

          cy.get('@input:keydown').should('be.called')
          cy.get('@input:input').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/3405
    // TODO: fix flaky test https://github.com/cypress-io/cypress/issues/23160
    it('does fire input event when text inserted', { retries: 15 }, (done) => {
      byDriver({
        legacy: () => {
          cy.$$('[contenteditable]:first').on('input', (e) => {
            done()
          })

          cy.get('[contenteditable]:first').type('{enter}')
        },
        experimental: () => {
          attachKeyListeners({ ce: '[contenteditable]:first' })

          cy.get('[contenteditable]:first').type('{enter}')

          cy.get('@ce:input').should('be.called')
          cy.then(() => done())
        },
      })
    })

    it('inserts new line into textarea', () => {
      byDriver({
        legacy: () => {
          cy.get('#input-types textarea').invoke('val', 'foo').type('bar{enter}baz{enter}quux').then(($textarea) => {
            expect($textarea).to.have.value('foobar\nbaz\nquux')
          })
        },
        experimental: () => {
          setProp('#input-types textarea', 'value', 'foo')
          cy.get('#input-types textarea').type('bar{enter}baz{enter}quux').should('have.value', 'foobar\nbaz\nquux')
        },
      })
    })

    it('inserts new line into [contenteditable] ', () => {
      byDriver({
        legacy: () => {
          cy.get('#input-types [contenteditable]:first').invoke('text', 'foo')
          .type('bar{enter}baz{enter}{enter}{enter}quux').then(function ($div) {
            const div = $div[0] as unknown as HTMLDivElement
            const conditionalNewLines = '\n\n'.repeat(this.multiplierNumNewLines)

            if (Cypress.isBrowser('firefox')) {
              expect(trimInnerText($div)).to.eql(`foobar\nbaz\n\n\nquux`)
              expect(div.textContent).to.eql('foobarbazquux')

              return
            }

            expect(trimInnerText($div)).to.equal(`foobar\nbaz${conditionalNewLines}\nquux`)
            expect(div.textContent).to.equal('foobarbazquux')
          })
        },
        experimental: () => {
          setProp('#input-types [contenteditable]:first', 'textContent', 'foo')
          cy.get('#input-types [contenteditable]:first')
          .type('bar{enter}baz{enter}{enter}{enter}quux')
          .evaluate(([div]: HTMLDivElement[]) => ({ innerText: div.innerText, textContent: div.textContent }))
          .then(function ({ innerText, textContent }) {
            const conditionalNewLines = '\n\n'.repeat(this.multiplierNumNewLines)

            if (Cypress.isBrowser('firefox')) {
              expect(_.trimEnd(innerText, '\n')).to.eql(`foobar\nbaz\n\n\nquux`)
              expect(textContent).to.eql('foobarbazquux')

              return
            }

            expect(_.trimEnd(innerText, '\n')).to.equal(`foobar\nbaz${conditionalNewLines}\nquux`)
            expect(textContent).to.equal('foobarbazquux')
          })
        },
      })
    })

    it('inserts new line into [contenteditable] from midline', () => {
      byDriver({
        legacy: () => {
          cy.get('#input-types [contenteditable]:first').invoke('text', 'foo')
          .type('bar{leftarrow}{enter}baz{leftarrow}{enter}quux').then(($div) => {
            const div = $div[0] as unknown as HTMLDivElement

            expect(trimInnerText($div)).to.eql('fooba\nba\nquuxzr')
            expect(div.textContent).to.eql('foobabaquuxzr')
          })
        },
        experimental: () => {
          setProp('#input-types [contenteditable]:first', 'textContent', 'foo')
          cy.get('#input-types [contenteditable]:first')
          .type('bar{leftarrow}{enter}baz{leftarrow}{enter}quux')
          .evaluate(([div]: HTMLDivElement[]) => ({ innerText: div.innerText, textContent: div.textContent }))
          .then(({ innerText, textContent }) => {
            expect(_.trimEnd(innerText, '\n')).to.eql('fooba\nba\nquuxzr')
            expect(textContent).to.eql('foobabaquuxzr')
          })
        },
      })
    })

    context('1 input, no \'submit\' elements', () => {
      // TODO: fix flaky test https://github.com/cypress-io/cypress/issues/23160
      it('triggers form submit', { retries: 15 }, function (done) {
        byDriver({
          legacy: () => {
            this.foo = {}

            this.$forms.find('#single-input').submit((e) => {
              e.preventDefault()

              done()
            })

            cy.get('#single-input input').type('foo{enter}')
          },
          experimental: () => {
            preventDefaultOn('#form-submits #single-input', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #single-input' })
            cy.get('#single-input input').type('foo{enter}')

            cy.get('@form:submit').should('be.called')
            cy.then(() => done())
          },
        })
      })

      it('triggers form submit synchronously before type logs or resolves', function () {
        byDriver({
          legacy: () => {
            const events: any[] = []

            cy.on('command:start', (cmd) => {
              return events.push(`${cmd.get('name')}:start`)
            })

            this.$forms.find('#single-input').submit((e) => {
              e.preventDefault()
              events.push('submit')
            })

            cy.on('log:added', (attrs, log) => {
              const state = log.get('state')

              if (state === 'pending') {
                events.push(`${log.get('name')}:log:${state}`)
              }
            })

            cy.on('command:log:changed', (attrs, log) => {
              const state = log.get('state')

              if (state === 'pending') {
                events.push(`${log.get('name')}:log:${state}`)
              }
            })

            cy.on('command:end', (cmd) => {
              return events.push(`${cmd.get('name')}:end`)
            })

            cy.get('#single-input input').type('f{enter}').then(() => {
              expect(events).to.deep.eq([
                'get:start',
                'get:log:pending',
                'get:end',
                'type:start',
                'type:log:pending',
                'submit',
                'type:end',
                'then:start',
              ])
            })
          },
          experimental: () => {
            const events: any[] = []

            cy.on('command:start', (cmd) => {
              return events.push(`${cmd.get('name')}:start`)
            })

            cy.on('log:added', (attrs, log) => {
              const state = log.get('state')

              if (state === 'pending') {
                events.push(`${log.get('name')}:log:${state}`)
              }
            })

            cy.on('command:log:changed', (attrs, log) => {
              const state = log.get('state')

              if (state === 'pending') {
                events.push(`${log.get('name')}:log:${state}`)
              }
            })

            cy.on('command:end', (cmd) => {
              return events.push(`${cmd.get('name')}:end`)
            })

            // the submit can't push to `events` from the AUT, so it marks the form, which the last
            // assertion reads without retrying
            cy.get('#form-submits #single-input', { log: false }).evaluate({ log: false }, ([form]: HTMLFormElement[]) => {
              form.addEventListener('submit', (e) => {
                e.preventDefault()
                form.setAttribute('data-submitted', 'true')
              })
            })

            cy.get('#single-input input').type('f{enter}').then(() => {
              expect(events.slice(events.lastIndexOf('get:start'))).to.deep.eq([
                'get:start',
                'get:log:pending',
                'get:end',
                'type:start',
                'type:log:pending',
                'type:end',
                'then:start',
              ])
            })

            cy.get('#form-submits #single-input', { timeout: 0 }).should('have.attr', 'data-submitted', 'true')
          },
        })
      })

      it('triggers 2 form submit event', function () {
        byDriver({
          legacy: () => {
            const submitted = cy.stub()

            this.$forms.find('#single-input').submit((e) => {
              e.preventDefault()

              submitted()
            })

            cy.get('#single-input input').type('f{enter}{enter}').then(() => {
              expect(submitted).to.be.calledTwice
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #single-input', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #single-input' })
            cy.get('#single-input input').type('f{enter}{enter}')

            cy.get('@form:submit').should('be.calledTwice')
          },
        })
      })

      it('does not submit when keydown is defaultPrevented on input', function (done) {
        byDriver({
          legacy: () => {
            const form = this.$forms.find('#single-input').submit(() => {
              done(new Error('should not have submitted'))
            })

            form.find('input').keydown((e) => {
              e.preventDefault()
            })

            cy.get('#single-input input').type('f').type('f{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #single-input', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #single-input' })
            preventDefaultOn('#form-submits #single-input input', 'keydown')
            cy.get('#single-input input').type('f').type('f{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })

      it('does not submit when keydown is defaultPrevented on wrapper', function (done) {
        byDriver({
          legacy: () => {
            const form = this.$forms.find('#single-input').submit(() => {
              done(new Error('should not have submitted'))
            })

            form.find('div').keydown((e) => {
              e.preventDefault()
            })

            cy.get('#single-input input').type('f').type('f{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #single-input', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #single-input' })
            preventDefaultOn('#form-submits #single-input div', 'keydown')
            cy.get('#single-input input').type('f').type('f{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })

      it('does not submit when keydown is defaultPrevented on form', function (done) {
        byDriver({
          legacy: () => {
            const form = this.$forms.find('#single-input').submit(() => {
              done(new Error('should not have submitted'))
            })

            form.keydown((e) => {
              e.preventDefault()
            })

            cy.get('#single-input input').type('f').type('f{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #single-input', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #single-input' })
            preventDefaultOn('#form-submits #single-input', 'keydown')
            cy.get('#single-input input').type('f').type('f{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })

      it('does not submit when keypress is defaultPrevented on input', function (done) {
        byDriver({
          legacy: () => {
            const form = this.$forms.find('#single-input').submit(() => {
              done(new Error('should not have submitted'))
            })

            form.find('input').keypress((e) => {
              e.preventDefault()
            })

            cy.get('#single-input input').type('f').type('f{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #single-input', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #single-input' })
            preventDefaultOn('#form-submits #single-input input', 'keypress')
            cy.get('#single-input input').type('f').type('f{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })

      it('does not submit when keypress is defaultPrevented on wrapper', function (done) {
        byDriver({
          legacy: () => {
            const form = this.$forms.find('#single-input').submit(() => {
              done(new Error('should not have submitted'))
            })

            form.find('div').keypress((e) => {
              e.preventDefault()
            })

            cy.get('#single-input input').type('f').type('f{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #single-input', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #single-input' })
            preventDefaultOn('#form-submits #single-input div', 'keypress')
            cy.get('#single-input input').type('f').type('f{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })

      it('does not submit when keypress is defaultPrevented on form', function (done) {
        byDriver({
          legacy: () => {
            const form = this.$forms.find('#single-input').submit(() => {
              done(new Error('should not have submitted'))
            })

            form.keypress((e) => {
              e.preventDefault()
            })

            cy.get('#single-input input').type('f').type('f{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #single-input', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #single-input' })
            preventDefaultOn('#form-submits #single-input', 'keypress')
            cy.get('#single-input input').type('f').type('f{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })
    })

    // https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#implicit-submission
    context('2 inputs, no \'submit\' elements, no inputs allowing implicit submission', () => {
      it('does not trigger submit event', function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#no-buttons-more-than-one-input-allowing-implicit-submission').submit(() => {
              done(new Error('should not have submitted'))
            })

            cy.get('#no-buttons-more-than-one-input-allowing-implicit-submission input:first').type('f').type('{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #no-buttons-more-than-one-input-allowing-implicit-submission', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #no-buttons-more-than-one-input-allowing-implicit-submission' })
            cy.get('#no-buttons-more-than-one-input-allowing-implicit-submission input:first').type('f').type('{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })
    })

    context('2 inputs, no \'submit\' elements, only 1 input allowing implicit submission', () => {
      it('does submit event', function () {
        byDriver({
          legacy: () => {
            const submit = cy.stub().as('submit')

            this.$forms.find('#no-buttons-and-only-one-input-allowing-implicit-submission').submit((e) => {
              e.preventDefault()
              submit()
            })

            cy.get('#no-buttons-and-only-one-input-allowing-implicit-submission input:first').type('f{enter}')
            cy.then(() => {
              expect(submit).to.be.calledOnce
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #no-buttons-and-only-one-input-allowing-implicit-submission', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #no-buttons-and-only-one-input-allowing-implicit-submission' })
            cy.get('#no-buttons-and-only-one-input-allowing-implicit-submission input:first').type('f{enter}')

            cy.get('@form:submit').should('be.calledOnce')
          },
        })
      })
    })

    context('2 inputs, no \'submit\' elements but 1 button[type=button]', () => {
      it('does not trigger submit event', function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#one-button-type-button').submit(() => {
              done(new Error('should not have submitted'))
            })

            cy.get('#one-button-type-button input:first').type('f').type('{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #one-button-type-button', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #one-button-type-button' })
            cy.get('#one-button-type-button input:first').type('f').type('{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })
    })

    context('2 inputs, 1 \'submit\' element input[type=submit]', () => {
      // TODO: fix flaky test https://github.com/cypress-io/cypress/issues/23160
      it('triggers form submit', { retries: 15 }, function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#multiple-inputs-and-input-submit').submit((e) => {
              e.preventDefault()

              done()
            })

            cy.get('#multiple-inputs-and-input-submit input:first').type('foo{enter}')
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-input-submit', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #multiple-inputs-and-input-submit' })
            cy.get('#multiple-inputs-and-input-submit input:first').type('foo{enter}')

            cy.get('@form:submit').should('be.called')
            cy.then(() => done())
          },
        })
      })

      it('causes click event on the input[type=submit]', function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#multiple-inputs-and-input-submit input[type=submit]').click((e) => {
              e.preventDefault()

              done()
            })

            cy.get('#multiple-inputs-and-input-submit input:first').type('foo{enter}')
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-input-submit input[type=submit]', 'click')
            attachListeners(['click'])({ button: '#form-submits #multiple-inputs-and-input-submit input[type=submit]' })
            cy.get('#form-submits #multiple-inputs-and-input-submit input:first').type('foo{enter}')

            cy.get('@button:click').should('be.called')
            cy.then(() => done())
          },
        })
      })

      it('does not cause click event on the input[type=submit] if keydown is defaultPrevented on input', function (done) {
        byDriver({
          legacy: () => {
            const form = this.$forms.find('#multiple-inputs-and-input-submit').submit(() => {
              done(new Error('should not have submitted'))
            })

            form.find('input').keypress((e) => {
              e.preventDefault()
            })

            cy.get('#multiple-inputs-and-input-submit input:first').type('f{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-input-submit', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #multiple-inputs-and-input-submit' })
            preventDefaultOn('#form-submits #multiple-inputs-and-input-submit input', 'keypress')
            cy.get('#form-submits #multiple-inputs-and-input-submit input:first').type('f{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })
    })

    context('2 inputs, 1 \'submit\' element button[type=submit]', () => {
      it('triggers form submit', function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#multiple-inputs-and-button-submit').submit((e) => {
              e.preventDefault()

              done()
            })

            cy.get('#multiple-inputs-and-button-submit input:first').type('foo{enter}')
            .then(() => {
              done(new Error('Submit event not triggered'))
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-button-submit', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #multiple-inputs-and-button-submit' })
            cy.get('#multiple-inputs-and-button-submit input:first').type('foo{enter}')

            cy.get('@form:submit').should('be.called')
            cy.then(() => done())
          },
        })
      })

      it('triggers form submit when the submit button is outside of the form', function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('[id="multiple-inputs-and-button-submit.outside-form"]').submit((e) => {
              e.preventDefault()

              done()
            })

            cy.get('[id="multiple-inputs-and-button-submit.outside-form"] input:first').type('foo{enter}')
            .then(() => {
              done(new Error('Submit event not triggered'))
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits [id="multiple-inputs-and-button-submit.outside-form"]', 'submit')
            attachListeners(['submit'])({ form: '#form-submits [id="multiple-inputs-and-button-submit.outside-form"]' })
            cy.get('[id="multiple-inputs-and-button-submit.outside-form"] input:first').type('foo{enter}')

            cy.get('@form:submit').should('be.called')
            cy.then(() => done())
          },
        })
      })

      it('causes click event on the button[type=submit]', function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#multiple-inputs-and-button-submit button[type=submit]').click((e) => {
              e.preventDefault()

              done()
            })

            cy.get('#multiple-inputs-and-button-submit input:first').type('foo{enter}')
            .then(() => {
              done(new Error('Click event not triggered'))
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-button-submit button[type=submit]', 'click')
            attachListeners(['click'])({ button: '#form-submits #multiple-inputs-and-button-submit button[type=submit]' })
            cy.get('#form-submits #multiple-inputs-and-button-submit input:first').type('foo{enter}')

            cy.get('@button:click').should('be.called')
            cy.then(() => done())
          },
        })
      })

      it('does not cause click event on the button[type=submit] if keydown is defaultPrevented on input', function (done) {
        byDriver({
          legacy: () => {
            const form = this.$forms.find('#multiple-inputs-and-button-submit').submit(() => {
              done(new Error('should not have submitted'))
            })

            form.find('input').keypress((e) => {
              e.preventDefault()
            })

            cy.get('#multiple-inputs-and-button-submit input:first').type('f{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-button-submit', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #multiple-inputs-and-button-submit' })
            preventDefaultOn('#form-submits #multiple-inputs-and-button-submit input', 'keypress')
            cy.get('#form-submits #multiple-inputs-and-button-submit input:first').type('f{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })
    })

    context(`2 inputs, 1 'submit' button[type=submit], 1 'reset' button[type=reset]`, () => {
      it('triggers form submit', function () {
        byDriver({
          legacy: () => {
            const submit = cy.stub()

            this.$forms.find('#multiple-inputs-and-reset-and-submit-buttons').submit((e) => {
              e.preventDefault()
              submit()
            })

            cy.get('#multiple-inputs-and-reset-and-submit-buttons input:first')
            .type('foo{enter}')

            cy.then(() => {
              expect(submit).to.be.calledOnce
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-reset-and-submit-buttons', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #multiple-inputs-and-reset-and-submit-buttons' })
            cy.get('#multiple-inputs-and-reset-and-submit-buttons input:first').type('foo{enter}')

            cy.get('@form:submit').should('be.calledOnce')
          },
        })
      })

      it('causes click event on the button[type=submit]', function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#multiple-inputs-and-reset-and-submit-buttons button[type=submit]').click((e) => {
              e.preventDefault()

              done()
            })

            cy.get('#multiple-inputs-and-reset-and-submit-buttons input:first').type('foo{enter}')
            .then(() => {
              done(new Error('Click event not triggered'))
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-reset-and-submit-buttons button[type=submit]', 'click')
            attachListeners(['click'])({ button: '#form-submits #multiple-inputs-and-reset-and-submit-buttons button[type=submit]' })
            cy.get('#form-submits #multiple-inputs-and-reset-and-submit-buttons input:first').type('foo{enter}')

            cy.get('@button:click').should('be.called')
            cy.then(() => done())
          },
        })
      })

      it('does not cause click event on the button[type=submit] if keydown is defaultPrevented on input', function (done) {
        byDriver({
          legacy: () => {
            const form = this.$forms.find('#multiple-inputs-and-reset-and-submit-buttons').submit(() => {
              done(new Error('should not have submitted'))
            })

            form.find('input').keypress((e) => {
              e.preventDefault()
            })

            cy.get('#multiple-inputs-and-reset-and-submit-buttons input:first').type('f{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-reset-and-submit-buttons', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #multiple-inputs-and-reset-and-submit-buttons' })
            preventDefaultOn('#form-submits #multiple-inputs-and-reset-and-submit-buttons input', 'keypress')
            cy.get('#form-submits #multiple-inputs-and-reset-and-submit-buttons input:first').type('f{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })
    })

    context('2 inputs, 1 \'reset\' button, 1 \'button\' button, and 1 button with no type (default submit)', () => {
      it('triggers form submit', function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#multiple-inputs-and-other-type-buttons-and-button-with-no-type').submit((e) => {
              e.preventDefault()

              done()
            })

            cy.get('#multiple-inputs-and-other-type-buttons-and-button-with-no-type input:first').type('foo{enter}')
            .then(() => {
              done(new Error('Submit event not triggered'))
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-other-type-buttons-and-button-with-no-type', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #multiple-inputs-and-other-type-buttons-and-button-with-no-type' })
            cy.get('#multiple-inputs-and-other-type-buttons-and-button-with-no-type input:first').type('foo{enter}')

            cy.get('@form:submit').should('be.called')
            cy.then(() => done())
          },
        })
      })

      it('causes click event on the button', function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#multiple-inputs-and-other-type-buttons-and-button-with-no-type button:last').click((e) => {
              e.preventDefault()

              done()
            })

            cy.get('#multiple-inputs-and-other-type-buttons-and-button-with-no-type input:first').type('foo{enter}')
            .then(() => {
              done(new Error('Click event not triggered'))
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-other-type-buttons-and-button-with-no-type button:last', 'click')
            attachListeners(['click'])({ button: '#form-submits #multiple-inputs-and-other-type-buttons-and-button-with-no-type button:last' })
            cy.get('#form-submits #multiple-inputs-and-other-type-buttons-and-button-with-no-type input:first').type('foo{enter}')

            cy.get('@button:click').should('be.called')
            cy.then(() => done())
          },
        })
      })

      it('does not cause click event on the button if keydown is defaultPrevented on input', function (done) {
        byDriver({
          legacy: () => {
            const form = this.$forms.find('#multiple-inputs-and-other-type-buttons-and-button-with-no-type').submit(() => {
              done(new Error('should not have submitted'))
            })

            form.find('input').keypress((e) => {
              e.preventDefault()
            })

            cy.get('#multiple-inputs-and-other-type-buttons-and-button-with-no-type input:first').type('f{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-other-type-buttons-and-button-with-no-type', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #multiple-inputs-and-other-type-buttons-and-button-with-no-type' })
            preventDefaultOn('#form-submits #multiple-inputs-and-other-type-buttons-and-button-with-no-type input', 'keypress')
            cy.get('#form-submits #multiple-inputs-and-other-type-buttons-and-button-with-no-type input:first').type('f{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })
    })

    context('2 inputs, 1 \'submit\' element button', () => {
      it('triggers form submit', function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#multiple-inputs-and-button-with-no-type').submit((e) => {
              e.preventDefault()

              done()
            })

            cy.get('#multiple-inputs-and-button-with-no-type input:first').type('foo{enter}')
            .then(() => {
              done(new Error('Submit event not triggered'))
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-button-with-no-type', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #multiple-inputs-and-button-with-no-type' })
            cy.get('#multiple-inputs-and-button-with-no-type input:first').type('foo{enter}')

            cy.get('@form:submit').should('be.called')
            cy.then(() => done())
          },
        })
      })

      it('causes click event on the button', function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#multiple-inputs-and-button-with-no-type button').click(function (e) {
              e.preventDefault()
              done()
            })

            cy.get('#multiple-inputs-and-button-with-no-type input:first').type('foo{enter}')
            .then(() => {
              done(new Error('Click event not triggered'))
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-button-with-no-type button', 'click')
            attachListeners(['click'])({ button: '#form-submits #multiple-inputs-and-button-with-no-type button' })
            cy.get('#form-submits #multiple-inputs-and-button-with-no-type input:first').type('foo{enter}')

            cy.get('@button:click').should('be.called')
            cy.then(() => done())
          },
        })
      })

      it('does not cause click event on the button if keydown is defaultPrevented on input', function (done) {
        byDriver({
          legacy: () => {
            const form = this.$forms.find('#multiple-inputs-and-button-with-no-type').submit(() => {
              done(new Error('should not have submitted'))
            })

            form.find('input').keypress((e) => {
              e.preventDefault()
            })

            cy.get('#multiple-inputs-and-button-with-no-type input:first').type('f{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-button-with-no-type', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #multiple-inputs-and-button-with-no-type' })
            preventDefaultOn('#form-submits #multiple-inputs-and-button-with-no-type input', 'keypress')
            cy.get('#form-submits #multiple-inputs-and-button-with-no-type input:first').type('f{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })
    })

    context('2 inputs, 2 \'submit\' elements', () => {
      it('triggers form submit', function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#multiple-inputs-and-multiple-submits').submit((e) => {
              e.preventDefault()

              done()
            })

            cy.get('#multiple-inputs-and-multiple-submits input:first').type('foo{enter}')
            .then(() => {
              done(new Error('Submit event not triggered'))
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-multiple-submits', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #multiple-inputs-and-multiple-submits' })
            cy.get('#multiple-inputs-and-multiple-submits input:first').type('foo{enter}')

            cy.get('@form:submit').should('be.called')
            cy.then(() => done())
          },
        })
      })

      it('causes click event on the button', function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#multiple-inputs-and-multiple-submits button').click((e) => {
              e.preventDefault()

              done()
            })

            cy.get('#multiple-inputs-and-multiple-submits input:first').type('foo{enter}')
            .then(() => {
              done(new Error('Click event not triggered'))
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-multiple-submits button', 'click')
            attachListeners(['click'])({ button: '#form-submits #multiple-inputs-and-multiple-submits button' })
            cy.get('#form-submits #multiple-inputs-and-multiple-submits input:first').type('foo{enter}')

            cy.get('@button:click').should('be.called')
            cy.then(() => done())
          },
        })
      })

      it('does not cause click event on the button if keydown is defaultPrevented on input', function (done) {
        byDriver({
          legacy: () => {
            const form = this.$forms.find('#multiple-inputs-and-multiple-submits').submit(() => {
              done(new Error('should not have submitted'))
            })

            form.find('input').keypress((e) => {
              e.preventDefault()
            })

            cy.get('#multiple-inputs-and-multiple-submits input:first').type('f{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-multiple-submits', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #multiple-inputs-and-multiple-submits' })
            preventDefaultOn('#form-submits #multiple-inputs-and-multiple-submits input', 'keypress')
            cy.get('#form-submits #multiple-inputs-and-multiple-submits input:first').type('f{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })
    })

    context('disabled default button', () => {
      beforeEach(function () {
        byDriver({
          legacy: () => {
            this.$forms.find('#multiple-inputs-and-multiple-submits').find('button').prop('disabled', true)
          },
          experimental: () => {
            cy.get('#form-submits #multiple-inputs-and-multiple-submits button').evaluate((buttons: HTMLButtonElement[]) => {
              buttons.forEach((button) => {
                button.disabled = true
              })
            })
          },
        })
      })

      it('will not receive click event', function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#multiple-inputs-and-multiple-submits button').click(() => {
              done(new Error('should not receive click event'))
            })

            cy.get('#multiple-inputs-and-multiple-submits input:first').type('foo{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            attachListeners(['click'])({ button: '#form-submits #multiple-inputs-and-multiple-submits button' })
            cy.get('#multiple-inputs-and-multiple-submits input:first').type('foo{enter}')

            cy.get('@button:click').should('not.be.called')
            cy.then(() => done())
          },
        })
      })

      // WebKit still emits the submit event on the form in this configuration.
      it('will not submit the form', { browser: '!webkit' }, function (done) {
        byDriver({
          legacy: () => {
            this.$forms.find('#multiple-inputs-and-multiple-submits').submit(() => {
              done(new Error('should not receive submit event'))
            })

            cy.get('#multiple-inputs-and-multiple-submits input:first').type('foo{enter}').then(() => {
              done()
            })
          },
          experimental: () => {
            preventDefaultOn('#form-submits #multiple-inputs-and-multiple-submits', 'submit')
            attachListeners(['submit'])({ form: '#form-submits #multiple-inputs-and-multiple-submits' })
            cy.get('#multiple-inputs-and-multiple-submits input:first').type('foo{enter}')

            cy.get('@form:submit').should('not.be.called')
            cy.then(() => done())
          },
        })
      })
    })
  })

  context('{insert}', () => {
    it('sets which and keyCode to 45 and does not fire keypress events', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keypress', () => {
            done(new Error('should not have received keypress'))
          })

          cy.$$(':text:first').on('keydown', (e) => {
            expect(e.which).to.eq(45)
            expect(e.keyCode).to.eq(45)
            expect(e.key).to.eq('Insert')

            done()
          })

          cy.get(':text:first').invoke('val', 'ab').type('{insert}')
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{insert}')

          cy.get('@input:keydown').should('be.calledWithMatch', { which: 45, keyCode: 45, key: 'Insert' })
          cy.get('@input:keypress').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire textInput event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('textInput', (e) => {
            done(new Error('textInput should not have fired'))
          })

          cy.get(':text:first').invoke('val', 'ab').type('{insert}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{insert}')

          cy.get('@input:keydown').should('be.called')
          cy.get('@input:textInput').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire input event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('input', (e) => {
            done('input should not have fired')
          })

          cy.get(':text:first').invoke('val', 'ab').type('{insert}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{insert}')

          cy.get('@input:keydown').should('be.called')
          cy.get('@input:input').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('can prevent default insert movement', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keydown', (e) => {
            if (e.keyCode === 45) {
              e.preventDefault()
            }
          })

          cy.get(':text:first').invoke('val', 'foo').type('d{insert}').then(($input) => {
            expect($input).to.have.value('food')

            done()
          })
        },
        experimental: () => {
          preventDefaultOn(':text:first', 'keydown', 45)
          setProp(':text:first', 'value', 'foo')
          cy.get(':text:first').type('d{insert}').should('have.value', 'food')

          cy.then(() => done())
        },
      })
    })
  })

  context('{pageup}', () => {
    it('sets which and keyCode to 33 and does not fire keypress events', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keypress', () => {
            done('should not have received keypress')
          })

          cy.$$(':text:first').on('keydown', (e) => {
            expect(e.which).to.eq(33)
            expect(e.keyCode).to.eq(33)
            expect(e.key).to.eq('PageUp')

            done()
          })

          cy.get(':text:first').invoke('val', 'ab').type('{pageup}')
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{pageup}')

          cy.get('@input:keydown').should('be.calledWithMatch', { which: 33, keyCode: 33, key: 'PageUp' })
          cy.get('@input:keypress').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire textInput event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('textInput', (e) => {
            done('textInput should not have fired')
          })

          cy.get(':text:first').invoke('val', 'ab').type('{pageup}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{pageup}')

          cy.get('@input:keydown').should('be.called')
          cy.get('@input:textInput').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire input event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('input', (e) => {
            done('input should not have fired')
          })

          cy.get(':text:first').invoke('val', 'ab').type('{pageup}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{pageup}')

          cy.get('@input:keydown').should('be.called')
          cy.get('@input:input').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('can prevent default pageup movement', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keydown', (e) => {
            if (e.keyCode === 33) {
              e.preventDefault()
            }
          })

          cy.get(':text:first').invoke('val', 'foo').type('d{pageup}').then(($input) => {
            expect($input).to.have.value('food')

            done()
          })
        },
        experimental: () => {
          preventDefaultOn(':text:first', 'keydown', 33)
          setProp(':text:first', 'value', 'foo')
          cy.get(':text:first').type('d{pageup}').should('have.value', 'food')

          cy.then(() => done())
        },
      })
    })
  })

  context('{pagedown}', () => {
    it('sets which and keyCode to 34 and does not fire keypress events', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keypress', () => {
            done('should not have received keypress')
          })

          cy.$$(':text:first').on('keydown', (e) => {
            expect(e.which).to.eq(34)
            expect(e.keyCode).to.eq(34)
            expect(e.key).to.eq('PageDown')

            done()
          })

          cy.get(':text:first').invoke('val', 'ab').type('{pagedown}')
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{pagedown}')

          cy.get('@input:keydown').should('be.calledWithMatch', { which: 34, keyCode: 34, key: 'PageDown' })
          cy.get('@input:keypress').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire textInput event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('textInput', (e) => {
            done('textInput should not have fired')
          })

          cy.get(':text:first').invoke('val', 'ab').type('{pagedown}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{pagedown}')

          cy.get('@input:keydown').should('be.called')
          cy.get('@input:textInput').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('does not fire input event', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('input', (e) => {
            done('input should not have fired')
          })

          cy.get(':text:first').invoke('val', 'ab').type('{pagedown}').then(() => {
            done()
          })
        },
        experimental: () => {
          attachKeyListeners({ input: ':text:first' })
          setProp(':text:first', 'value', 'ab')
          cy.get(':text:first').type('{pagedown}')

          cy.get('@input:keydown').should('be.called')
          cy.get('@input:input').should('not.be.called')
          cy.then(() => done())
        },
      })
    })

    it('can prevent default pagedown movement', (done) => {
      byDriver({
        legacy: () => {
          cy.$$(':text:first').on('keydown', (e) => {
            if (e.keyCode === 34) {
              e.preventDefault()
            }
          })

          cy.get(':text:first').invoke('val', 'foo').type('d{pagedown}').then(($input) => {
            expect($input).to.have.value('food')

            done()
          })
        },
        experimental: () => {
          preventDefaultOn(':text:first', 'keydown', 34)
          setProp(':text:first', 'value', 'foo')
          cy.get(':text:first').type('d{pagedown}').should('have.value', 'food')

          cy.then(() => done())
        },
      })
    })
  })
})
