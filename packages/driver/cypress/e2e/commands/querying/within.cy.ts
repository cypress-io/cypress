import { assertLogLength } from '../../../support/utils'
import { byDriver } from '../../../support/driver'

const { _ } = Cypress

describe('src/cy/commands/querying/within', () => {
  context('#within', () => {
    beforeEach(() => {
      cy.visit('/fixtures/dom.html')
    })

    it('invokes callback function with runnable.ctx', function () {
      // eslint-disable-next-line @typescript-eslint/no-this-alias -- compared against the callback's own `this`
      const ctx = this

      cy.get('div:first').within(function () {
        expect(ctx === this).to.be.true
      })
    })

    it('scopes additional GET finders to the subject', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$('#by-name input:first')

          cy.get('#by-name').within(() => {
            cy.get('input:first').then(($input) => {
              expect($input.get(0)).to.eq(input.get(0))
            })
          })
        },
        experimental: () => {
          cy.get('#by-name').within(() => {
            cy.get('input:first')
            .evaluate(([input]: HTMLElement[]) => input === document.querySelector('#by-name input'))
            .should('be.true')
          })
        },
      })
    })

    it('scopes additional CONTAINS finders to the subject', () => {
      byDriver({
        legacy: () => {
          const span = cy.$$('#nested-div span:contains(foo)')

          cy.contains('foo').then(($span) => {
            const firstSpan = $span?.[0] as unknown as HTMLElement

            expect(firstSpan).not.to.eq(span.get(0))
          })

          cy.get('#nested-div').within(() => {
            cy.contains('foo').then(($span) => {
              const firstSpan = $span?.[0] as unknown as HTMLElement

              expect(firstSpan).to.eq(span.get(0))
            })
          })
        },
        experimental: () => {
          const isNestedSpan = ([span]: HTMLElement[]) => {
            return span === Array.from(document.querySelectorAll('#nested-div span')).find((el) => el.textContent!.includes('foo'))
          }

          cy.contains('foo').evaluate(isNestedSpan).should('be.false')

          cy.get('#nested-div').within(() => {
            cy.contains('foo').evaluate(isNestedSpan).should('be.true')
          })
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/24178
    it('finds content within a document subject', () => {
      cy.document().within(() => {
        cy.contains('#nested-div span', 'foo').should('exist')
        cy.contains('foo').should('exist')
      })
    })

    // https://github.com/cypress-io/cypress/issues/24178
    it('reports missing content within a document as an assertion error', (done) => {
      cy.on('fail', (err) => {
        expect(err.name).to.eq('AssertionError')
        expect(err.message).to.eq('Timed out retrying after 100ms: Expected to find content: \'document-scope-missing-content\' within the element: <document> but never did.')
        done()
      })

      cy.document().within(() => {
        cy.contains('document-scope-missing-content', { timeout: 100 })
      })
    })

    it('does not change the subject', () => {
      byDriver({
        legacy: () => {
          const form = cy.$$('#by-name')

          cy.get('#by-name').within(() => {}).then(($form) => {
            expect($form.get(0)).to.eq(form.get(0))
          })
        },
        experimental: () => {
          cy.get('#by-name').within(() => {}).should('have.id', 'by-name')
        },
      })
    })

    it('can be chained off an alias', () => {
      byDriver({
        legacy: () => {
          const form = cy.$$('#by-name')

          cy.get('#by-name').as('nameForm')
          .within(() => {})
          .then(($form) => {
            expect($form.get(0)).to.eq(form.get(0))
          })

          cy.get('#by-name').as('nameForm')
          .within(() => {
            cy.get('input').should('be.visible')
          })

          cy.get('@nameForm').should('be.visible')
        },
        experimental: () => {
          cy.get('#by-name').as('nameForm')
          .within(() => {})
          .should('have.id', 'by-name')

          cy.get('#by-name').as('nameForm')
          .within(() => {
            cy.get('input').should('be.visible')
          })

          cy.get('@nameForm').should('be.visible')
        },
      })
    })

    it('can call child commands after within on the same subject', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$('#by-name input:first')

          cy.get('#by-name').within(() => {}).find('input:first').then(($input) => {
            expect($input.get(0)).to.eq(input.get(0))
          })
        },
        experimental: () => {
          cy.get('#by-name').within(() => {}).find('input:first')
          .evaluate(([input]: HTMLElement[]) => input === document.querySelector('#by-name input'))
          .should('be.true')
        },
      })
    })

    it('supports nested withins', () => {
      byDriver({
        legacy: () => {
          const span = cy.$$('#button-text button span')

          cy.get('#button-text').within(() => {
            cy.get('button').within(() => {
              cy.get('span').then(($span) => {
                expect($span.get(0)).to.eq(span.get(0))
              })
            })
          })
        },
        experimental: () => {
          cy.get('#button-text').within(() => {
            cy.get('button').within(() => {
              cy.get('span')
              .evaluate(([span]: HTMLElement[]) => span === document.querySelector('#button-text button span'))
              .should('be.true')
            })
          })
        },
      })
    })

    it('supports complicated nested withins', () => {
      byDriver({
        legacy: () => {
          const span1 = cy.$$('#button-text a span')
          const span2 = cy.$$('#button-text button span')

          cy.get('#button-text').within(() => {
            cy.get('a').within(() => {
              cy.get('span').then(($span) => {
                expect($span.get(0)).to.eq(span1.get(0))
              })
            })

            cy.get('button').within(() => {
              cy.get('span').then(($span) => {
                expect($span.get(0)).to.eq(span2.get(0))
              })
            })
          })
        },
        experimental: () => {
          cy.get('#button-text').within(() => {
            cy.get('a').within(() => {
              cy.get('span')
              .evaluate(([span]: HTMLElement[]) => span === document.querySelector('#button-text a span'))
              .should('be.true')
            })

            cy.get('button').within(() => {
              cy.get('span')
              .evaluate(([span]: HTMLElement[]) => span === document.querySelector('#button-text button span'))
              .should('be.true')
            })
          })
        },
      })
    })

    it('clears withinSubjectChain after within is over', () => {
      byDriver({
        legacy: () => {
          const input = cy.$$('input:first')
          const span = cy.$$('#button-text button span')

          cy.get('#button-text').within(() => {
            cy.get('button').within(() => {
              cy.get('span').then(($span) => {
                expect($span.get(0)).to.eq(span.get(0))
              })
            })
          })

          cy.get('input:first').then(($input) => {
            expect($input.get(0)).to.eq(input.get(0))
          })
        },
        experimental: () => {
          cy.get('#button-text').within(() => {
            cy.get('button').within(() => {
              cy.get('span')
              .evaluate(([span]: HTMLElement[]) => span === document.querySelector('#button-text button span'))
              .should('be.true')
            })
          })

          cy.get('input:first')
          .evaluate(([input]: HTMLElement[]) => input === document.querySelector('input'))
          .should('be.true')
        },
      })
    })

    it('removes command:start listeners after within is over', () => {
      cy.get('#button-text').within(() => {
        cy.get('button').within(() => {
          cy.get('span')
        })
      })

      cy.then(() => {
        // @ts-expect-error - TODO: Look at where cy._events would be defined
        expect(cy._events).not.to.have.property('command:start')
      })
    })

    it('clears withinSubjectChain even if next is null', (done) => {
      byDriver({
        legacy: () => {
          const span = cy.$$('#button-text button span')

          // should be defined here because next would have been
          // null and withinSubjectChain would not have been cleared
          cy.once('command:queue:before:end', () => {
            expect(cy.state('withinSubjectChain')).not.to.be.undefined
          })

          cy.once('command:queue:end', () => {
            expect(cy.state('withinSubjectChain')).to.be.null

            done()
          })

          cy.get('#button-text').within(() => {
            cy.get('button span').then(($span) => {
              expect($span.get(0)).to.eq(span.get(0))
            })
          })
        },
        experimental: () => {
          // should be defined here because next would have been
          // null and withinSubjectChain would not have been cleared
          cy.once('command:queue:before:end', () => {
            expect(cy.state('withinSubjectChain')).not.to.be.undefined
          })

          cy.once('command:queue:end', () => {
            expect(cy.state('withinSubjectChain')).to.be.null

            done()
          })

          cy.get('#button-text').within(() => {
            cy.get('button span')
            .evaluate(([span]: HTMLElement[]) => span === document.querySelector('#button-text button span'))
            .should('be.true')
          })
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/4757
    it('subject is restored after within() call', () => {
      cy.get('#wrapper').within(() => {
        cy.get('#upper').should('contain.text', 'New York')
      })
      .should('have.id', 'wrapper')
    })

    // https://github.com/cypress-io/cypress/issues/5183
    it('contains() works after within() call', () => {
      cy.get(`#wrapper`).within(() => cy.get(`#upper`)).should(`contain.text`, `New York`)
      cy.contains(`button`, `button`).should(`exist`)
    })

    it('re-queries if withinSubject is detached from dom', () => {
      byDriver({
        legacy: () => {
          cy.on('command:retry', _.after(2, (options) => {
            cy.$$('#wrapper').replaceWith('<div id="wrapper"><div id="upper">Newer York</div></div>')
          }))

          cy.get('#wrapper').within(() => {
            cy.get(`#upper`).should(`contain.text`, `Newer York`)
          })
        },
        experimental: () => {
          cy.get('#wrapper').evaluate(([wrapper]: HTMLElement[]) => {
            setTimeout(() => {
              wrapper.outerHTML = '<div id="wrapper"><div id="upper">Newer York</div></div>'
            }, 300)
          })

          cy.get('#wrapper').within(() => {
            cy.get(`#upper`).should(`contain.text`, `Newer York`)
          })
        },
      })
    })

    // https://github.com/cypress-io/cypress/issues/34994
    describe('contains() retries while the withinSubject is missing from the dom', () => {
      beforeEach(() => {
        byDriver({
          legacy: () => {
            cy.on('command:retry', _.once(() => {
              cy.$$('body').append('<div id="wrapper"><div id="upper">Newer York</div></div>')
            }))
          },
          // each test has the page add #wrapper back once it's been removed
          experimental: () => {},
        })
      })

      it('with a selector', () => {
        byDriver({
          legacy: () => {
            cy.get('#wrapper').within(() => {
              cy.then(() => cy.$$('#wrapper').remove())
              cy.contains('#upper', 'Newer York')
            })
          },
          experimental: () => {
            cy.get('#wrapper').within(() => {
              cy.root().evaluate(([wrapper]: HTMLElement[]) => {
                wrapper.remove()
                setTimeout(() => {
                  document.body.insertAdjacentHTML('beforeend', '<div id="wrapper"><div id="upper">Newer York</div></div>')
                }, 300)
              })

              cy.contains('#upper', 'Newer York')
            })
          },
        })
      })

      it('without a selector', () => {
        byDriver({
          legacy: () => {
            cy.get('#wrapper').within(() => {
              cy.then(() => cy.$$('#wrapper').remove())
              cy.contains('Newer York')
            })
          },
          experimental: () => {
            cy.get('#wrapper').within(() => {
              cy.root().evaluate(([wrapper]: HTMLElement[]) => {
                wrapper.remove()
                setTimeout(() => {
                  document.body.insertAdjacentHTML('beforeend', '<div id="wrapper"><div id="upper">Newer York</div></div>')
                }, 300)
              })

              cy.contains('Newer York')
            })
          },
        })
      })
    })

    describe('.log', () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          if (attrs.name === 'within') {
            this.lastLog = log

            this.logs.push(log)
          }
        })

        return null
      })

      it('can turn off logging when protocol is disabled', function () {
        cy.state('isProtocolEnabled', false)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('div:first').within({ log: false }, () => {}).then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog).to.be.undefined
          expect(hiddenLog).to.be.undefined
        })
      })

      it('can send hidden log when protocol is enabled', function () {
        cy.state('isProtocolEnabled', true)
        cy.on('_log:added', (attrs, log) => {
          this.hiddenLog = log
        })

        cy.get('div:first').within({ log: false }, () => {}).then(function () {
          const { lastLog, hiddenLog } = this

          expect(lastLog).to.be.undefined
          expect(hiddenLog.get('name')).to.eq('within')
          expect(hiddenLog.get('hidden')).to.be.true
          expect(hiddenLog.get('snapshots').length, 'log snapshot length').to.eq(1)
        })
      })

      // eslint-disable-next-line mocha/handle-done-callback -- the listener calls done once the event it waits for arrives
      it('logs immediately before resolving', (done) => {
        byDriver({
          legacy: () => {
            const div = cy.$$('div:first')

            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'within') {
                expect(log.get('state')).to.eq('pending')
                expect(log.get('message')).to.eq('')
                expect(log.get('$el').get(0)).to.eq(div.get(0))

                done()
              }
            })

            cy.get('div:first').within(() => {})
          },
          experimental: () => {
            cy.on('log:added', (attrs, log) => {
              if (log.get('name') === 'within') {
                expect(log.get('state')).to.eq('pending')
                expect(log.get('message')).to.eq('')
                expect(log.remoteSubject?.selector).to.eq('div:first')

                done()
              }
            })

            cy.get('div:first').within(() => {})
          },
        })
      })

      it('snapshots after clicking', () => {
        cy.get('div:first').within(() => {})
        .then(function () {
          const { lastLog } = this

          expect(lastLog.get('snapshots').length).to.eq(1)

          expect(lastLog.get('snapshots')[0]).to.be.an('object')
        })
      })

      it('provides additional information in console prop', () => {
        byDriver({
          legacy: () => {
            cy.get('div').first().within(() => {})
            cy.then(function () {
              const { lastLog } = this

              const consoleProps = lastLog.get('consoleProps')()

              expect(consoleProps).to.be.an('object')
              expect(consoleProps.name).to.eq('within')
              expect(consoleProps.type).to.eq('command')
              expect(consoleProps.props.Yielded).to.not.be.null
            })
          },
          experimental: () => {
            cy.get('div').first().within(() => {})
            cy.then(function () {
              const { lastLog } = this

              const consoleProps = lastLog.get('consoleProps')()

              expect(consoleProps).to.be.an('object')
              expect(consoleProps.name).to.eq('within')
              expect(consoleProps.type).to.eq('command')
              expect(consoleProps.props.Yielded === null).to.be.false
            })
          },
        })
      })
    })

    describe('errors', {
      defaultCommandTimeout: 100,
    }, () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          this.lastLog = log

          this.logs.push(log)
        })

        return null
      })

      it('logs once when not dom subject', function (done) {
        cy.on('fail', (err) => {
          const { lastLog } = this

          assertLogLength(this.logs, 1)
          expect(lastLog.get('error')).to.eq(err)

          done()
        })

        cy.noop().within(() => {})
      })

      // https://github.com/cypress-io/cypress/issues/34994
      it('contains() times out with a content error when the withinSubject never returns to the dom', (done) => {
        byDriver({
          legacy: () => {
            cy.on('fail', (err) => {
              expect(err.name).to.eq('AssertionError')
              expect(err.message).to.include('Expected to find content: \'New York\' within the selector: \'#upper\' but never did.')

              done()
            })

            cy.get('#wrapper').within(() => {
              cy.then(() => cy.$$('#wrapper').remove())
              cy.contains('#upper', 'New York')
            })
          },
          experimental: () => {
            cy.on('fail', (err) => {
              expect(err.name).to.eq('AssertionError')
              expect(err.message).to.include('Expected to find content: \'New York\' within the selector: \'#upper\' but never did.')

              done()
            })

            cy.get('#wrapper').within(() => {
              cy.root().evaluate(([wrapper]: HTMLElement[]) => wrapper.remove())
              cy.contains('#upper', 'New York')
            })
          },
        })
      })

      it('throws when not a DOM subject', (done) => {
        cy.on('fail', (err) => {
          done()
        })

        cy.noop().within(() => {})
      })

      _.each(['', [], {}, 1, null, undefined], (value) => {
        it(`throws if passed anything other than a function, such as: ${value}`, (done) => {
          cy.on('fail', (err) => {
            expect(err.message).to.include('`cy.within()` must be called with a function.')
            expect(err.docsUrl).to.eq('https://on.cypress.io/within')

            done()
          })

          // @ts-expect-error - testing invalid input
          cy.get('body').within(value)
        })
      })

      it('throws when subject is not in the document', (done) => {
        byDriver({
          legacy: () => {
            cy.on('command:end', () => {
              cy.$$('#list').remove()
            })

            cy.on('fail', (err) => {
              expect(err.message).to.include('`cy.within()` failed because it requires a DOM element')

              done()
            })

            cy.get('#list').within(() => {})
          },
          experimental: () => {
            // a locator runs its steps again for .within(), so the removed #list is never found
            cy.on('fail', (err) => {
              expect(err.message).to.include('Expected to find element: `#list`, but never found it.')

              done()
            })

            cy.get('#list').then(($list) => {
              cy.get('#list').evaluate(([list]: HTMLElement[]) => list.remove())
              cy.wrap($list).within(() => {})
            })
          },
        })
      })

      it('throws when given multiple subjects', (done) => {
        cy.on('fail', (err) => {
          expect(err.message).to.include('`cy.within()` can only be called on a single element. Your subject contained 9 elements.')

          done()
        })

        cy.get('ul').within(() => {})
      })
    })
  })

  context('#within - shadow dom', () => {
    beforeEach(() => {
      cy.visit('/fixtures/shadow-dom.html')
    })

    it('finds element within shadow dom with includeShadowDom option', () => {
      cy.get('#parent-of-shadow-container-0').within(() => {
        cy
        .get('p', { includeShadowDom: true })
        .should('have.length', 1)
        .should('have.text', 'Shadow Content 3')
      })
    })

    it('when within subject is shadow root, finds element without needing includeShadowDom option', () => {
      cy.get('#shadow-element-1').shadow().within(() => {
        cy
        .get('p')
        .should('have.length', 1)
        .should('have.text', 'Shadow Content 1')
      })
    })

    it('when within subject is already in shadow dom, finds element without needing includeShadowDom option', () => {
      cy.get('.shadow-8-nested-1', { includeShadowDom: true }).within(() => {
        cy
        .get('.shadow-8-nested-5')
        .should('have.text', '8')
      })
    })
  })
})
