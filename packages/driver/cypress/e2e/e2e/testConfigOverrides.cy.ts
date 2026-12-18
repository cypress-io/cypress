import { byDriver } from '../../support/driver'

// Cypress resolves user-defined config values alongside its own, but `Cypress.Config`
// enumerates only the options Cypress owns. Read the user-defined ones back through here.
const userConfig = () => Cypress.config() as Record<string, any>

describe('per-test config', () => {
  const testState = {
    ranFirefox: false,
    ranChrome: false,
    ranChromeForTesting: false,
    ranChromium: false,
    ranElectron: false,
    ranWebKit: false,
  }

  after(function () {
    if (hasOnly(this.currentTest)) return

    const { name } = Cypress.browser

    expect(testState).deep.eq({
      ranChrome: name === 'chrome',
      ranChromeForTesting: name === 'chrome-for-testing',
      ranChromium: name === 'chromium',
      ranFirefox: name === 'firefox',
      ranElectron: name === 'electron',
      ranWebKit: name === 'webkit',
    })
  })

  it('set various config values', {
    defaultCommandTimeout: 200,
    expose: {
      FOO_VALUE: 'foo',
    },
  }, () => {
    cy.visit('/fixtures/generic.html')
    expect(Cypress.config().defaultCommandTimeout).eq(200)
    expect(Cypress.config('defaultCommandTimeout')).eq(200)
    expect(Cypress.expose('FOO_VALUE')).eq('foo')
  })

  it('does not leak various config values', {
  }, () => {
    expect(Cypress.config().defaultCommandTimeout).not.eq(200)
    expect(Cypress.config('defaultCommandTimeout')).not.eq(200)
    expect(Cypress.expose('FOO_VALUE')).not.eq('foo')
  })

  it('can set viewport', {
    viewportWidth: 400,
    viewportHeight: 200,
  }, () => {
    expect(Cypress.config().viewportHeight).eq(200)
    expect(Cypress.config().viewportWidth).eq(400)
  })

  it('can specify only run in chrome', {
    browser: 'chrome',
  }, () => {
    testState.ranChrome = true
    expect(Cypress.browser.name).eq('chrome')
  })

  it('can specify only run in chrome for testing', {
    browser: 'chrome-for-testing',
  }, () => {
    testState.ranChromeForTesting = true
    expect(Cypress.browser.name).eq('chrome-for-testing')
  })

  it('can specify only run in chromium', {
    browser: 'chromium',
  }, () => {
    testState.ranChromium = true
    expect(Cypress.browser.family).eq('chromium')
  })

  it('can specify only run in firefox', {
    browser: 'firefox',
  }, () => {
    testState.ranFirefox = true
    expect(Cypress.browser.name).eq('firefox')
  })

  it('can specify only run in electron', {
    browser: 'electron',
  }, () => {
    testState.ranElectron = true
    expect(Cypress.browser.name).eq('electron')
  })

  it('can specify only run in webkit', {
    browser: 'webkit',
  }, () => {
    testState.ranWebKit = true
    expect(Cypress.browser.name).eq('webkit')
  })

  describe('mutating global config via Cypress.config and Cypress.expose', () => {
    it('1/2 global config and expose', {
      defaultCommandTimeout: 1234,
      expose: {
        FOO: '0',
      },
    }, () => {
      Cypress.config('responseTimeout', 1111)
      expect(Cypress.config('responseTimeout')).eq(1111)
      expect(Cypress.config('defaultCommandTimeout')).eq(1234)

      Cypress.expose('BAR', '1')
      expect(Cypress.expose('FOO')).eq('0')
      expect(Cypress.expose('BAR')).eq('1')
    })

    it('2/2 global config and expose', () => {
      expect(Cypress.config('responseTimeout')).eq(1111)
      expect(Cypress.config('defaultCommandTimeout')).eq(4000)

      expect(Cypress.expose('FOO')).eq(undefined)
      expect(Cypress.expose('BAR')).eq('1')
    })
  })

  describe('in beforeEach', () => {
    it('set various config values', {
      defaultCommandTimeout: 200,
      expose: {
        FOO_VALUE: 'foo',
      },
    }, () => {
      expect(Cypress.config().defaultCommandTimeout).eq(200)
      expect(Cypress.config('defaultCommandTimeout')).eq(200)
      expect(Cypress.expose('FOO_VALUE')).eq('foo')
    })

    beforeEach(() => {
      expect(Cypress.config().defaultCommandTimeout).eq(200)
      expect(Cypress.config('defaultCommandTimeout')).eq(200)
      expect(Cypress.expose('FOO_VALUE')).eq('foo')
    })
  })

  describe('in afterEach', () => {
    it('set various config values', {
      defaultCommandTimeout: 200,
      expose: {
        FOO_VALUE: 'foo',
      },
    }, () => {
      expect(Cypress.config().defaultCommandTimeout).eq(200)
      expect(Cypress.config('defaultCommandTimeout')).eq(200)
      expect(Cypress.expose('FOO_VALUE')).eq('foo')
    })

    afterEach(() => {
      expect(Cypress.config().defaultCommandTimeout).eq(200)
      expect(Cypress.config('defaultCommandTimeout')).eq(200)
      expect(Cypress.expose('FOO_VALUE')).eq('foo')
    })
  })

  describe('in suite', () => {
    describe('config in suite', {
      defaultCommandTimeout: 200,
    }, () => {
      it('applies suite config to the first test', () => {
        expect(Cypress.config().defaultCommandTimeout).eq(200)
      })

      it('applies suite config to the second test', () => {
        expect(Cypress.config().defaultCommandTimeout).eq(200)
      })

      it('applies suite config to the third test', () => {
        expect(Cypress.config().defaultCommandTimeout).eq(200)
      })
    })
  })

  describe('in suite (context)', () => {
    context('config in suite', {
      defaultCommandTimeout: 200,
    }, () => {
      it('applies suite config to the first test', () => {
        expect(Cypress.config().defaultCommandTimeout).eq(200)
      })

      it('applies suite config to the second test', () => {
        expect(Cypress.config().defaultCommandTimeout).eq(200)
      })

      it('applies suite config to the third test', () => {
        expect(Cypress.config().defaultCommandTimeout).eq(200)
      })
    })
  })

  describe('in nested suite', () => {
    describe('config in suite', {
      foo: true,
      defaultCommandTimeout: 200,
    } as Cypress.SuiteConfigOverrides, () => {
      it('has config.foo', () => {
        expect(userConfig().foo).ok
        expect(userConfig().defaultCommandTimeout).eq(200)
      })

      describe('inner suite', {
        bar: true,
      } as Cypress.SuiteConfigOverrides, () => {
        it('has config.bar', () => {
          expect(userConfig().bar).ok
        })

        it('has config.bar and config.foo', () => {
          expect(userConfig().bar).ok
          expect(userConfig().foo).ok
          expect(userConfig().defaultCommandTimeout).eq(200)
        })
      })
    })
  })

  describe('in double nested suite', () => {
    describe('config in suite', {
      foo: true,
    } as Cypress.SuiteConfigOverrides, () => {
      describe('inner suite', { bar: true } as Cypress.SuiteConfigOverrides, () => {
        it('has config.bar', () => {
          expect(userConfig().bar).ok
          expect(userConfig().foo).ok
        })
      })
    })
  })

  describe('in multiple nested suites', {
    foo: false,
  } as Cypress.SuiteConfigOverrides, () => {
    describe('config in suite', {
      foo: true,
    } as Cypress.SuiteConfigOverrides, () => {
      describe('inner suite 1', { bar: true } as Cypress.SuiteConfigOverrides, () => {
        it('has config.bar', () => {
          expect(userConfig().bar).ok
          expect(userConfig().foo).ok
        })
      })

      describe('inner suite 2', { baz: true } as Cypress.SuiteConfigOverrides, () => {
        it('has config.baz', () => {
          expect(userConfig().bar).not.ok
          expect(userConfig().baz).ok
          expect(userConfig().foo).ok
        })
      })

      describe('inner suite 3', () => {
        it('has only config.foo', () => {
          expect(userConfig().bar).not.ok
          expect(userConfig().baz).not.ok
          expect(userConfig().foo).ok
        })
      })
    })
  })

  describe('in multiple nested suites without outer config', () => {
    describe('config in suite', {
      foo: true,
    } as Cypress.SuiteConfigOverrides, () => {
      describe('inner suite 1', { bar: true } as Cypress.SuiteConfigOverrides, () => {
        it('has config.bar', () => {
          expect(userConfig().bar).ok
          expect(userConfig().foo).ok
        })
      })

      describe('inner suite 2', { baz: true } as Cypress.SuiteConfigOverrides, () => {
        it('has config.baz', () => {
          expect(userConfig().bar).not.ok
          expect(userConfig().baz).ok
          expect(userConfig().foo).ok
        })
      })
    })
  })

  describe('empty config', {}, () => {
    it('empty config in test', {}, () => {
      expect(true).ok
    })
  })

  specify('works with it & specify', { defaultCommandTimeout: 100 }, () => {
    expect(Cypress.config().defaultCommandTimeout).eq(100)
  })

  describe('config changes after run', () => {
    let defaultCommandTimeout: number

    it('1/2', {
      defaultCommandTimeout: 1234,
    }, () => {
      cy.on('test:after:run', () => {
        defaultCommandTimeout = Cypress.config('defaultCommandTimeout')
      })
    })

    it('2/2', () => {
      expect(defaultCommandTimeout).eq(1234)
    })
  })

  describe('xit, xdescribe', () => {
    xit('xit should be skipped', {}, () => {})

    xspecify('xspecify should be skipped', {}, () => {})

    xdescribe('xdescribe suite should be skipped', {}, () => {
      it('skipped')
    })

    xcontext('xcontext suite should be skipped', {}, () => {
      it('skipped')
    })

    describe('non-skipped test', () => {
      it('foo', () => {})
    })

    after(function () {
      expect(this.currentTest?.parent?.parent?.tests).length(2)
      expect(this.currentTest?.parent?.parent?.tests[0]).property('state', 'pending')
      expect(this.currentTest?.parent?.parent?.tests[1]).property('state', 'pending')
      expect(this.currentTest?.parent?.parent?.suites[0].tests[0]).property('state', 'pending')
      expect(this.currentTest?.parent?.parent?.suites[1].tests[0]).property('state', 'pending')
    })
  })
})

