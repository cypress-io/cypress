import { assertLogLength } from '../../support/utils'
import { byDriver } from '../../support/driver'

const { _ } = Cypress

describe('src/cy/commands/commands', () => {
  beforeEach(() => {
    cy.visit('/fixtures/dom.html')
  })

  it('can invoke commands by name', () => {
    byDriver({
      legacy: () => {
        const body = cy.$$('body')

        cy
        .get('body').then(($body) => {
          expect($body.get(0)).to.eq(body.get(0))
        })
        .command('get', 'body').then(($body) => {
          expect($body.get(0)).to.eq(body.get(0))
        })
      },
      experimental: () => {
        cy
        .get('body').evaluate(([body]) => body === document.body).should('be.true')
        .command('get', 'body').evaluate(([body]) => body === document.body).should('be.true')
      },
    })
  })

  it('can invoke child commands by name', () => {
    byDriver({
      legacy: () => {
        const div = cy.$$('body>div:first')

        cy
        .get('body').find('div:first').then(($div) => {
          expect($div.get(0)).to.eq(div.get(0))
        })
        .get('body').command('find', 'div:first').then(($div) => {
          expect($div.get(0)).to.eq(div.get(0))
        })
      },
      experimental: () => {
        cy
        .get('body').find('div:first').evaluate(([div]) => div === document.querySelector('body > div')).should('be.true')
        .get('body').command('find', 'div:first').evaluate(([div]) => div === document.querySelector('body > div')).should('be.true')
      },
    })
  })

  it('does not add cmds to cy.commands queue', () => {
    cy.command('get', 'body').then(() => {
      const names = cy.queue.names()

      expect(names).to.deep.eq(['visit', 'get', 'then'])
    })
  })

  context('custom commands', () => {
    beforeEach(() => {
      // @ts-expect-error - custom command names are not in the Chainable types
      Cypress.Commands.add('dashboard.selectWindows', () => {
        cy
        .get('[contenteditable]')
        .first()
      })

      byDriver({
        legacy: () => {
          // @ts-expect-error - custom command names are not in the Chainable types
          Cypress.Commands.add('login', { prevSubject: true }, (subject: JQuery, email: string, log = true) => {
            cy
            .wrap(subject.find('input:first'), { log })
            .type(email, { log })
          })
        },
        // a custom command's subject is a locator, which it searches with a command
        experimental: () => {
          // @ts-expect-error - custom command names are not in the Chainable types
          Cypress.Commands.add('login', { prevSubject: true }, (subject: JQuery, email: string, log = true) => {
            cy
            .wrap(subject, { log })
            .find('input:first', { log })
            .type(email, { log })
          })
        },
      })
    })

    it('works with custom commands', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$('input:first')

          cy
          .get('input:first')
          .parent()
          .command('login', 'brian@foo.com')
          .then(($input) => {
            expect($input.get(0)).to.eq(input.get(0))
          })
        },
        experimental: () => {
          cy
          .get('input:first')
          .parent()
          .command('login', 'brian@foo.com')
          // .evaluate() chained straight off a custom command run by cy.command() doesn't get its subject
          .then((input) => cy.wrap(input).evaluate(([input]) => input === document.querySelector('input')))
          .should('be.true')
        },
      })
    })

    it('we capture logs from custom commands', () => {
      cy.state('isProtocolEnabled', true)
      const logs: Cypress.Log[] = []
      const addLogs = (attrs, log) => {
        logs.push(log)
      }

      cy.on('_log:added', addLogs)
      cy.on('log:added', addLogs)

      byDriver({
        legacy: () => {
          const input = cy.$$('input:first')

          cy
          .get('input:first')
          .parent()
          .command('login', 'brian@foo.com', false)
          .then(($input) => {
            cy.removeListener('_log:added', addLogs)
            cy.removeListener('log:added', addLogs)

            expect($input.get(0)).to.eq(input.get(0))

            assertLogLength(logs, 4)
            expect(logs[0].get('name')).to.eq('get')
            expect(logs[1].get('name')).to.eq('parent')
            expect(logs[2].get('name')).to.eq('wrap')
            expect(logs[2].get('hidden')).to.be.true
            expect(logs[3].get('name')).to.eq('type')
            expect(logs[3].get('hidden')).to.be.true
          })
        },
        experimental: () => {
          cy
          .get('input:first')
          .parent()
          .command('login', 'brian@foo.com', false)
          .then(() => {
            cy.removeListener('_log:added', addLogs)
            cy.removeListener('log:added', addLogs)

            // the experimental login command finds the input with a hidden .find()
            assertLogLength(logs, 5)
            expect(logs[0].get('name')).to.eq('get')
            expect(logs[1].get('name')).to.eq('parent')
            expect(logs[2].get('name')).to.eq('wrap')
            expect(logs[2].get('hidden')).to.be.true
            expect(logs[3].get('name')).to.eq('find')
            expect(logs[3].get('hidden')).to.be.true
            expect(logs[4].get('name')).to.eq('type')
            expect(logs[4].get('hidden')).to.be.true
          })
          .evaluate(([input]) => input === document.querySelector('input')).should('be.true')
        },
      })
    })

    it('works with namespaced commands', () => {
      byDriver({
        legacy: () => {
          const ce = cy.$$('[contenteditable]').first()

          cy
          .command('dashboard.selectWindows').then(($ce) => {
            expect($ce.get(0)).to.eq(ce.get(0))
          })
        },
        experimental: () => {
          cy
          .command('dashboard.selectWindows')
          .then((ce) => cy.wrap(ce).evaluate(([ce]) => ce === document.querySelector('[contenteditable]')))
          .should('be.true')
        },
      })
    })

    it('throws when attempting to add an existing command', (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.eq('`Cypress.Commands.add()` is used to create new commands, but `get` is an existing Cypress command.\n\nPlease use `Cypress.Commands.overwrite()` if you would like to overwrite an existing command.\n')
        expect(err.docsUrl).to.eq('https://on.cypress.io/custom-commands')

        done()
      })

      Cypress.Commands.add('get', () => {
        cy
        .get('[contenteditable]')
        .first()
      })
    })

    it('throws when attempting to add an existing query', (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.eq('`Cypress.Commands.addQuery()` is used to create new queries, but `get` is an existing Cypress command or query, or is reserved internally by Cypress.\n\n If you want to override an existing command or query, use `Cypress.Commands.overrideQuery()` instead.')
        expect(err.docsUrl).to.eq('https://on.cypress.io/api/custom-queries')

        done()
      })

      // @ts-expect-error - a query must return a function, but this one is rejected by name first
      Cypress.Commands.addQuery('get', () => {
        cy
        .get('[contenteditable]')
        .first()
      })
    })

    it('allows calling .add with hover / mount', () => {
      let calls = 0

      // @ts-expect-error - custom command names are not in the Chainable types
      Cypress.Commands.add('hover', () => {
        calls++
      })

      // @ts-expect-error - custom command names are not in the Chainable types
      Cypress.Commands.add('mount', () => {
        calls++
      })

      // @ts-expect-error - custom command names are not in the Chainable types
      cy.mount()
      // @ts-expect-error - custom command names are not in the Chainable types
      cy.hover()
      cy.then(() => {
        expect(calls).to.eq(2)
      })
    })

    it('throws when attempting to add a command with the same name as an internal function', (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.eq('`Cypress.Commands.add()` cannot create a new command named `addCommand` because that name is reserved internally by Cypress.')
        expect(err.docsUrl).to.eq('https://on.cypress.io/custom-commands')

        done()
      })

      // @ts-expect-error - custom command names are not in the Chainable types
      Cypress.Commands.add('addCommand', () => {
        cy
        .get('[contenteditable]')
        .first()
      })
    })

    it('throws when attempting to add a query with the same name as an internal function', (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.eq('`Cypress.Commands.addQuery()` cannot create a new query named `addCommand` because that name is reserved internally by Cypress.')
        expect(err.docsUrl).to.eq('https://on.cypress.io/api/custom-queries')

        done()
      })

      // @ts-expect-error - custom command names are not in the Chainable types
      Cypress.Commands.addQuery('addCommand', () => {
        cy
        .get('[contenteditable]')
        .first()
      })
    })
  })

  context('errors', () => {
    it('throws when cannot find command by name', (done) => {
      cy.on('fail', (err) => {
        const cmds = _.keys(Cypress.Chainer.prototype)

        expect(cmds.length).to.be.gt(1)
        expect(err.message).to.eq(`Could not find a command for: \`fooDoesNotExist\`.\n\nAvailable commands are: \`${cmds.join('`, `')}\`.\n`)
        expect(err.docsUrl).to.eq('https://on.cypress.io/api')

        done()
      })

      cy.get('body').command('fooDoesNotExist', 'bar', 'baz')
    })
  })
})
