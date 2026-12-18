context('experimental driver: log in a cross-origin AUT', { browser: '!webkit' }, () => {
  let logs: any = []
  let lastTestLogId = ''

  const findLog = (attrs: Record<string, unknown>) => logs.find((log) => Cypress._.isMatch(log.get(), attrs))

  beforeEach(() => {
    logs = []

    cy.on('log:added', (attrs, log) => {
      logs.push(log)
    })

    cy.visit('/fixtures/primary-origin.html')
    cy.get('a[data-cy="dom-link"]').click()
    cy.location('host').should('equal', 'www.foobar.com:3500')
  })

  it('logs in primary and secondary origins', () => {
    cy.log('test log in cy.origin').then(() => {
      const log = findLog({ name: 'log', message: 'test log in cy.origin' })

      expect(log, 'cy.log log').to.exist
      lastTestLogId = log.get('id')
    })
  })

  it('has a different id in a second test', () => {
    cy.log('test log in cy.origin').then(() => {
      const log = findLog({ name: 'log', message: 'test log in cy.origin' })

      expect(log, 'cy.log log').to.exist
      expect(log.get('id')).to.not.equal(lastTestLogId)
    })
  })

  // 'primary origin does not override secondary origins timestamps' is left out: it checks that the
  // spec bridge's log timestamps survive the trip to the primary origin, and logs no longer make that trip

  it('does not send hidden logs to primary origin when protocol is disabled', function () {
    cy.state('isProtocolEnabled', false)
    cy.on('_log:added', (attrs, log) => {
      this.hiddenLog = log
    })

    cy.get('#select-maps').select('train', { log: false })

    cy.then(() => {
      const getLog = findLog({ name: 'get', message: '#select-maps' })

      expect(getLog, 'get log').to.exist
      expect(getLog.get('hidden'), 'log hidden').to.be.false
      expect(findLog({ name: 'select' }), 'select log').to.be.undefined

      expect(this.hiddenLog).to.be.undefined
    })
  })

  it('handles sending hidden logs to primary origin when protocol enabled', function () {
    cy.state('isProtocolEnabled', true)
    cy.on('_log:added', (attrs, log) => {
      this.hiddenLog = log
    })

    cy.get('#select-maps').select('train', { log: false })

    cy.then(() => {
      const getLog = findLog({ name: 'get', message: '#select-maps' })

      expect(getLog, 'get log').to.exist
      expect(getLog.get('hidden'), 'log hidden').to.be.false
      expect(this.hiddenLog).to.be.ok
      expect(this.hiddenLog.get('name'), 'log name').to.eq('select')
      expect(this.hiddenLog.get('hidden'), 'log hidden').to.be.true
    })
  })

  // 'creates expected snapshots for log' is left out: it checks that logs the spec bridge creates without
  // snapshots reach the primary origin without any, and in place a log gets the same snapshots as any other
})
