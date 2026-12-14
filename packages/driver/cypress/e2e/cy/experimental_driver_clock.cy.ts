const CLOCK_PAGE = 'http://www.foobar.com:3500/fixtures/experimental-driver-isolation.html'
const NEW_YEAR = Date.UTC(2020, 0, 1)

describe('experimental driver: cy.clock', () => {
  it('freezes the AUT\'s time from before it loads', () => {
    cy.clock(NEW_YEAR)
    cy.visit(CLOCK_PAGE)
    cy.get('#loaded-at').should('have.text', String(NEW_YEAR))
  })

  it('ticks the AUT\'s timers', () => {
    cy.visit(CLOCK_PAGE)
    cy.clock()
    cy.get('#start-timer').click()
    cy.tick(999)
    cy.get('#timer-result').should('have.text', 'waiting')
    cy.tick(1)
    cy.get('#timer-result').should('have.text', 'fired')
  })

  it('sets the AUT\'s system time', () => {
    cy.visit(CLOCK_PAGE)
    cy.clock(0).then((clock) => {
      clock.setSystemTime(5000)
    })

    cy.get('#show-time').click()
    cy.get('#timer-result').should('have.text', 'now:5000')
  })

  it('returns the new time from clock.tick()', () => {
    cy.visit(CLOCK_PAGE)
    cy.clock(NEW_YEAR).then((clock) => {
      expect(clock.tick(1000)).to.equal(NEW_YEAR + 1000)
    })

    cy.get('#show-time').click()
    cy.get('#timer-result').should('have.text', `now:${NEW_YEAR + 1000}`)
  })

  it('sets the AUT\'s system time for the next command while a tick is still on its way', () => {
    cy.visit(CLOCK_PAGE)
    cy.clock(0).then((clock) => {
      clock.tick(1000)
      clock.setSystemTime(5000)
    })

    cy.get('#show-time').click()
    cy.get('#timer-result').should('have.text', 'now:5000')
  })

  it('updates clock.details() as soon as the clock is changed', () => {
    cy.visit(CLOCK_PAGE)
    cy.clock(0).then((clock) => {
      clock.setSystemTime(5000)
      // @ts-expect-error - `details()` is internal to the driver clock
      expect(clock.details().now).to.equal(5000)
      clock.tick(10)
      // @ts-expect-error - `details()` is internal to the driver clock
      expect(clock.details().now).to.equal(5010)
    })
  })

  it('throws invalid arguments from the clock\'s calls', () => {
    cy.clock().then((clock) => {
      // @ts-expect-error - an invalid argument on purpose
      expect(() => clock.setSystemTime('tomorrow')).to.throw('now should be milliseconds since UNIX epoch')
      expect(() => clock.tick(-1)).to.throw('Negative ticks are not supported')
    })
  })

  it('fails the next command with an error a timer threw during clock.tick()', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.include('timer boom')
      done()
    })

    cy.visit(CLOCK_PAGE)
    cy.clock()
    cy.get('#throw-from-timer').click()
    cy.clock().then((clock) => {
      clock.tick(1000)
    })

    cy.get('#page')
  })

  it('fails the test with an error a timer threw during clock.tick() at the end of the test', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.include('timer boom')
      done()
    })

    cy.visit(CLOCK_PAGE)
    cy.clock()
    cy.get('#throw-from-timer').click()
    cy.clock().then((clock) => {
      clock.tick(1000)
    })
  })

  it('fails cy.tick() with an error a timer threw', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.include('timer boom')
      done()
    })

    cy.visit(CLOCK_PAGE)
    cy.clock()
    cy.get('#throw-from-timer').click()
    cy.tick(1000)
  })

  it('restores the AUT\'s time for the next command', () => {
    cy.visit(CLOCK_PAGE)
    cy.clock(0).then((clock) => {
      clock.setSystemTime(5000)
      clock.restore()
    })

    cy.get('#show-time').click()
    cy.get('#timer-result').its('textContent').should((text) => {
      expect(Number(String(text).replace('now:', ''))).to.be.greaterThan(NEW_YEAR)
    })
  })

  it('restores the AUT\'s timers', () => {
    cy.visit(CLOCK_PAGE)
    cy.clock().then((clock) => {
      clock.restore()
    })

    cy.get('#start-timer').click()
    cy.get('#timer-result').should('have.text', 'fired')
  })

  it('ends with the clock still installed', () => {
    cy.clock(NEW_YEAR)
    cy.visit(CLOCK_PAGE)
    cy.get('#loaded-at').should('have.text', String(NEW_YEAR))
  })

  it('leaves the next test with real timers', () => {
    cy.visit(CLOCK_PAGE)
    cy.get('#loaded-at').should('not.have.text', String(NEW_YEAR))
  })
})
