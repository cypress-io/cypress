import { assertLogLength } from '../../support/utils'

const { _ } = Cypress

describe('src/cy/commands/agents', () => {
  context('.stub', () => {
    it('synchronously returns stub', () => {
      const stub = cy.stub()

      expect(stub).to.exist
      expect(stub.returns).to.be.a('function')
    })

    describe('.stub()', () => {
      beforeEach(function () {
        this.stub = cy.stub()
      })

      it('proxies sinon stub', function () {
        this.stub()

        expect(this.stub.callCount).to.eq(1)
      })

      it('has sinon stub API', function () {
        this.stub.returns(true)
        const result = this.stub()

        expect(result).to.be.true
      })
    })

    describe('.stub(obj, \'method\')', () => {
      beforeEach(function () {
        this.originalCalled = false
        this.obj = {
          foo: () => {
            this.originalCalled = true
          },
        }

        this.stub = cy.stub(this.obj, 'foo')
      })

      it('proxies sinon stub', function () {
        this.obj.foo()

        expect(this.stub.callCount).to.eq(1)
      })

      it('replaces method', function () {
        this.obj.foo()

        expect(this.originalCalled).to.be.false
      })

      it('can callThrough on constructors', () => {
        cy.stub(window, 'Notification').callThroughWithNew().as('Notification')
        new Notification('Hello')

        cy.get('@Notification').should('have.been.calledWith', 'Hello')
      })
    })

    describe('.stub(obj)', () => {
      const methodNames = ['log', 'as', 'invoke', 'warn']

      // typed as any because the methods' agent helpers (as, log, withArgs) aren't on the object's type
      const createLogger = (): any => {
        return {
          log () {
            return 'real log'
          },
          as () {
            return 'real as'
          },
          invoke () {
            return 'real invoke'
          },
          warn () {
            return 'real warn'
          },
        }
      }

      it('returns the object', () => {
        const logger = createLogger()

        expect(cy.stub(logger)).to.eq(logger)
      })

      it('stubs every method, including ones named like Cypress agent helpers', () => {
        const logger = createLogger()

        cy.stub(logger)

        methodNames.forEach((name) => {
          expect(logger[name](), name).to.be.undefined
          expect(logger[name].callCount, name).to.eq(1)
        })
      })

      it('leaves the object\'s own keys unchanged', () => {
        const logger = createLogger()
        const keysBefore = Object.getOwnPropertyNames(logger)

        cy.stub(logger)

        expect(Object.getOwnPropertyNames(logger)).to.deep.eq(keysBefore)
      })

      context('after the test that stubbed the object ends', () => {
        const logger = {
          log () {
            return 'real log'
          },
          warn () {},
          as () {},
        }
        const originals = { ...logger }
        let stubbedInPreviousTest = false

        it('stubs the object', () => {
          cy.stub(logger)
          stubbedInPreviousTest = true

          expect(logger.log).not.to.eq(originals.log)
        })

        it('restores the original methods and leaves no Cypress helpers on the object', () => {
          expect(stubbedInPreviousTest, 'the previous test stubbed the object').to.be.true

          expect(Object.getOwnPropertyNames(logger)).to.deep.eq(['log', 'warn', 'as'])
          _.each(originals, (original, name) => {
            expect(logger[name], name).to.eq(original)
          })

          expect(logger.log()).to.eq('real log')
        })
      })

      it('can alias a stubbed method', () => {
        const logger = createLogger()

        cy.stub(logger)
        logger.warn.as('warn')
        logger.warn('disk almost full')

        cy.get('@warn').should('be.calledWith', 'disk almost full')
      })

      it('supports withArgs on a stubbed method', () => {
        const logger = createLogger()

        cy.stub(logger)
        logger.warn.withArgs('disk almost full').returns(true).as('diskWarning')

        expect(logger.warn('disk almost full')).to.be.true
        expect(logger.warn('cpu hot')).to.be.undefined

        cy.get('@diskWarning').should('be.calledOnce')
      })

      describe('logging', () => {
        beforeEach(function () {
          this.agentLogs = []
          this.stubLogs = []

          cy.on('log:added', (attrs, log) => {
            if (attrs.instrument === 'agent') {
              this.agentLogs.push(log)
            }

            if (attrs.event) {
              this.stubLogs.push(log)
            }
          })
        })

        it('logs an agent for each method under its own name', function () {
          cy.stub(createLogger())

          expect(this.agentLogs.map((log) => log.get('functionName'))).to.deep.eq(methodNames)
          expect(this.agentLogs.map((log) => log.get('name'))).to.deep.eq(['stub-1', 'stub-2', 'stub-3', 'stub-4'])
        })

        it('logs each call of a stubbed method', function () {
          const logger = createLogger()

          cy.stub(logger)
          logger.warn('disk almost full')
          logger.log('started')

          expect(this.stubLogs.map((log) => log.get('message'))).to.deep.eq(['warn("disk almost full")', 'log("started")'])
          expect(this.stubLogs.map((log) => log.get('name'))).to.deep.eq(['stub-4', 'stub-1'])
        })

        it('does not log calls of a method with log(false)', function () {
          const logger = createLogger()

          cy.stub(logger)
          logger.warn.log(false)
          logger.warn('disk almost full')
          logger.log('started')

          expect(this.stubLogs.map((log) => log.get('message'))).to.deep.eq(['log("started")'])
        })
      })
    })

    describe('.resolves', () => {
      beforeEach(function () {
        this.obj = { foo () {} }
        this.stub = cy.stub(this.obj, 'foo')
      })

      it('has resolves method', function () {
        expect(this.stub.resolves).to.be.a('function')
      })

      it('resolves promise', function () {
        this.stub.resolves('foo')

        return this.obj.foo().then((foo) => {
          expect(foo).to.eq('foo')
        })
      })

      it('uses Bluebird under the hood', () => {
        const obj = {
          foo () {},
        }

        cy.stub(obj, 'foo').resolves('bar')

        return obj
        .foo()
        // @ts-expect-error TODO: Figure out how to handle types here
        .delay(1)
      })
    })

    describe('.rejects', () => {
      beforeEach(function () {
        this.obj = { foo () {} }
        this.stub = cy.stub(this.obj, 'foo')
      })

      it('has rejects method', function () {
        expect(this.stub.rejects).to.be.a('function')
      })

      it('rejects promise', function () {
        const error = new Error()

        this.stub.rejects(error)

        return this.obj.foo()
        .then(() => {
          throw new Error('Should throw error')
        }).catch((err) => {
          expect(err).to.eq(error)
        })
      })
    })

    describe('.withArgs', () => {
      beforeEach(function () {
        this.agentLogs = []
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          if (attrs.instrument === 'agent') {
            this.agentLogs.push(log)
          }

          return this.logs.push(log)
        })

        this.obj = { foo () {} }
        this.stub = cy.stub(this.obj, 'foo')
        this.stubWithArgs = this.stub.withArgs('foo')
      })

      it('can be aliased', function () {
        this.stubWithArgs.as('withFoo')

        expect(this.logs[1].get('alias')).to.eq('withFoo')
      })

      describe('logging', () => {
        it('creates new log instrument with sub-count', function () {
          assertLogLength(this.agentLogs, 2)
          expect(this.agentLogs[1].get('name')).to.eq('stub-1.1')
          this.stub.withArgs('bar')
          assertLogLength(this.agentLogs, 3)
          expect(this.agentLogs[2].get('name')).to.eq('stub-1.2')
        })

        describe('on invocation', () => {
          it('only logs once', function () {
            this.obj.foo('foo')

            assertLogLength(this.logs, 3)
          })

          it('includes count in name', function () {
            this.obj.foo('foo')

            expect(this.logs[2].get('name')).to.eq('stub-1')
          })

          it('has no alias if no aliases set', function () {
            this.obj.foo('foo')

            expect(this.logs[2].get('alias')).to.be.undefined
          })

          it('has withArgs alias if it\'s the only one set', function () {
            this.stubWithArgs.as('withFoo')
            this.obj.foo('foo')

            expect(this.logs[2].get('alias')).to.eql(['withFoo'])
          })

          it('has parent alias if it\'s the only one set', function () {
            this.stub.as('noArgs')
            this.obj.foo('foo')

            expect(this.logs[2].get('alias')).to.eql(['noArgs'])
          })

          it('has both aliases if both set', function () {
            this.stub.as('noArgs')
            this.stubWithArgs.as('withFoo')
            this.obj.foo('foo')

            expect(this.logs[2].get('alias')).to.eql(['noArgs', 'withFoo'])
          })

          it('logs parent if invoked without necessary args', function () {
            this.obj.foo()

            expect(this.logs[2].get('name')).to.eq('stub-1')
          })

          describe('.consoleProps', () => {
            beforeEach(function () {
              this.stub.as('objFoo')
              this.stubWithArgs.as('withFoo')
              this.stub.withArgs('foo', 'baz').as('withFooBaz')
              this.obj.foo('foo')
              this.obj.foo('foo', 'baz')
              this.consoleProps = this.logs[4].get('consoleProps')()
            })

            it('includes the event', function () {
              expect(this.consoleProps.type).to.eq('event')
              expect(this.consoleProps.name).to.eq('stub-1 called')
            })

            it('includes reference to stub', function () {
              expect(this.consoleProps.props['stub']).to.be.a('function')
            })

            it('includes call number', function () {
              expect(this.consoleProps.props['Call #']).to.eq(2)
            })

            it('includes alias', function () {
              expect(this.consoleProps.props['Alias']).to.eq('objFoo')
            })

            it('includes references to withArgs stubs', function () {
              expect(this.consoleProps.props['  1.1 stub']).to.be.a('function')
              expect(this.consoleProps.props['  1.2 stub']).to.be.a('function')
            })

            it('includes withArgs call numbers', function () {
              expect(this.consoleProps.props['  1.1 call #']).to.eq(2)
              expect(this.consoleProps.props['  1.2 call #']).to.eq(1)
            })

            it('includes withArgs aliases', function () {
              expect(this.consoleProps.props['  1.1 alias']).to.eq('withFoo')
              expect(this.consoleProps.props['  1.2 alias']).to.eq('withFooBaz')
            })

            it('includes withArgs matching arguments', function () {
              expect(this.consoleProps.props['  1.1 matching arguments']).to.eql(['foo'])
              expect(this.consoleProps.props['  1.2 matching arguments']).to.eql(['foo', 'baz'])
            })
          })
        })
      })
    })

    describe('.as', () => {
      context('without dots', () => {
        beforeEach(function () {
          this.logs = []
          cy.on('log:added', (attrs, log) => {
            this.logs.push(log)
          })

          this.stub = cy.stub().as('myStub')
        })

        it('returns stub', function () {
          expect(this.stub).to.have.property('callCount')
        })

        it('updates instrument log with alias', function () {
          expect(this.logs[0].get('alias')).to.eq('myStub')
          expect(this.logs[0].get('aliasType')).to.eq('agent')
        })

        it('includes alias in invocation log', function () {
          this.stub()
          expect(this.logs[1].get('alias')).to.eql(['myStub'])
          expect(this.logs[1].get('aliasType')).to.eq('agent')
        })

        it('includes alias in console props', function () {
          this.stub()
          const consoleProps = this.logs[1].get('consoleProps')()

          expect(consoleProps.props['Alias']).to.eql('myStub')
        })

        it('updates the displayName of the agent', function () {
          expect(this.myStub.displayName).to.eq('myStub')
        })

        it('stores the lookup as an alias', () => {
          expect(cy.state('aliases').myStub).to.exist
        })

        it('assigns subject to runnable ctx', function () {
          expect(this.myStub).to.eq(this.stub)
        })

        it('retries until assertions pass', function () {
          cy.on('command:retry', _.after(2, () => {
            this.myStub('foo')
          }))

          cy.get('@myStub').should('be.calledWith', 'foo')
        })

        describe('errors', () => {
          _.each([null, undefined, {}, [], 123], (value) => {
            it(`throws when passed: ${value}`, () => {
              expect(() => {
              // @ts-expect-error Testing invalid inputs
                cy.stub().as(value)
              }).to.throw('`cy.as()` can only accept a string.')
            })
          })

          it('throws on blank string', () => {
            expect(() => {
              cy.stub().as('')
            }).to.throw('`cy.as()` cannot be passed an empty string.')
          })

          _.each(['test', 'runnable', 'timeout', 'slow', 'skip', 'inspect'], (reserved) => {
            it(`throws on a reserved word: ${reserved}`, () => {
              expect(() => {
                cy.stub().as(reserved)
              }).to.throw(`\`cy.as()\` cannot be aliased as: \`${reserved}\`. This word is reserved.`)
            })
          })
        })
      })

      context('with dots', () => {
        beforeEach(function () {
          this.logs = []
          cy.on('log:added', (attrs, log) => {
            this.logs.push(log)
          })

          this.stub = cy.stub().as('my.stub')
        })

        it('returns stub', function () {
          expect(this.stub).to.have.property('callCount')
        })

        it('updates instrument log with alias', function () {
          expect(this.logs[0].get('alias')).to.eq('my.stub')
          expect(this.logs[0].get('aliasType')).to.eq('agent')
        })

        it('includes alias in invocation log', function () {
          this.stub()
          expect(this.logs[1].get('alias')).to.eql(['my.stub'])
          expect(this.logs[1].get('aliasType')).to.eq('agent')
        })

        it('includes alias in console props', function () {
          this.stub()
          const consoleProps = this.logs[1].get('consoleProps')()

          expect(consoleProps.props['Alias']).to.eql('my.stub')
        })

        it('updates the displayName of the agent', function () {
          expect(this['my.stub'].displayName).to.eq('my.stub')
        })

        it('stores the lookup as an alias', () => {
          expect(cy.state('aliases')['my.stub']).to.exist
        })

        it('assigns subject to runnable ctx', function () {
          expect(this['my.stub']).to.eq(this.stub)
        })

        it('retries until assertions pass', function () {
          cy.on('command:retry', _.after(2, () => {
            this['my.stub']('foo')
          }))

          cy.get('@my.stub').should('be.calledWith', 'foo')
        })

        describe('errors', () => {
          _.each([null, undefined, {}, [], 123], (value) => {
            it(`throws when passed: ${value}`, () => {
              expect(() => {
                // @ts-expect-error Testing invalid inputs
                cy.stub().as(value)
              }).to.throw('`cy.as()` can only accept a string.')
            })
          })

          it('throws on blank string', () => {
            expect(() => {
              cy.stub().as('')
            }).to.throw('`cy.as()` cannot be passed an empty string.')
          })

          _.each(['test', 'runnable', 'timeout', 'slow', 'skip', 'inspect'], (reserved) => {
            it(`throws on a reserved word: ${reserved}`, () => {
              expect(() => {
                cy.stub().as(reserved)
              }).to.throw(`\`cy.as()\` cannot be aliased as: \`${reserved}\`. This word is reserved.`)
            })
          })
        })
      })
    })

    describe('logging', () => {
      beforeEach(function () {
        this.logs = []
        this.agentLogs = []
        this.stubLogs = []

        cy.on('log:added', (attrs, log) => {
          if (attrs.instrument === 'agent') {
            this.agentLogs.push(log)
          }

          if (attrs.event) {
            this.stubLogs.push(log)
          }

          this.logs.push(log)
        })

        this.obj = { foo () {} }
        this.stub = cy.stub(this.obj, 'foo').returns('return value')
      })

      it('logs agent on creation', function () {
        expect(this.agentLogs[0].get('name')).to.eq('stub-1')
        expect(this.agentLogs[0].get('instrument')).to.eq('agent')
      })

      it('logs event for each invocation', function () {
        this.obj.foo('foo')
        expect(this.stubLogs.length).to.eq(1)
        expect(this.stubLogs[0].get('name')).to.eq('stub-1')
        expect(this.stubLogs[0].get('message')).to.eq('foo("foo")')
        expect(this.stubLogs[0].get('event')).to.be.true

        this.obj.foo('bar')
        expect(this.stubLogs.length).to.eq(2)
        expect(this.stubLogs[1].get('name')).to.eq('stub-1')
        expect(this.stubLogs[1].get('message')).to.eq('foo("bar")')
        expect(this.stubLogs[1].get('event')).to.be.true
      })

      it('increments callCount of agent log on each invocation', function () {
        expect(this.agentLogs[0].get('callCount')).to.eq(0)
        this.obj.foo('foo', 'bar')
        expect(this.agentLogs[0].get('callCount')).to.eq(1)
        this.obj.foo('foo', 'baz')
        expect(this.agentLogs[0].get('callCount')).to.eq(2)
      })

      it('resets unique name counter on restore', function () {
        expect(this.agentLogs[0].get('name')).to.eq('stub-1')

        Cypress.emit('test:before:run', {})

        cy.stub()

        expect(this.agentLogs[1].get('name')).to.eq('stub-1')
      })

      context('arg formatting', () => {
        beforeEach(function () {
          this.bigArray = [1, 2, 3, 4, 5]
          this.bigObject = { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1 }

          this.obj.foo('str', 5, true)
          this.obj.foo(null, undefined, [1, 2, 3])
          this.obj.foo({ g: 1 }, this.bigArray, this.bigObject)
          this.obj.foo(1, 2, 3, 4, 5)
        })

        context('in message', () => {
          it('formats args', function () {
            expect(this.logs[1].get('message')).to.eq('foo("str", 5, true)')
            expect(this.logs[2].get('message')).to.eq('foo(null, undefined, [1, 2, 3])')
            expect(this.logs[3].get('message')).to.eq('foo({g: 1}, Array[5], Object{6})')
          })

          it('truncates if more than 3 args', function () {
            expect(this.logs[4].get('message')).to.eq('foo(1, 2, 3, ...)')
          })
        })

        context('in assertion', () => {
          beforeEach(function () {
            cy.on('log:added', (attrs, log) => {
              this.lastLog = log
            })

            return null
          })

          it('formats string, number, boolean args', function () {
            expect(this.obj.foo).be.calledWith('str', 5, true)
            expect(this.lastLog.get('message')).to.include('expected foo to have been called with arguments "str", 5, true')
          })

          it('formats null, undefined, small array args', function () {
            expect(this.obj.foo).be.calledWith(null, undefined, [1, 2, 3])
            expect(this.lastLog.get('message')).to.include('expected foo to have been called with arguments null, undefined, [1, 2, 3]')
          })

          it('formats small object, big array, big object args', function () {
            expect(this.obj.foo).be.calledWith({ g: 1 }, this.bigArray, this.bigObject)
            expect(this.lastLog.get('message')).to.include('expected foo to have been called with arguments {g: 1}, Array[5], Object{6}')
          })

          it('does not include stack with calls when assertion fails', function (done) {
            cy.on('fail', () => {
              expect(this.lastLog.get('message')).to.include([
                '    foo("str", 5, true) => "return value"',
                '    foo(null, undefined, [1, 2, 3]) => "return value"',
                '    foo({g: 1}, Array[5], Object{6}) => "return value"',
                '    foo(1, 2, 3, 4, 5) => "return value"',
              ].join('\n'))

              done()
            })

            cy.wrap(null).then(function () {
              expect(this.obj.foo).to.be.calledWith(false, false, false)
            })
          })
        })
      })

      context('#consoleProps', () => {
        beforeEach(function () {
          this.stub.as('objFoo')
          this.context = {}
          this.obj.foo.call(this.context, 'foo', 'baz')
          this.obj.foo('foo', 'baz')
          this.consoleProps = this.logs[1].get('consoleProps')()
        })

        it('does not include \'error\' property', function () {
          expect(this.consoleProps.error).to.be.null
        })

        it('includes the event', function () {
          expect(this.consoleProps.name).to.eq('stub-1 called')
          expect(this.consoleProps.type).to.eq('event')
        })

        it('includes reference to stub', function () {
          expect(this.consoleProps.props['stub']).to.be.a('function')
        })

        it('includes call number', function () {
          expect(this.consoleProps.props['Call #']).to.eq(2)
        })

        it('includes alias', function () {
          expect(this.consoleProps.props['Alias']).to.eq('objFoo')
        })

        it('includes references to stubbed object', function () {
          expect(this.consoleProps.props['Stubbed Obj']).to.be.eq(this.obj)
        })

        it('includes arguments', function () {
          expect(this.consoleProps.props['Arguments']).to.eql(['foo', 'baz'])
        })

        it('includes context', function () {
          expect(this.consoleProps.props['Context']).to.eq(this.context)
        })

        it('includes return value', function () {
          expect(this.consoleProps.props['Returned']).to.eq('return value')
        })
      })
    })
  })

  context('.spy(obj)', () => {
    // typed as any because cy.spy(obj) has no typed overload
    const createLogger = (): any => {
      return {
        log (message: string) {
          return `real log: ${message}`
        },
        as () {
          return 'real as'
        },
      }
    }

    it('returns the object with every method spied and calling through', () => {
      const logger = createLogger()
      const keysBefore = Object.getOwnPropertyNames(logger)

      expect(cy.spy(logger)).to.eq(logger)
      expect(Object.getOwnPropertyNames(logger)).to.deep.eq(keysBefore)

      expect(logger.log('started')).to.eq('real log: started')
      expect(logger.as()).to.eq('real as')
      expect(logger.log).to.be.calledOnceWith('started')
      expect(logger.as).to.be.calledOnce
    })

    it('logs each call of a spied method under its own name', () => {
      const logs: Cypress.Log[] = []

      cy.on('log:added', (attrs, log) => {
        if (attrs.event) {
          logs.push(log)
        }
      })

      const logger = createLogger()

      cy.spy(logger)
      logger.log.as('log')
      logger.log('started')

      expect(logs.map((log) => log.get('message'))).to.deep.eq(['log("started")'])
      cy.get('@log').should('be.calledOnce')
    })
  })

  context('.spy(obj, \'method\')', () => {
    beforeEach(function () {
      this.logs = []
      cy.on('log:added', (attrs, log) => {
        return this.logs.push(log)
      })

      this.originalCalled = false
      this.obj = {
        foo: () => {
          this.originalCalled = true
        },
      }

      this.spy = cy.spy(this.obj, 'foo')
    })

    it('synchronously returns spy', function () {
      expect(this.spy).to.exist
      expect(this.spy.callCount).to.be.a('number')
    })

    it('proxies sinon spy', function () {
      this.obj.foo()

      expect(this.spy.callCount).to.eq(1)
    })

    it('does not replace method', function () {
      this.obj.foo()

      expect(this.originalCalled).to.be.true
    })

    it('can spy on constructors', () => {
      cy.spy(window, 'Notification').as('Notification')
      new Notification('Hello')

      cy.get('@Notification').should('have.been.calledWith', 'Hello')
    })

    // https://github.com/cypress-io/cypress/issues/15005
    it('reports a failed calledWith on a spy called with a JSON string', (done) => {
      const events = Array.from({ length: 5 }, (_, i) => {
        return { type: 'ui', message: `Payment form shown at step ${i + 1}`, sessionId: 'c9f1e2a4-7b3d-4e8a-9c61-2f5d8a0b7e13' }
      })
      const beacon = { send (_url: string, _body: string) {} }
      const start = Date.now()

      cy.on('fail', (err) => {
        expect(err.message).to.include('expected send to have been called with arguments "/log", "flush"')
        expect(err.message).to.include('The following calls were made:')
        // a backtracking stack parser takes minutes over the JSON call the
        // message lists, so the failure has to arrive soon after the timeout
        expect(Date.now() - start).to.be.lessThan(10000)

        done()
      })

      cy.spy(beacon, 'send').as('send')
      cy.then(() => beacon.send('/log', JSON.stringify(events)))
      cy.get('@send', { timeout: 100 }).should('have.been.calledWith', '/log', 'flush')
    })

    context('#as', () => {
      // same as cy.stub(), so just some smoke tests here
      beforeEach(function () {
        this.logs = []
        cy.on('log:added', (attrs, log) => {
          return this.logs.push(log)
        })

        this.spy = cy.spy().as('mySpy')
      })

      it('returns spy', function () {
        expect(this.spy).to.have.property('callCount')
      })

      it('updates instrument log with alias', function () {
        expect(this.logs[0].get('alias')).to.eq('mySpy')
        expect(this.logs[0].get('aliasType')).to.eq('agent')
      })
    })

    context('logging', () => {
      // same as cy.stub() except for name and type
      it('logs agent on creation', function () {
        expect(this.logs[0].get('name')).to.eq('spy-1')
        expect(this.logs[0].get('instrument')).to.eq('agent')
      })

      context('#consoleProps', () => {
        beforeEach(function () {
          this.obj.foo()
          this.consoleProps = this.logs[1].get('consoleProps')()
        })

        it('includes reference to spy', function () {
          expect(this.consoleProps.props['spy']).to.be.a('function')
        })

        it('includes references to spied object', function () {
          expect(this.consoleProps.props['Spied Obj']).to.be.eq(this.obj)
        })
      })
    })
  })

  context('assertion messages of an aliased agent', () => {
    beforeEach(function () {
      this.checkout = {
        submitOrder (_orderId: string) {},
      }
    })

    it('names a called spy by its alias when a negated assertion fails', function (done) {
      cy.on('fail', (err) => {
        expect(err.message).to.include('expected submitOrderSpy to not have been called at least once')

        done()
      })

      cy.spy(this.checkout, 'submitOrder').as('submitOrderSpy')
      cy.then(() => this.checkout.submitOrder('ORD-20481'))
      cy.get('@submitOrderSpy', { timeout: 100 }).should('not.have.been.called')
    })

    it('names a called stub by its alias when a negated assertion fails', function (done) {
      cy.on('fail', (err) => {
        expect(err.message).to.include('expected submitOrderStub to not have been called with arguments "ORD-20481"')

        done()
      })

      cy.stub(this.checkout, 'submitOrder').as('submitOrderStub')
      cy.then(() => this.checkout.submitOrder('ORD-20481'))
      cy.get('@submitOrderStub', { timeout: 100 }).should('not.have.been.calledWith', 'ORD-20481')
    })

    it('names a spy on a native method by its alias when a negated assertion fails', (done) => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('expected consoleError to not have been called at least once')

        done()
      })

      cy.window().then((win) => {
        cy.spy(win.console, 'error').as('consoleError')
        win.console.error('Failed to load resource: the server responded with a status of 500')
      })

      cy.get('@consoleError', { timeout: 100 }).should('not.have.been.called')
    })

    it('names a called spy by its alias in a passing assertion', function () {
      cy.on('log:added', (attrs, log) => {
        this.lastLog = log
      })

      cy.spy(this.checkout, 'submitOrder').as('submitOrderSpy')
      cy.then(() => this.checkout.submitOrder('ORD-20481'))
      cy.get('@submitOrderSpy').should('have.been.called').then(() => {
        expect(this.lastLog.get('message')).to.eq('expected submitOrderSpy to have been called at least once')
      })
    })

    it('names an aliased stub by the name given to a later .named()', function (done) {
      cy.on('fail', (err) => {
        expect(err.message).to.include('expected checkoutSubmit to not have been called at least once')

        done()
      })

      cy.stub(this.checkout, 'submitOrder').as('submitOrderStub').named('checkoutSubmit')
      cy.then(() => this.checkout.submitOrder('ORD-20481'))
      cy.get('@submitOrderStub', { timeout: 100 }).should('not.have.been.called')
    })

    it('names an aliased stub by its alias when a later .named() clears its name', function (done) {
      cy.on('fail', (err) => {
        expect(err.message).to.include('expected submitOrderStub to not have been called at least once')

        done()
      })

      cy.stub(this.checkout, 'submitOrder').as('submitOrderStub').named('')
      cy.then(() => this.checkout.submitOrder('ORD-20481'))
      cy.get('@submitOrderStub', { timeout: 100 }).should('not.have.been.called')
    })

    it('names the calls of an aliased spy by its alias when an assertion fails', function (done) {
      cy.on('fail', (err) => {
        expect(err.message).to.include('expected submitOrderSpy to have been called with arguments "ORD-77310"')
        expect(err.message).to.include('submitOrderSpy("ORD-20481")')

        done()
      })

      cy.spy(this.checkout, 'submitOrder').as('submitOrderSpy')
      cy.then(() => this.checkout.submitOrder('ORD-20481'))
      cy.get('@submitOrderSpy', { timeout: 100 }).should('have.been.calledWith', 'ORD-77310')
    })
  })
})