describe('viewport', () => {
  // https://github.com/cypress-io/cypress/issues/7631
  it('can set viewport in testConfigOverrides', { viewportWidth: 200, viewportHeight: 100 }, () => {
    cy.visit('/fixtures/generic.html')
    byDriver({
      legacy: () => {
        cy.window().then((win) => {
          expect(win.innerWidth).eq(200)
          expect(win.innerHeight).eq(100)
        })
      },
      experimental: () => {
        cy.evaluate(() => [window.innerWidth, window.innerHeight]).should('deep.eq', [200, 100])
      },
    })
  })

  it('viewport does not leak between tests', () => {
    cy.visit('/fixtures/generic.html')
    byDriver({
      legacy: () => {
        cy.window().then((win) => {
          expect(win.innerWidth).eq(1000)
          expect(win.innerHeight).eq(660)
        })
      },
      experimental: () => {
        cy.evaluate(() => [window.innerWidth, window.innerHeight]).should('deep.eq', [1000, 660])
      },
    })
  })
})

describe('testConfigOverrides baseUrl @slow', () => {
  it('visit 1', { baseUrl: 'http://localhost:3501' }, () => {
    cy.visit('/fixtures/generic.html')
    cy.url().should('eq', 'http://localhost:3501/fixtures/generic.html')
  })

  it('visit 2', { baseUrl: 'http://localhost:3500' }, () => {
    cy.visit('/fixtures/generic.html')
    cy.url().should('eq', 'http://localhost:3500/fixtures/generic.html')
  })
})

