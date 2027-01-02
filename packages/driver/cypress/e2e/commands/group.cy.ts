describe('src/cy/commands/group', () => {
  beforeEach(function () {
    this.logs = []

    cy.on('log:added', (attrs, log) => {
      this.logs.push(log)
    })

    return null
  })

  const logNamed = (logs, name: string) => logs.find((log) => log.get('name') === name)

  it('nests the logs of the commands in the callback under the group', function () {
    cy.group('Sign in as Avery Brooks', () => {
      cy.wrap({ email: 'avery.brooks@example.com' })
      cy.log('signed in')
    })

    cy.then(function () {
      const groupLog = logNamed(this.logs, 'group')
      const wrapLog = logNamed(this.logs, 'wrap')
      const logLog = logNamed(this.logs, 'log')

      expect(groupLog.get('message')).to.eq('Sign in as Avery Brooks')
      expect(groupLog.get('type')).to.eq('parent')
      expect(groupLog.get('groupStart')).to.be.true
      expect(wrapLog.get('group')).to.eq(groupLog.get('id'))
      expect(logLog.get('group')).to.eq(groupLog.get('id'))
    })
  })

  it('ends the group before the commands chained after it', function () {
    cy.group('Load the cart', () => {
      cy.wrap({ items: 3 })
    }).then(() => {
      cy.log('after the group')
    })

    cy.then(function () {
      const groupLog = logNamed(this.logs, 'group')

      expect(logNamed(this.logs, 'wrap').get('group')).to.eq(groupLog.get('id'))
      expect(logNamed(this.logs, 'log').get('group')).to.be.undefined
    })
  })

  it('nests a group inside another group', function () {
    cy.group('Checkout', () => {
      cy.group('Enter the shipping address', () => {
        cy.wrap('221B Baker Street')
      })
    })

    cy.then(function () {
      const [outer, inner] = this.logs.filter((log) => log.get('name') === 'group')
      const wrapLog = logNamed(this.logs, 'wrap')

      expect(inner.get('group')).to.eq(outer.get('id'))
      expect(wrapLog.get('group')).to.eq(inner.get('id'))
      expect(wrapLog.get('groupLevel')).to.eq(2)
    })
  })

  it('stays pending until the last command in the callback has run', function () {
    cy.group('Place the order', () => {
      cy.then(function () {
        expect(logNamed(this.logs, 'group').get('state')).to.eq('pending')
      })
    })

    cy.then(function () {
      expect(logNamed(this.logs, 'group').get('state')).to.eq('passed')
    })
  })

  it('starts open by default', function () {
    cy.group('Open the menu', () => {
      cy.wrap('menu')
    })

    cy.then(function () {
      expect(logNamed(this.logs, 'group').get('defaultCollapsedState')).to.eq('open')
    })
  })

  it('starts collapsed with { collapsed: true }', function () {
    cy.group('Open the menu', { collapsed: true }, () => {
      cy.wrap('menu')
    })

    cy.then(function () {
      expect(logNamed(this.logs, 'group').get('defaultCollapsedState')).to.eq('closed')
    })
  })

  it('shows the label with no keyword before it by default', function () {
    cy.group('Add a product to the cart', () => {
      cy.wrap('sku-48213')
    })

    cy.then(function () {
      expect(logNamed(this.logs, 'group').get('displayName')).to.eq('')
    })
  })

  it('shows the displayName before the label', function () {
    cy.group('Add a product to the cart', { displayName: 'step' }, () => {
      cy.wrap('sku-48213')
    })

    cy.then(function () {
      expect(logNamed(this.logs, 'group').get('displayName')).to.eq('step')
    })
  })

  it('prints the consoleProps it is given', function () {
    cy.group('Seed the database', { consoleProps: () => ({ Users: 12 }) }, () => {
      cy.wrap('seeded')
    })

    cy.then(function () {
      expect(logNamed(this.logs, 'group').invoke('consoleProps').props).to.deep.eq({ Users: 12 })
    })
  })

  it('does not log the group or nest its commands with { log: false }', function () {
    cy.group('Reset the session', { log: false }, () => {
      cy.wrap('reset')
    })

    cy.then(function () {
      expect(logNamed(this.logs, 'group')).to.be.undefined
      expect(logNamed(this.logs, 'wrap').get('group')).to.be.undefined
    })
  })

  it('yields the subject of the last command in the callback', () => {
    cy.group('Fetch the order', () => {
      cy.wrap({ id: 'ord_7Hq2LmX9' })
    }).should('deep.eq', { id: 'ord_7Hq2LmX9' })
  })

  it('yields the subject of a chain the callback returns', () => {
    cy.group('Fetch the order total', () => {
      return cy.wrap({ total: 42.5 }).its('total')
    }).should('eq', 42.5)
  })

  describe('errors', { defaultCommandTimeout: 100 }, () => {
    it('marks the group as failed when a command in it fails', function (done) {
      cy.on('fail', (err) => {
        const groupLog = logNamed(this.logs, 'group')

        expect(err.message).to.include('expected 10 to equal 11')
        expect(groupLog.get('state')).to.eq('failed')

        done()
      })

      cy.group('Check the cart total', () => {
        cy.wrap({ total: 10 }).its('total').should('eq', 11)
      })
    })

    it('marks every enclosing group as failed', function (done) {
      cy.on('fail', () => {
        const groups = this.logs.filter((log) => log.get('name') === 'group')

        expect(groups.map((log) => log.get('state'))).to.deep.eq(['failed', 'failed'])

        done()
      })

      cy.group('Checkout', () => {
        cy.group('Apply the discount code', () => {
          cy.wrap({ code: 'SPRING25' }).its('percentOff')
        })
      })
    })

    it('leaves a group that already ended as passed when a later command fails', function (done) {
      cy.on('fail', () => {
        expect(logNamed(this.logs, 'group').get('state')).to.eq('passed')

        done()
      })

      cy.group('Load the cart', () => {
        cy.wrap({ items: 3 })
      })

      cy.wrap({ items: 3 }).its('coupon')
    })

    it('throws when the label is not a string', function (done) {
      cy.on('fail', (err) => {
        expect(err.message).to.eq('`cy.group()` must be passed a string as its first argument. You passed: `42`')
        expect(err.docsUrl).to.eq('https://on.cypress.io/group')

        done()
      })

      // @ts-expect-error testing an invalid label
      cy.group(42, () => {})
    })

    it('throws when there is no callback', function (done) {
      cy.on('fail', (err) => {
        expect(err.message).to.eq('`cy.group()` must be passed a function as its last argument.')
        expect(err.docsUrl).to.eq('https://on.cypress.io/group')

        done()
      })

      // @ts-expect-error testing a missing callback
      cy.group('Sign in', { collapsed: true })
    })
  })

  describe('groups started with Cypress.log', () => {
    it('nests the logs after a groupStart log under it until endGroup() runs', function () {
      let header: Cypress.Log | undefined

      cy.then(() => {
        header = Cypress.log({ name: 'createTodo', message: 'Buy oat milk', groupStart: true })

        cy.wrap('Buy oat milk')
        cy.then(() => header?.endGroup())
      })

      cy.log('after the group')

      cy.then(function () {
        expect(logNamed(this.logs, 'wrap').get('group')).to.eq(header?.get('id'))
        expect(logNamed(this.logs, 'log').get('group')).to.be.undefined
      })
    })

    it('ends the group after a groupEnd log, which is the group\'s last entry', function () {
      let header: Cypress.Log | undefined

      cy.then(() => {
        header = Cypress.log({ name: 'seedDatabase', message: '3 users', groupStart: true })

        cy.wrap(3)
        cy.then(() => {
          Cypress.log({ name: 'seeded', message: '3 users', groupEnd: true })
        })
      })

      cy.log('after the group')

      cy.then(function () {
        expect(logNamed(this.logs, 'seeded').get('group')).to.eq(header?.get('id'))
        expect(logNamed(this.logs, 'log').get('group')).to.be.undefined
      })
    })

    it('passes defaultCollapsedState on to the Command Log', () => {
      cy.then(() => {
        const header = Cypress.log({ name: 'createTodo', groupStart: true, defaultCollapsedState: 'closed' })

        header?.endGroup()

        expect(header?.get('defaultCollapsedState')).to.eq('closed')
      })
    })

    it('ends the group when a command in it fails', { defaultCommandTimeout: 100 }, function (done) {
      let header: Cypress.Log | undefined

      cy.on('fail', () => {
        expect(logNamed(this.logs, 'wrap').get('group')).to.eq(header?.get('id'))
        expect(Cypress.state('logGroupIds')).to.be.empty

        done()
      })

      cy.then(() => {
        header = Cypress.log({ name: 'createTodo', message: 'Buy oat milk', groupStart: true })

        cy.wrap({ title: 'Buy oat milk' }).its('dueDate')
      })
    })

    // these two run in order: the first leaves its group open for the second to check
    describe('a group that is never ended', () => {
      it('stays open until the end of its test', function () {
        cy.then(() => {
          Cypress.log({ name: 'createTodo', message: 'Buy oat milk', groupStart: true })
        })

        cy.log('still in the group')

        cy.then(function () {
          expect(logNamed(this.logs, 'log').get('group')).to.eq(logNamed(this.logs, 'createTodo').get('id'))
        })
      })

      it('does not carry over into the next test', function () {
        cy.log('back at the top level')

        cy.then(function () {
          expect(logNamed(this.logs, 'log').get('group')).to.be.undefined
        })
      })
    })
  })
})
