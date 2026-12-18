import { attachListeners } from '../../support/utils'
import { byDriver } from '../../support/driver'

// Like the legacy tests' jQuery `.one()` handlers, checks only the first event of its kind
const expectFirstEvent = (alias: string, fields: Record<string, unknown>) => {
  cy.get(alias).its('firstCall.args.0').should('include', fields)
}

describe('keyboard', () => {
  beforeEach(() => {
    cy.visit('/fixtures/jquery.html')
  })

  context('modifiers', () => {
    it('fires keyboard and click events with modifier', () => {
      byDriver({
        legacy: () => {
          cy
          .window().then((win) => {
            win.$('#input').one('keyup', (e) => {
              expect(e.ctrlKey).to.be.true

              expect(e.which).to.equal(83)
            })

            win.$('button').one('click', (e) => {
              expect(e.ctrlKey).to.be.true
            })

            cy.get('#input').type('{ctrl}s', { release: false })

            cy.get('button').click()
          })
        },
        experimental: () => {
          attachListeners(['keyup'])({ input: '#input' })
          attachListeners(['click'])({ button: 'button' })

          cy.get('#input').type('{ctrl}s', { release: false })

          cy.get('button').click()

          expectFirstEvent('@input:keyup', { ctrlKey: true, which: 83 })
          expectFirstEvent('@button:click', { ctrlKey: true })
        },
      })
    })

    it('releases modifiers between tests', () => {
      byDriver({
        legacy: () => {
          cy
          .window().then((win) => {
            win.$('#input').one('keyup', (e) => {
              expect(e.ctrlKey).to.be.false
            })

            cy.get('#input').type('s')
          })
        },
        experimental: () => {
          attachListeners(['keyup'])({ input: '#input' })

          cy.get('#input').type('s')

          expectFirstEvent('@input:keyup', { ctrlKey: false })
        },
      })
    })

    context('handles charCodes, keyCodes, and which for keyup, keydown, and keypress', () => {
      const characters: [char: string, asciiCode: number, keyCode: number][] = [
        ['.', 46, 190],
        ['/', 47, 191],
        ['{enter}', 13, 13],
        ['*', 42, 56],
        ['+', 43, 187],
        ['-', 45, 189],
      ]

      characters.forEach(([char, asciiCode, keyCode]) => {
        it(`for ${char}`, () => {
          byDriver({
            legacy: () => {
              cy.window().then((win) => {
                win.$('#input').one('keydown', (e) => {
                  expect(e.charCode).to.equal(0)
                  expect(e.which).to.equal(keyCode)

                  expect(e.keyCode).to.equal(keyCode)
                })

                win.$('#input').one('keypress', (e) => {
                  expect(e.charCode).to.equal(asciiCode)
                  expect(e.which).to.equal(asciiCode)

                  expect(e.keyCode).to.equal(asciiCode)
                })

                win.$('#input').one('keyup', (e) => {
                  expect(e.charCode).to.equal(0)
                  expect(e.which).to.equal(keyCode)

                  expect(e.keyCode).to.equal(keyCode)
                })

                cy.get('#input').type(char)
              })
            },
            experimental: () => {
              attachListeners(['keydown', 'keypress', 'keyup'])({ input: '#input' })

              cy.get('#input').type(char)

              expectFirstEvent('@input:keydown', { charCode: 0, which: keyCode, keyCode })
              expectFirstEvent('@input:keypress', { charCode: asciiCode, which: asciiCode, keyCode: asciiCode })
              expectFirstEvent('@input:keyup', { charCode: 0, which: keyCode, keyCode })
            },
          })
        })
      })
    })
  })
})