// `TestConfigOverrides` types only the options a test may override, so the calls naming
// the ones this suite rejects are type errors as well as runtime ones.
describe('cannot set override configuration options that', () => {
  afterEach(() => {
    window.top!.__cySkipValidateConfig = true
  })

  it('throws if mutating read-only config with Cypress.config()', (done) => {
    window.top!.__cySkipValidateConfig = false
    cy.once('fail', (err) => {
      expect(err.message).to.include('`Cypress.config()` can never override `chromeWebSecurity` because it is a read-only configuration option')
      done()
    })

    // @ts-expect-error - deliberately sets a config value that cannot be overridden at runtime
    Cypress.config('chromeWebSecurity', false)
  })

  it('throws if mutating viewportWidth with Cypress.config() during test execution', (done) => {
    window.top!.__cySkipValidateConfig = false
    cy.once('fail', (err) => {
      expect(err.message).to.include('`Cypress.config()` cannot override `viewportWidth` during test execution')
      done()
    })

    Cypress.config('viewportWidth', 200)
  })

  it('throws if mutating viewportHeight with Cypress.config() during test execution', (done) => {
    window.top!.__cySkipValidateConfig = false
    cy.once('fail', (err) => {
      expect(err.message).to.include('`Cypress.config()` cannot override `viewportHeight` during test execution')
      done()
    })

    Cypress.config('viewportHeight', 100)
  })

  it('throws if mutating blockHosts with Cypress.config() during test execution', (done) => {
    window.top!.__cySkipValidateConfig = false
    cy.once('fail', (err) => {
      expect(err.message).to.include('`Cypress.config()` cannot override `blockHosts` during test execution')
      done()
    })

    Cypress.config('blockHosts', 'example.com')
  })

  it('throws if mutating env with Cypress.config()', (done) => {
    window.top!.__cySkipValidateConfig = false
    cy.once('fail', (err) => {
      expect(err.message).to.include('Overriding the `env` configuration was removed in Cypress version 16.0.0')
      expect(err.message).to.include('https://on.cypress.io/cypress-env-migration')
      done()
    })

    // @ts-expect-error - deliberately sets a config value that cannot be overridden at runtime
    Cypress.config('env', { FOO: 'bar' })
  })

  it('does not throw for non-Cypress config values', () => {
    expect(() => {
      // @ts-expect-error - deliberately sets a non-Cypress config key
      Cypress.config('foo', 'bar')
    }).to.not.throw()
  })
})

function hasOnly (test: Mocha.Test | undefined) {
  let curSuite = test?.parent
  let hasOnly = false

  while (curSuite) {
    // Mocha tracks `.only` registrations on private fields, reachable only by element access.
    if (curSuite['_onlySuites'].length || curSuite['_onlyTests'].length) {
      hasOnly = true
    }

    curSuite = curSuite.parent
  }

  return hasOnly
}
