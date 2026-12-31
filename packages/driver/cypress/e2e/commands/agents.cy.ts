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

  context('Cypress.sinon', () => {
    context('firstArg', () => {
      it('gives each call its first argument', () => {
        const sendInvite = cy.stub()

        sendInvite('jane.doe@example.com', { role: 'editor' })

        expect(sendInvite.firstCall.firstArg).to.eq('jane.doe@example.com')
      })

      it('gives a fake the first argument of its last call', () => {
        const onInvite = Cypress.sinon.fake()

        onInvite('jane.doe@example.com', { role: 'editor' })
        onInvite('sam.lee@example.com', { role: 'viewer' })

        // @ts-expect-error -- @types/sinon 9.0.9 declares firstArg on calls but not on fakes
        expect(onInvite.firstArg).to.eq('sam.lee@example.com')
      })
    })

    context('calledOnceWithMatch', () => {
      beforeEach(function () {
        this.saveProfile = cy.stub().named('saveProfile')
        this.saveProfile({ id: 4182, name: 'Jane Doe', email: 'jane.doe@example.com' })
      })

      it('passes the assertion for a single matching call', function () {
        Cypress.sinon.assert.calledOnceWithMatch(this.saveProfile, { id: 4182 })
      })

      it('fails the assertion once the matching call is made twice', function () {
        this.saveProfile({ id: 4182, name: 'Jane Doe', email: 'jane.doe@example.com' })

        expect(() => Cypress.sinon.assert.calledOnceWithMatch(this.saveProfile, { id: 4182 }))
        .to.throw('expected saveProfile to be called once and with match')
      })

      it('answers on the stub whether it was called once with a match', function () {
        expect(this.saveProfile.calledOnceWithMatch({ id: 4182 })).to.be.true
        expect(this.saveProfile.calledOnceWithMatch({ id: 9921 })).to.be.false

        this.saveProfile({ id: 4182, name: 'Jane Doe', email: 'jane.doe@example.com' })

        expect(this.saveProfile.calledOnceWithMatch({ id: 4182 })).to.be.false
      })
    })

    context('match.json', () => {
      beforeEach(function () {
        this.setItem = cy.stub()
      })

      it('matches a string argument by its parsed JSON', function () {
        this.setItem('cart', JSON.stringify({ items: [{ sku: 'SKU-1042', quantity: 2 }], total: 59.98 }))

        // @ts-expect-error -- @types/sinon 9.0.9 doesn't declare match.json
        expect(this.setItem).to.be.calledWith('cart', Cypress.sinon.match.json({
          items: [{ sku: 'SKU-1042', quantity: 2 }],
          total: Cypress.sinon.match.number,
        }))
      })

      it('does not match a value that only part of the JSON equals', function () {
        this.setItem('cart', JSON.stringify({ items: [{ sku: 'SKU-1042', quantity: 2 }], total: 59.98 }))

        // @ts-expect-error -- @types/sinon 9.0.9 doesn't declare match.json
        expect(this.setItem).not.to.be.calledWith('cart', Cypress.sinon.match.json({ total: 59.98 }))
      })

      it('does not match a string that is not JSON', function () {
        this.setItem('cart', String({ items: [] }))

        // @ts-expect-error -- @types/sinon 9.0.9 doesn't declare match.json
        expect(this.setItem).not.to.be.calledWith('cart', Cypress.sinon.match.json({ items: [] }))
      })
    })

    it('names a spy by its property even when its object has a throwing getter', () => {
      const connection = {}

      Object.defineProperty(connection, 'socket', {
        enumerable: true,
        get () {
          throw new Error('Connection is closed')
        },
      })

      const send = cy.spy()

      Object.assign(connection, { send })
      send.call(connection, 'ping')

      expect(String(send)).to.eq('send')
    })

    // patches/@sinonjs+samsam+5.3.1.dev.patch keeps symbol keys out of object matching
    it('ignores symbol keys when matching an object', () => {
      const requestId = Symbol('requestId')
      const track = cy.stub()

      track({ event: 'checkout', [requestId]: 'req-8d41f2' })

      expect(track).to.be.calledWithMatch({ event: 'checkout', [requestId]: 'req-5c09e7' })
    })

    // patches/sinon+10.0.0.dev.patch keeps sinon from quoting the recorded args to build its diff
    context('when a Cypress.sinon.assert fails', () => {
      beforeEach(function () {
        this.submitOrder = cy.stub().named('submitOrder')
        this.submitOrder('ORD-20481')
      })

      it('keeps the recorded args unchanged', function () {
        expect(() => Cypress.sinon.assert.calledWith(this.submitOrder, 'ORD-77310')).to.throw()

        expect(this.submitOrder.firstCall.args).to.deep.eq(['ORD-20481'])
        expect(this.submitOrder).to.be.calledWith('ORD-20481')
      })

      it('quotes a string once in the call diff', function () {
        expect(() => Cypress.sinon.assert.calledWith(this.submitOrder, 'ORD-77310'))
        .to.throw('expected submitOrder to be called with arguments')
        .with.property('message')
        .that.includes('"ORD-20481"')
        .and.not.includes('\\"ORD-20481\\"')
      })
    })

    it('removes a stubbed getter from the instance when restored', () => {
      class Account {
        get plan () {
          return 'free'
        }
      }
      const account = new Account()
      const planStub = cy.stub(account, 'plan').get(() => 'enterprise')

      expect(account.plan).to.eq('enterprise')

      planStub.restore()

      expect(account.plan).to.eq('free')
      expect(account).not.to.have.ownProperty('plan')
    })
  })
})
