import { assertLogLength, SETUP_TIMEOUT } from '../../support/utils'
import { byDriver } from '../../support/driver'

const { _, $, dom } = Cypress

describe('src/cy/commands/traversals', () => {
  beforeEach(() => {
    cy.visit('/fixtures/dom.html')
  })

  const fns = [
    { find: '*' },
    { filter: ':first' },
    { filter: (i) => i === 0 },
    { not: 'div' },
    { not: (i, e) => e.tagName === 'div' },
    { eq: 0 },
    { closest: 'body' },
    'children', 'first', 'last', 'next', 'nextAll', 'nextUntil', 'parent', 'parents', 'parentsUntil', 'prev', 'prevAll', 'prevUntil', 'siblings',
  ]

  _.each(fns, (fn) => {
    // normalize string vs object
    let arg
    let name

    if (_.isObject(fn)) {
      name = _.keys(fn)[0]
      arg = fn[name]
    } else {
      name = fn
    }

    // jQuery's numeric index signature resolves `$el[name]` to an element, not a method
    const traverse = ($el: JQuery): JQuery => ($el as any)[name](arg)

    // The experimental driver runs traversals in the AUT, which a function can't be sent to, so it rejects
    // one at once. A test that doesn't call done fails if nothing rejects it, since its last command throws.
    const expectFunctionArgRejected = (done?: Mocha.Done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.include(`\`cy.${name}()\` only takes arguments that can be sent to the AUT as JSON`)

        done?.()
      })

      cy.get('#list')[name](arg).then(() => {
        throw new Error(`\`cy.${name}()\` took a function argument`)
      })
    }

    const traversalByDriver = ({ legacy, experimental = legacy }: { legacy: () => void, experimental?: () => void }, done?: Mocha.Done) => {
      byDriver({
        legacy,
        experimental: () => _.isFunction(arg) ? expectFunctionArgRejected(done) : experimental(),
      })
    }

    // What the traversal finds from #list, found with the DOM's own APIs in the order jQuery yields it, and
    // described as the command log describes an element
    const expectedFromList = () => {
      return cy.get('#list', { timeout: SETUP_TIMEOUT }).evaluate({ args: { name }, timeout: SETUP_TIMEOUT }, ([list]: HTMLElement[], { name }: { name: string }) => {
        const walk = (start: Element | null, next: (el: Element) => Element | null) => {
          const found: Element[] = []

          for (let el = start; el; el = next(el)) {
            found.push(el)
          }

          return found
        }

        const parents = walk(list.parentElement, (el) => el.parentElement)
        const nextAll = walk(list.nextElementSibling, (el) => el.nextElementSibling)
        const prevAll = walk(list.previousElementSibling, (el) => el.previousElementSibling)

        const found: Record<string, Element[]> = {
          find: Array.from(list.querySelectorAll('*')),
          filter: [list],
          not: [list],
          eq: [list],
          closest: [document.body],
          children: Array.from(list.children),
          first: [list],
          last: [list],
          next: nextAll.slice(0, 1),
          nextAll,
          nextUntil: nextAll,
          parent: parents.slice(0, 1),
          parents,
          parentsUntil: parents,
          prev: prevAll.slice(0, 1),
          prevAll,
          prevUntil: prevAll,
          siblings: Array.from(list.parentElement!.children).filter((el) => el !== list),
        }

        const all = Array.from(document.querySelectorAll('*'))

        return found[name].map((el) => {
          const id = el.id ? `#${el.id}` : ''
          const classes = el.getAttribute('class') ? `.${el.getAttribute('class')!.split(/\s+/).join('.')}` : ''

          return { index: all.indexOf(el), node: `<${el.tagName.toLowerCase()}${id}${classes}>` }
        })
      })
    }

    const toIndexes = (els: Element[]) => {
      const all = Array.from(document.querySelectorAll('*'))

      return els.map((el) => all.indexOf(el))
    }

    context(`#${name}`, () => {
      it('proxies through to jquery and returns new subject', () => {
        traversalByDriver({
          legacy: () => {
            const el = traverse(cy.$$('#list'))

            cy.get('#list')[name](arg).then(($el) => {
              expect($el).to.match(el)
            })
          },
          experimental: () => {
            expectedFromList().then((expected) => {
              cy.get('#list')[name](arg).evaluate(toIndexes).should('have.members', _.map(expected, 'index'))
            })
          },
        })
      })

      describe('errors', {
        defaultCommandTimeout: 100,
      }, () => {
        it('throws when options.length isnt a number', (done) => {
          traversalByDriver({
            legacy: () => {
              cy.on('fail', (err) => {
                expect(err.message).to.include('You must provide a valid number to a `length` assertion. You passed: `asdf`')

                done()
              })

              cy.get('#list')[name](arg).should('have.length', 'asdf')
            },
          }, done)
        })

        it('throws on too many elements after timing out waiting for length', (done) => {
          traversalByDriver({
            legacy: () => {
              const el = traverse(cy.$$('#list'))

              dom.stringify(cy.$$('#list'), 'short')

              cy.on('fail', (err) => {
                expect(err.message).to.include(`Too many elements found. Found '${el.length}', expected '${el.length - 1}'.`)

                done()
              })

              cy.get('#list')[name](arg).should('have.length', el.length - 1)
            },
            experimental: () => {
              expectedFromList().then(({ length }) => {
                cy.on('fail', (err) => {
                  expect(err.message).to.include(`Too many elements found. Found '${length}', expected '${length - 1}'.`)

                  done()
                })

                cy.get('#list')[name](arg).should('have.length', length - 1)
              })
            },
          }, done)
        })

        it('throws on too few elements after timing out waiting for length', (done) => {
          traversalByDriver({
            legacy: () => {
              const el = traverse(cy.$$('#list'))

              dom.stringify(cy.$$('#list'), 'short')

              cy.on('fail', (err) => {
                expect(err.message).to.include(`Not enough elements found. Found '${el.length}', expected '${el.length + 1}'.`)

                done()
              })

              cy.get('#list')[name](arg).should('have.length', el.length + 1)
            },
            experimental: () => {
              expectedFromList().then(({ length }) => {
                cy.on('fail', (err) => {
                  expect(err.message).to.include(`Not enough elements found. Found '${length}', expected '${length + 1}'.`)

                  done()
                })

                cy.get('#list')[name](arg).should('have.length', length + 1)
              })
            },
          }, done)
        })

        it('without a dom element', (done) => {
          cy.on('fail', () => {
            done()
          })

          cy.noop({})[name](arg)
        })

        it('throws when subject is not in the document', (done) => {
          traversalByDriver({
            legacy: () => {
              cy.on('command:end', () => {
                cy.$$('#list').remove()
              })

              cy.on('fail', (err) => {
                expect(err.message).to.include(`\`cy.${name}()\` failed because it requires a DOM element`)

                done()
              })

              cy.get('#list')[name](arg)
            },
            experimental: () => {
              // a locator runs its steps again for the traversal, so the removed #list is never found
              cy.on('fail', (err) => {
                expect(err.message).to.include('Expected to find element: `#list`, but never found it.')

                done()
              })

              cy.get('#list').then(($list) => {
                cy.get('#list').evaluate(([list]) => list.remove())
                cy.wrap($list)[name](arg)
              })
            },
          }, done)
        })

        // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
        it('returns no elements', (done) => {
          const errIncludes = (el, node) => {
            cy.on('fail', (err) => {
              expect(err.message).to.include(`Expected to find element: \`${el}\`, but never found it. Queried from:`)

              done()
            })
          }

          switch (name) {
            case 'not':
              errIncludes(':checkbox', ':checkbox')

              cy.get(':checkbox').not(':checkbox')

              break

            // these cannot error
            case 'first':
            case 'last':
            case 'parentsUntil':
              done()
              break

            default:
              errIncludes('.no-class-like-this-exists', 'div:first')

              cy.get('div:first')[name]('.no-class-like-this-exists')

              break
          }
        })
      })

      describe('.log', () => {
        beforeEach(function () {
          cy.on('log:added', (attrs, log) => {
            this.lastLog = log
          })
        })

        // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
        it('logs immediately before resolving', (done) => {
          cy.on('log:added', (attrs, log) => {
            if (log.get('name') === name) {
              expect(log.pick('state')).to.deep.eq({
                state: 'pending',
              })

              done()
            }
          })

          cy.get('#list')[name](arg)
        })

        it('snapshots after finding element', () => {
          traversalByDriver({
            legacy: () => {
              cy.get('#list')[name](arg).then(function () {
                const { lastLog } = this

                expect(lastLog.get('snapshots').length).to.eq(1)
                expect(lastLog.get('snapshots')[0]).to.be.an('object')
              })
            },
          })
        })

        it('has the $el', () => {
          traversalByDriver({
            legacy: () => {
              cy.get('#list')[name](arg).then(function ($el) {
                const { lastLog } = this

                expect(lastLog.get('$el').get(0)).to.eq($el.get(0))
              })
            },
            experimental: () => {
              cy.get('#list')[name](arg).then(function ($el) {
                const { lastLog } = this

                expect(_.isEqual(lastLog.remoteSubject, $el)).to.be.true
              })
            },
          })
        })

        it('has a custom message', () => {
          traversalByDriver({
            legacy: () => {
              cy.get('#list')[name](arg).then(function () {
                let message

                if (_.isUndefined(arg) || _.isFunction(arg)) {
                  message = ''
                } else {
                  message = arg.toString()
                }

                const { lastLog } = this

                expect(lastLog.get('message')).to.eq(message)
              })
            },
          })
        })

        it('#consoleProps', () => {
          traversalByDriver({
            legacy: () => {
              cy.get('#list')[name](arg).then(function ($el) {
                const yielded = Cypress.dom.getElements($el)

                expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                  name,
                  type: 'command',
                  props: {
                    Selector: _.isFunction(arg) ? '' : [].concat(arg).join(', '),
                    'Applied To': cy.$$('#list')[0],
                    Yielded: yielded,
                    Elements: $el.length,
                  },
                })
              })
            },
            experimental: () => {
              expectedFromList().then((expected) => {
                const nodes = _.map(expected, 'node')

                cy.get('#list')[name](arg).then(function () {
                  expect(this.lastLog.invoke('consoleProps')).to.deep.eq({
                    name,
                    type: 'command',
                    props: {
                      Selector: [].concat(arg).join(', '),
                      'Applied To': '<ul#list>',
                      Yielded: nodes.length === 1 ? nodes[0] : `[${nodes.join(', ')}]`,
                      Elements: nodes.length,
                    },
                  })
                })
              })
            },
          })
        })

        it('can turn off logging when protocol is disabled', function () {
          cy.state('isProtocolEnabled', false)
          cy.on('_log:added', (attrs, log) => {
            this.hiddenLog = log
          })

          cy.get('#list')[name](arg, { log: false }).then(function () {
            const { lastLog, hiddenLog } = this

            expect(lastLog.get('name')).to.eq('get')
            expect(hiddenLog).to.be.undefined
          })
        })

        it('can send hidden log when protocol is enabled', function () {
          cy.state('isProtocolEnabled', true)
          cy.on('_log:added', (attrs, log) => {
            this.hiddenLog = log
          })

          cy.get('#list')[name](arg, { log: false }).then(function () {
            const { lastLog, hiddenLog } = this

            expect(lastLog.get('name')).to.eq('get')
            expect(hiddenLog.get('name'), 'log name').to.eq(name)
            expect(hiddenLog.get('hidden'), 'log hidden').to.be.true
            expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(1)
          })
        })
      })
    })
  })

  it('eventually resolves', () => {
    byDriver({
      legacy: () => {
        cy.on('command:retry', _.after(2, () => {
          cy.$$('button:first').text('foo').addClass('bar')
        }))

        cy.root().find('button:first').should('have.text', 'foo').and('have.class', 'bar')
      },
      experimental: () => {
        cy.get('button:first').evaluate(([button]: HTMLElement[]) => {
          setTimeout(() => {
            button.textContent = 'foo'
            button.classList.add('bar')
          }, 300)
        })

        cy.root().find('button:first').should('have.text', 'foo').and('have.class', 'bar')
      },
    })
  })

  it('retries until it finds', () => {
    byDriver({
      legacy: () => {
        const li = cy.$$('#list li:last')
        const span = $('<span>foo</span>')

        const retry = _.after(3, () => {
          li.append(span)
        })

        cy.on('command:retry', retry)

        cy.get('#list li:last').find('span').then(($span) => {
          expect($span.get(0)).to.eq(span.get(0))
        })
      },
      experimental: () => {
        cy.get('#list li:last').evaluate(([li]: HTMLElement[]) => {
          setTimeout(() => {
            li.insertAdjacentHTML('beforeend', '<span>foo</span>')
          }, 300)
        })

        cy.get('#list li:last').find('span').should('have.text', 'foo')
      },
    })
  })

  it('retries until length equals n', () => {
    byDriver({
      legacy: () => {
        let buttons = cy.$$('button')

        const length = buttons.length - 2

        cy.on('command:retry', _.after(2, () => {
          buttons.last().remove()
          buttons = cy.$$('button')
        }))

        // should resolving after removing 2 buttons
        cy.root().find('button').should('have.length', length).then(($buttons) => {
          expect($buttons.length).to.eq(length)
        })
      },
      experimental: () => {
        cy.get('button').evaluate((buttons: HTMLElement[]) => buttons.length - 2).then((length) => {
          cy.get('button').evaluate((buttons: HTMLElement[]) => {
            setTimeout(() => buttons[buttons.length - 1].remove(), 200)
            setTimeout(() => buttons[buttons.length - 2].remove(), 400)
          })

          // should resolving after removing 2 buttons
          cy.root().find('button').should('have.length', length)
        })
      },
    })
  })

  it('should(\'not.exist\')', () => {
    byDriver({
      legacy: () => {
        cy.on('command:retry', _.after(3, () => {
          cy.$$('#nested-div').find('span').remove()
        }))

        cy.get('#nested-div').find('span').should('not.exist')
      },
      experimental: () => {
        cy.get('#nested-div').evaluate(([div]: HTMLElement[]) => {
          setTimeout(() => div.querySelectorAll('span').forEach((span) => span.remove()), 300)
        })

        cy.get('#nested-div').find('span').should('not.exist')
      },
    })
  })

  it('should(\'exist\')', () => {
    byDriver({
      legacy: () => {
        cy.on('command:retry', _.after(3, () => {
          cy.$$('#nested-div').append($('<strong />'))
        }))

        cy.get('#nested-div').find('strong')
      },
      experimental: () => {
        cy.get('#nested-div').evaluate(([div]: HTMLElement[]) => {
          setTimeout(() => div.append(document.createElement('strong')), 300)
        })

        cy.get('#nested-div').find('strong')
      },
    })
  })

  // https://github.com/cypress-io/cypress/issues/38
  it('works with checkboxes', () => {
    byDriver({
      legacy: () => {
        cy.on('command:retry', _.after(2, () => {
          const c = cy.$$('[name=colors]').slice(0, 2)

          c.prop('checked', true)
        }))

        cy.get('#by-name').find(':checked').should('have.length', 2)
      },
      experimental: () => {
        cy.get('[name=colors]').evaluate((checkboxes: HTMLInputElement[]) => {
          setTimeout(() => {
            checkboxes.slice(0, 2).forEach((checkbox) => {
              checkbox.checked = true
            })
          }, 300)
        })

        cy.get('#by-name').find(':checked').should('have.length', 2)
      },
    })
  })

  it('does not log using first w/options', () => {
    byDriver({
      legacy: () => {
        const logs: Cypress.Log[] = []

        cy.on('log:added', (attrs, log) => {
          if (attrs.name !== 'assert') {
            logs.push(log)
          }
        })

        cy.get('button').first({ log: false }).then(($button) => {
          expect($button.length).to.eq(1)
          expect(logs.length).to.eq(1)
        })
      },
      experimental: () => {
        const logs: Cypress.Log[] = []

        cy.on('log:added', (attrs, log) => {
          if (attrs.name !== 'assert') {
            logs.push(log)
          }
        })

        cy.get('button').first({ log: false }).should('have.length', 1).then(() => {
          expect(logs.length).to.eq(1)
        })
      },
    })
  })

  describe('errors', {
    defaultCommandTimeout: 100,
  }, () => {
    beforeEach(function () {
      this.logs = []

      cy.on('log:added', (attrs, log) => {
        this.logs.push(log)
      })

      return null
    })

    it('errors after timing out not finding element', (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('Expected to find element: `span`, but never found it. Queried from:')

        done()
      })

      cy.get('#list li:last').find('span')
    })

    it('throws once when incorrect sizzle selector', function (done) {
      cy.on('fail', (err) => {
        assertLogLength(this.logs, 2)

        done()
      })

      cy.get('div:first').find('.spinner\'')
    })

    it('logs out $el when existing $el is found even on failure', function (done) {
      byDriver({
        legacy: () => {
          const button = cy.$$('#button').hide()

          cy.on('fail', (err) => {
            assertLogLength(this.logs, 3)

            const getLog = this.logs[0]
            const findLog = this.logs[1]
            const assertionLog = this.logs[2]

            expect(err.message).to.match(/This element `<button#button>` is not visible/)

            expect(getLog.get('state')).to.eq('passed')
            expect(getLog.get('error')).to.be.undefined

            expect(findLog.get('state')).to.eq('passed')
            expect(findLog.get('error')).to.be.undefined
            expect(findLog.get('$el').get(0)).to.eq(button.get(0))
            const consoleProps = findLog.invoke('consoleProps')

            expect(consoleProps.props.Yielded).to.eq(button.get(0))
            expect(consoleProps.props.Elements).to.eq(button.length)

            expect(assertionLog.get('state')).to.eq('failed')
            expect(err.message).to.include(assertionLog.get('error').message)

            done()
          })

          cy.get('#dom').find('#button').should('be.visible')
        },
        experimental: () => {
            cy.get('#button', { log: false }).evaluate({ log: false }, ([button]: HTMLElement[]) => {
              button.style.display = 'none'
            })

            cy.on('fail', (err) => {
              assertLogLength(this.logs, 3)

              const getLog = this.logs[0]
              const findLog = this.logs[1]
              const assertionLog = this.logs[2]

              expect(err.message).to.match(/This element `<button#button>` is not visible/)

              expect(getLog.get('state')).to.eq('passed')
              expect(getLog.get('error')).to.be.undefined

              expect(findLog.get('state')).to.eq('passed')
              expect(findLog.get('error')).to.be.undefined
              expect(findLog.remoteSubject.selector).to.eq('#button')
              const consoleProps = findLog.invoke('consoleProps')

              expect(consoleProps.props.Yielded).to.eq('<button#button>')
              expect(consoleProps.props.Elements).to.eq(1)

              expect(assertionLog.get('state')).to.eq('failed')
              expect(err.message).to.include(assertionLog.get('error').message)

              done()
            })

            cy.get('#dom').find('#button').should('be.visible')
        },
      })
    })
  })
})

describe('src/cy/commands/traversals - called directly off cy', () => {
  const notChained = 'failed because it is not chained off a command that yields a subject.'

  const traversals = ['find', 'filter', 'not', 'children', 'eq', 'closest', 'first', 'last', 'next', 'nextAll', 'nextUntil', 'parent', 'parents', 'parentsUntil', 'prev', 'prevAll', 'prevUntil', 'siblings']

  traversals.forEach((name) => {
    it(`throws when cy.${name}() has no previous subject`, (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.match(new RegExp(`^\`cy\\.${name}\\(.*\\)\` ${_.escapeRegExp(notChained)}`))

        done()
      })

      cy[name]()
    })
  })

  it('names the command and its argument for cy.eq(0)', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.include(`\`cy.eq(0)\` ${notChained}`)

      done()
    })

    cy.eq(0)
  })

  it('fails right away when a command that yields a subject ran first but is not chained', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.match(new RegExp(`^\`cy\\.eq\\(0\\)\` ${_.escapeRegExp(notChained)}`))

      done()
    })

    cy.visit('/fixtures/dom.html')
    cy.get('#list li')
    cy.eq(0)
  })
})
