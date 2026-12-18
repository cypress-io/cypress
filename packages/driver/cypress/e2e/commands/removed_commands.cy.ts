import { byDriver } from '../../support/driver'

context('cy.server', () => {
  it('throws error on use of cy.server', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal('`cy.server()` was removed in Cypress version 12.0.0. Please update to use `cy.intercept()` instead.')
      expect(err.docsUrl).to.equal('https://on.cypress.io/intercept')

      done()
    })

    // @ts-expect-error - cy.server() was removed
    cy.server()
  })
})

context('cy.route', () => {
  it('throws error on use of cy.route', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal('`cy.route()` was removed in Cypress version 12.0.0. Please update to use `cy.intercept()` instead.')
      expect(err.docsUrl).to.equal('https://on.cypress.io/intercept')

      done()
    })

    // @ts-expect-error - cy.route() was removed
    cy.route('/foo')
  })
})

context('cy.end', () => {
  it('throws error on use of cy.end', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal('`cy.end()` was removed in Cypress version 16.0.0. A Cypress chain is already terminated when the next `cy.<command>()` starts a new chain, so `.end()` calls can be removed.')
      expect(err.docsUrl).to.equal('https://on.cypress.io/migration-guide')

      done()
    })

    // @ts-expect-error - cy.end() was removed
    cy.end()
  })

  it('throws error when chained off another command', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal('`cy.end()` was removed in Cypress version 16.0.0. A Cypress chain is already terminated when the next `cy.<command>()` starts a new chain, so `.end()` calls can be removed.')

      done()
    })

    // @ts-expect-error - .end() was removed
    cy.wrap({}).end()
  })
})

context('cy.exec', () => {
  const removalMessage = '`cy.exec()` was removed in Cypress version 16.0.0. Please update to use `cy.task()` instead, which runs in Node and does not depend on the operating system, shell, or terminal of the machine running Cypress.'

  it('throws error on use of cy.exec', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal(removalMessage)
      expect(err.docsUrl).to.equal('https://on.cypress.io/task')

      done()
    })

    // @ts-expect-error - cy.exec() was removed
    cy.exec('ls')
  })

  it('throws error inside a cy.origin() callback', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.include(removalMessage)

      done()
    })

    byDriver({
      legacy: () => {
        cy.origin('http://www.foobar.com:3500', () => {
          // @ts-expect-error - cy.exec() was removed
          cy.exec('ls')
        })
      },
      // the experimental driver has no cy.origin(), and runs the commands against the cross-origin AUT in place
      experimental: () => {
        cy.visit('http://www.foobar.com:3500/fixtures/generic.html')
        // @ts-expect-error - cy.exec() was removed
        cy.exec('ls')
      },
    })
  })
})

context('Cypress.server.defaults', () => {
  it('throws error on use of Cypress.Server.defaults', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal('`Cypress.Server.defaults()` was removed in Cypress version 12.0.0. Please update to use `cy.intercept()` instead.')
      expect(err.docsUrl).to.equal('https://on.cypress.io/intercept')

      done()
    })

    // @ts-expect-error - Cypress.Server was removed
    Cypress.Server.defaults({})
  })
})

context('Cypress.Cookies.defaults', () => {
  it('throws error on use of Cookies.defaults()', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal('`Cypress.Cookies.defaults()` was removed in Cypress version 12.0.0. Please update to use `cy.session()` instead.')
      expect(err.docsUrl).to.equal('https://on.cypress.io/session')

      done()
    })

    // @ts-expect-error - Cypress.Cookies.defaults() was removed
    Cypress.Cookies.defaults({})
  })
})

context('Cypress.Cookies.preserveOnce', () => {
  it('throws error on use of Cookies.preserveOnce', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal('`Cypress.Cookies.preserveOnce()` was removed in Cypress version 12.0.0. Please update to use `cy.session()` instead.')
      expect(err.docsUrl).to.equal('https://on.cypress.io/session')

      done()
    })

    // @ts-expect-error - Cypress.Cookies.preserveOnce() was removed
    Cypress.Cookies.preserveOnce({})
  })
})

context('Cypress.env', () => {
  const removalMessage = '`Cypress.env()` was removed in Cypress version 16.0.0. Please update to use `Cypress.expose()` for non-sensitive values, or `cy.env()` for sensitive values.'
  const pluginMessage = 'This call may come from a plugin. Update the plugin to a version that supports Cypress 16.'

  it('throws error when reading a key', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal(`${removalMessage}\n\nThe key being accessed was: \`FOO\`\n\n${pluginMessage}`)
      expect(err.docsUrl).to.equal('https://on.cypress.io/cypress-env-migration')

      done()
    })

    // @ts-expect-error - Cypress.env() was removed
    Cypress.env('FOO')
  })

  it('throws error when writing a single key', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal(`${removalMessage}\n\nThe key being accessed was: \`FOO\`\n\n${pluginMessage}`)

      done()
    })

    // @ts-expect-error - Cypress.env() was removed
    Cypress.env('FOO', 'bar')
  })

  it('throws error when writing an object of keys', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal(`${removalMessage}\n\nThe keys being accessed were: \`FOO\`, \`BAR\`\n\n${pluginMessage}`)

      done()
    })

    // @ts-expect-error - Cypress.env() was removed
    Cypress.env({ FOO: 'foo', BAR: 'bar' })
  })

  it('throws error when reading an array of keys', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal(`${removalMessage}\n\nThe keys being accessed were: \`FOO\`, \`BAR\`\n\n${pluginMessage}`)

      done()
    })

    // @ts-expect-error - Cypress.env() was removed
    Cypress.env(['FOO', 'BAR'])
  })

  it('throws error when reading an array of a single key', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal(`${removalMessage}\n\nThe key being accessed was: \`FOO\`\n\n${pluginMessage}`)

      done()
    })

    // @ts-expect-error - Cypress.env() was removed
    Cypress.env(['FOO'])
  })

  it('throws error when reading every key', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.equal(`${removalMessage}\n\n${pluginMessage}`)

      done()
    })

    // @ts-expect-error - Cypress.env() was removed
    Cypress.env()
  })

  // TODO: Webkit does not have correct stack traces on errors currently
  it('points the code frame and stack at the call site', { browser: '!webkit' }, (done) => {
    cy.on('fail', (err) => {
      expect(err.codeFrame).to.exist
      expect(err.codeFrame!.relativeFile).to.include('removed_commands.cy.ts')
      expect(err.codeFrame!.frame).to.include('Cypress.env')
      expect(err.stack).to.include('From Your Spec Code:')
      expect(err.stack).not.to.include('bluebird')

      done()
    })

    // @ts-expect-error - Cypress.env() was removed
    Cypress.env('FOO')
  })

  // the spec bridge constructs its own Cypress instance
  it('throws error inside a cy.origin() callback', { browser: '!webkit' }, (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.include(removalMessage)
      expect(err.message).to.include('The key being accessed was: `FOO`')

      done()
    })

    byDriver({
      legacy: () => {
        cy.origin('http://www.foobar.com:3500', () => {
          // @ts-expect-error - Cypress.env() was removed
          Cypress.env('FOO')
        })
      },
      experimental: () => {
        cy.visit('http://www.foobar.com:3500/fixtures/generic.html').then(() => {
          // @ts-expect-error - Cypress.env() was removed
          Cypress.env('FOO')
        })
      },
    })
  })
})
