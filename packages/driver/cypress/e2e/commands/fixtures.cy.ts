import stripAnsi from 'strip-ansi'

import { assertLogLength } from '../../support/utils'
import { byDriver } from '../../support/driver'

const { Promise } = Cypress

const { fixturesFolder } = Cypress.config()

describe('src/cy/commands/fixtures', () => {
  beforeEach(() => {
    return Cypress.emit('clear:fixtures:cache')
  })

  // call all of the fixture triggers async to simulate
  // the real browser environment
  context('#fixture', () => {
    let backend: sinon.SinonStub

    beforeEach(() => {
      // call through normally on everything
      backend = cy.stub(Cypress, 'backend').log(false).callThrough()
    })

    it('triggers \'fixture\' on Cypress', () => {
      backend.withArgs('get:fixture').resolves({ foo: 'bar' })

      cy.fixture('foo').as('f').then((obj) => {
        expect(obj).to.deep.eq({ foo: 'bar' })
        expect(backend).to.be.calledWith('get:fixture', 'foo', {})
      })
    })

    it('can support an array of fixtures')

    it('can have encoding as second argument', () => {
      backend.withArgs('get:fixture').resolves({ foo: 'bar' })

      cy.fixture('foo', 'ascii').then((obj) => {
        expect(obj).to.deep.eq({ foo: 'bar' })
        expect(backend).to.be.calledWith('get:fixture', 'foo', {
          encoding: 'ascii',
        })
      })
    })

    // https://github.com/cypress-io/cypress/issues/1558
    it('passes explicit null encoding through to server and decodes response', () => {
      backend.withArgs('get:fixture').resolves(Buffer.from('\n'))

      cy.fixture('foo', null).then((obj) => {
        expect(backend).to.be.calledWith('get:fixture', 'foo', {
          encoding: null,
        })
      }).should('eql', Buffer.from('\n'))
    })

    it('can have encoding as second argument and options as third argument', () => {
      backend.withArgs('get:fixture').resolves({ foo: 'bar' })

      cy.fixture('foo', 'ascii', { timeout: 1000 }).then((obj) => {
        expect(obj).to.deep.eq({ foo: 'bar' })
        expect(backend).to.be.calledWith('get:fixture', 'foo', {
          encoding: 'ascii',
        })
      })
    })

    it('really works', () => {
      cy.fixture('example').should('deep.eq', { example: true })
    })

    it('works with null.json', () => {
      cy.fixture('null.json').should('equal', null)
    })

    it('can read a fixture without extension with multiple dots in the name', () => {
      cy.fixture('foo.bar.baz').should('deep.eq', { quux: 'quuz' })
    })

    it('looks for csv without extension', () => {
      cy.fixture('comma-separated').should('equal', [
        'One,Two,Three\n',
        '1,2,3\n',
      ].join(''))
    })

    it('handles files with unknown extensions, reading them as utf-8', () => {
      cy.fixture('yaml.yaml').should('equal', [
        '- foo\n',
        '- bar\n',
        '- \n',
      ].join(''))
    })

    describe('errors', {
      defaultCommandTimeout: 50,
    }, () => {
      beforeEach(function () {
        this.logs = []

        cy.on('log:added', (attrs, log) => {
          if (attrs.name === 'fixture') {
            this.lastLog = log
            this.logs.push(log)
          }
        })

        return null
      })

      // `fixturesFolder` is missing from the hand-curated `Pick` behind
      // `TestConfigOverrides`, so the override needs an assertion to type-check
      it('throws if fixturesFolder is set to false', { fixturesFolder: false } as Cypress.TestConfigOverrides, function (done) {
        cy.on('fail', () => {
          const { lastLog } = this

          assertLogLength(this.logs, 1)
          expect(lastLog.get('error').message).to.eq('`cy.fixture()` is not valid because you have configured `fixturesFolder` to `false`.')
          expect(lastLog.get('error').docsUrl).to.eq('https://on.cypress.io/fixture')
          expect(lastLog.get('state')).to.eq('failed')
          expect(lastLog.get('name')).to.eq('fixture')

          done()
        })

        cy.fixture('foo')
      })

      it('throws when fixture cannot be found without extension', function (done) {
        cy.on('fail', (err) => {
          const { lastLog } = this

          assertLogLength(this.logs, 1)
          expect(lastLog.get('error')).to.eq(err)
          expect(lastLog.get('state')).to.eq('failed')
          expect(lastLog.get('name')).to.eq('fixture')
          expect(lastLog.get('message')).to.eq('err')

          expect(err.message).to.include('A fixture file could not be found')
          expect(err.message).to.include('cypress/fixtures/err')

          // ensure ansi color codes are not embedded in the error msg
          // https://github.com/cypress-io/cypress/issues/20208
          expect(err.message).to.eq(stripAnsi(err.message))

          done()
        })

        cy.fixture('err')
      })

      it('throws when fixture cannot be found with extension', function (done) {
        cy.on('fail', (err) => {
          const { lastLog } = this

          assertLogLength(this.logs, 1)
          expect(lastLog.get('error')).to.eq(err)
          expect(lastLog.get('state')).to.eq('failed')
          expect(lastLog.get('name')).to.eq('fixture')
          expect(lastLog.get('message')).to.eq('err.txt')

          expect(err.message).to.include('A fixture file could not be found')
          expect(err.message).to.include('cypress/fixtures/err.txt')

          done()
        })

        cy.fixture('err.txt')
      })

      it('throws after timing out', function (done) {
        backend.withArgs('get:fixture').resolves(Promise.delay(1000))

        cy.on('fail', (err) => {
          const { lastLog } = this

          assertLogLength(this.logs, 1)
          expect(lastLog.get('error')).to.eq(err)
          expect(lastLog.get('state')).to.eq('failed')
          expect(lastLog.get('name')).to.eq('fixture')
          expect(lastLog.get('message')).to.eq('foo, {timeout: 50}')
          expect(err.message).to.eq('`cy.fixture()` timed out waiting `50ms` to receive a fixture. No fixture was ever sent by the server.')
          expect(err.docsUrl).to.eq('https://on.cypress.io/fixture')

          done()
        })

        cy.fixture('foo', { timeout: 50 })
      })
    })

    describe('timeout', () => {
      it('sets timeout to Cypress.config(responseTimeout)', {
        responseTimeout: 2500,
      }, () => {
        backend.withArgs('get:fixture').resolves({ foo: 'bar' })

        const timeout = byDriver({
          legacy: () => cy.spy(Promise.prototype, 'timeout'),
          // a logged call takes a snapshot, which the experimental driver waits on with .timeout(), so logging it would never end
          experimental: () => cy.spy(Promise.prototype, 'timeout').log(false),
        })

        cy.fixture('foo').then(() => {
          expect(timeout).to.be.calledWith(2500)
        })
      })

      it('can override timeout', () => {
        backend.withArgs('get:fixture').resolves({ foo: 'bar' })

        const timeout = byDriver({
          legacy: () => cy.spy(Promise.prototype, 'timeout'),
          // a logged call takes a snapshot, which the experimental driver waits on with .timeout(), so logging it would never end
          experimental: () => cy.spy(Promise.prototype, 'timeout').log(false),
        })

        cy.fixture('foobar', { timeout: 1000 }).then(() => {
          expect(timeout).to.be.calledWith(1000)
        })
      })

      it('clears the current timeout and restores after success', () => {
        backend.withArgs('get:fixture').resolves({ foo: 'bar' })

        cy.timeout(100)

        cy.spy(cy, 'clearTimeout')

        cy.fixture('foo').then(() => {
          expect(cy.clearTimeout).to.be.calledWith('get:fixture')

          // restores the timeout afterwards
          expect(cy.timeout()).to.eq(100)
        })
      })
    })

    describe('caching', () => {
      beforeEach(() => {
        backend
        .withArgs('get:fixture', 'foo')
        .resolves({ foo: 'bar' })
        .withArgs('get:fixture', 'bar')
        .resolves({ bar: 'baz' })
      })

      it('caches fixtures by name', () => {
        cy.fixture('foo').then((obj) => {
          expect(obj).to.deep.eq({ foo: 'bar' })

          cy.fixture('bar').then((obj) => {
            expect(obj).to.deep.eq({ bar: 'baz' })

            cy.fixture('foo').then((obj) => {
              expect(obj).to.deep.eq({ foo: 'bar' })
            })
          })
        })
        .then(() => {
          expect(backend.withArgs('get:fixture')).to.be.calledTwice
        })
      })

      ;[
        { fixture: 'empty.txt', expected: '' },
        { fixture: 'false.json', expected: false },
        { fixture: 'null.json', expected: null },
        { fixture: 'zero.json', expected: 0 },
        { fixture: 'empty-string.json', expected: '' },
        { fixture: 'undefined.js', expected: undefined },
      ].forEach(({ fixture, expected }) => {
        it(`caches fixtures with falsy content: ${fixture}`, () => {
          cy.fixture(fixture).then((content) => {
            expect(content).to.eq(expected)

            cy.fixture(fixture).then((content) => {
              expect(content).to.eq(expected)
            })
          })
          .then(() => {
            expect(backend.withArgs('get:fixture')).to.be.calledOnce
          })
        })
      })

      it('clones fixtures to prevent accidental mutation', () => {
        cy.fixture('foo').then((obj) => {
          // mutate the object
          obj.baz = 'quux'

          cy.fixture('foo').then((obj2) => {
            obj2.lorem = 'ipsum'
            expect(obj2).not.to.have.property('baz')

            cy.fixture('foo').then((obj3) => {
              expect(obj3).not.to.have.property('lorem')
            })
          })
          .then(() => {
            expect(backend.withArgs('get:fixture')).to.be.calledOnce
          })
        })
      })

      it('should invalidate fixture cache entry when `writeFile` modifies the fixture', () => {
        const fixtureBaseName = 'invalidate'
        const filePath = `${fixturesFolder}/${fixtureBaseName}.json`
        const contents = [
          { scene: '🌸🌷🐝🦋🌱' },
          { scene: '🌞🌊🕶️🍉🏖️' },
          { scene: '🍁🎃🦃🌰🍎' },
          { scene: '❄️⛄🎄🎁🦌' },
        ]

        contents.forEach((content, i) => {
          const fixtureName = `${fixtureBaseName}${(i % 2) ? '.json' : ''}`

          cy.writeFile(filePath, content)
          cy.fixture(fixtureName).should('deep.equal', content)
        })
      })

      it('should respect encoding specification', () => {
        const fixture = 'comma-separated.csv'

        cy.fixture(fixture, 'base64').then((content) => {
          cy.wrap(content).should('eq', 'T25lLFR3byxUaHJlZQoxLDIsMwo=')
          cy.wrap(content).as('base64')
        })

        cy.fixture(fixture).then((content) => {
          cy.wrap(content).should('eq', 'One,Two,Three\n1,2,3\n')
          cy.wrap(content).as('utf8')
        })

        cy.get('@base64').then((base64) => {
          cy.get('@utf8').then((utf8) => {
            cy.wrap(base64).should('not.eq', utf8)
          })
        })
      })

      it('should cache `null` and `undefined` encodings separately', () => {
        const fixture = '\u0000'

        backend.withArgs('get:fixture', fixture, { encoding: null })
        .resolves(Buffer.from('binary-content'))
        .withArgs('get:fixture', fixture, {})
        .resolves({ reality: 'buffering...' })

        cy.fixture(fixture, null).then((content1) => {
          cy.wrap(Buffer.isBuffer(content1)).should('be.true')

          cy.fixture(fixture).then((content2) => {
            cy.wrap(Buffer.isBuffer(content2)).should('be.false')
            cy.wrap(content2).should('deep.equal', { reality: 'buffering...' })

            cy.fixture(fixture, null).then((content3) => {
              cy.wrap(Buffer.isBuffer(content3)).should('be.true')
              cy.wrap(content3).should('deep.equal', content1)

              cy.fixture(fixture).then((content4) => {
                cy.wrap(content4).should('deep.equal', { reality: 'buffering...' })
                cy.wrap(content4).should('deep.equal', content2)
              })
            })
          })
        })

        cy.wrap(backend.withArgs('get:fixture')).should('have.callCount', 2)
      })
    })
  })
})
