// The cy.origin logging spec checks that cy.origin() groups its callback's commands under its own log. Without
// cy.origin there's no group, so its passing, command-failure and async-failure tests become checks that commands
// run in place on the cross-origin page are logged at the top level. Left out, since they need a cy.origin() log:
// 'logs cy.origin as group when failing with validation failure' and '... with serialization failure', and
// '#consoleProps', which reads the cy.origin() log's consoleProps.
describe('experimental driver: logging in a cross-origin AUT', { browser: '!webkit' }, () => {
  const { _ } = Cypress

  it('logs commands at the top level on a passing test', () => {
    const logs: any[] = []

    cy.on('log:added', (attrs) => {
      logs.push(attrs)
    })

    cy.visit('/fixtures/primary-origin.html')
    cy.get('a[data-cy="cross-origin-secondary-link"]').click()

    cy.get('[data-cy="dom-check"]').its('textContent')

    cy.log('after').should(() => {
      const getLog = _.find(logs, { name: 'get', message: '[data-cy="dom-check"]' })
      const itsLog = _.find(logs, { name: 'its', message: '.textContent' })
      const newUrlLog = _.find(logs, { name: 'new url' })
      const logLog = _.find(logs, { name: 'log' })

      expect(getLog.group).to.be.undefined
      expect(itsLog.group).to.be.undefined
      expect(newUrlLog.group).to.be.undefined
      expect(logLog.group).to.be.undefined
    })
  })

  it('logs commands at the top level when failing with a command failure', (done) => {
    const logs: any[] = []

    cy.on('log:added', (attrs, log) => {
      logs.push(log)
    })

    cy.on('fail', (err) => {
      const getLog = _.find(logs, (log) => _.isMatch(log.get(), { name: 'get', message: '[data-cy="dom-check"]' }))
      const failingGetLog = _.find(logs, (log) => _.isMatch(log.get(), { name: 'get', message: '#does-not-exist' }))

      expect(getLog.get('group')).to.be.undefined
      expect(getLog.get('state')).to.equal('passed')
      expect(failingGetLog.get('group')).to.be.undefined
      expect(failingGetLog.get('error')).to.equal(err)

      done()
    })

    cy.visit('/fixtures/primary-origin.html')
    cy.get('a[data-cy="cross-origin-secondary-link"]').click()

    cy.get('[data-cy="dom-check"]').its('textContent')
    cy.get('#does-not-exist', { timeout: 1 })

    cy.log('after')
  })

  it('logs commands at the top level when failing with an async failure', (done) => {
    const logs: any[] = []

    cy.on('log:added', (attrs) => {
      logs.push(attrs)
    })

    cy.on('fail', (err) => {
      const getLog = _.find(logs, { name: 'get', message: '[data-cy="dom-check"]' })

      expect(err.message).to.include('async error')
      expect(getLog.group).to.be.undefined

      done()
    })

    cy.visit('/fixtures/primary-origin.html')
    cy.get('a[data-cy="cross-origin-secondary-link"]').click()

    cy.get('[data-cy="dom-check"]').its('textContent')
    cy.evaluate(() => {
      setTimeout(() => {
        throw new Error('async error')
      })
    })

    // eslint-disable-next-line cypress/no-unnecessary-waiting -- keeps the test running long enough for the async error to fire
    cy.wait(300)

    cy.log('after')
  })
})
