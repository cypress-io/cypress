describe('testTimeout', () => {
  it('fails the running command the way a command timeout does', { testTimeout: 200 }, () => {
    const logs: Cypress.Log[] = []

    cy.on('log:added', (attrs, log) => {
      logs.push(log)
    })

    cy.on('fail', (err) => {
      const waitLog = logs.find((log) => log.get('name') === 'wait')

      expect(err.message).to.include('ran longer than `testTimeout` (`200ms`)')
      expect(waitLog?.get('state')).to.eq('failed')
      expect(waitLog?.get('error')).to.eq(err)
    })

    // eslint-disable-next-line cypress/no-unnecessary-waiting -- the wait has to outlast testTimeout to be the command the limit fails
    cy.wait(1000)
  })

  it('fails a command still waiting for the page to settle', { testTimeout: 200, pageLoadTimeout: 2000 }, () => {
    const logs: Cypress.Log[] = []

    cy.on('log:added', (attrs, log) => {
      logs.push(log)
    })

    cy.on('fail', (err) => {
      const wrapLog = logs.find((log) => log.get('name') === 'wrap')

      expect(err.message).to.include('ran longer than `testTimeout` (`200ms`)')
      expect(wrapLog?.get('state')).to.eq('failed')
      expect(wrapLog?.get('error')).to.eq(err)
    })

    cy.then(() => {
      cy.isStable(false, 'beforeunload')
    })

    cy.wrap(null)
  })

  it('leaves a test without a limit to run as long as it takes', () => {
    expect(Cypress.config('testTimeout')).to.eq(0)

    // eslint-disable-next-line cypress/no-unnecessary-waiting -- the test has to take time for a limit to cut it short
    cy.wait(300)
  })

  describe('with defaultCommandTimeout', () => {
    const appendLater = (id: string, ms: number) => {
      cy.document().then((doc) => {
        setTimeout(() => {
          const el = doc.createElement('div')

          el.id = id
          doc.body.append(el)
        }, ms)
      })
    }

    it('fails a command with its own timeout when that comes first', { defaultCommandTimeout: 200, testTimeout: 2000 }, () => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('Timed out retrying after 200ms')
        expect(err.message).not.to.include('testTimeout')
      })

      cy.get('#never-added')
    })

    it('fails a command with testTimeout when that comes first', { defaultCommandTimeout: 2000, testTimeout: 200 }, () => {
      cy.on('fail', (err) => {
        expect(err.message).to.include('ran longer than `testTimeout` (`200ms`)')
        expect(err.message).not.to.include('Timed out retrying')
      })

      cy.get('#never-added')
    })

    // Each command's own timeout starts over when it begins, but testTimeout
    // keeps counting across commands.
    it('fails once commands that each finish within defaultCommandTimeout add up past testTimeout', { defaultCommandTimeout: 1500, testTimeout: 1000 }, () => {
      const found: string[] = []

      cy.on('fail', (err) => {
        expect(err.message).to.include('ran longer than `testTimeout` (`1000ms`)')
        expect(found).to.deep.eq(['first', 'second'])
      })

      for (const id of ['first', 'second', 'third']) {
        appendLater(id, 400)
        cy.get(`#${id}`).then(() => {
          found.push(id)
        })
      }

      cy.then(() => {
        throw new Error('testTimeout should have failed the test before every element was found')
      })
    })
  })
})
