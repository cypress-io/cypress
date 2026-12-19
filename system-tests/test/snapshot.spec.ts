import { expect } from 'chai'
import fs from 'fs'
import path from 'path'
import { parseSnapshots, serializeSnapshots, snapshot, snapshotFileFor } from '../lib/snapshot'

const snapshotsDir = path.join(__dirname, '..', '__snapshots__')
const ownFile = snapshotFileFor(__filename)

const runSummary = {
  totalTests: 3,
  totalPassed: 2,
  totalFailed: 1,
  browserName: 'electron',
}

const withEnv = (env: Record<string, string | undefined>, fn: () => void) => {
  const previous = Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]]))

  const apply = (values: Record<string, string | undefined>) => {
    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) {
        delete process.env[name]
      } else {
        process.env[name] = value
      }
    }
  }

  apply(env)

  try {
    fn()
  } finally {
    apply(previous)
  }
}

describe('lib/snapshot', () => {
  let ownFileSource: string

  before(() => {
    ownFileSource = fs.readFileSync(ownFile, 'utf8')
  })

  afterEach(() => {
    fs.writeFileSync(ownFile, ownFileSource)
  })

  it('names the snapshot file after the spec file', () => {
    expect(snapshotFileFor('/repo/system-tests/test/protocol_spec.js')).to.eq(path.join(snapshotsDir, 'protocol_spec.js'))
    expect(snapshotFileFor('/repo/system-tests/test/tap_open_spec.ts')).to.eq(path.join(snapshotsDir, 'tap_open_spec.ts.js'))
  })

  it('writes back committed snapshot files unchanged', () => {
    for (const name of ['base_url_spec.ts.js', 'protocol_spec.js', 'results_spec.ts.js']) {
      const source = fs.readFileSync(path.join(snapshotsDir, name), 'utf8')

      expect(serializeSnapshots(parseSnapshots(source)), name).to.eq(source)
    }
  })

  it('passes when the value matches the stored named snapshot', () => {
    withEnv({ CI: '1', SNAPSHOT_UPDATE: undefined }, () => {
      snapshot('run summary for e2e/login.cy.ts', runSummary)
    })
  })

  it('keys unnamed snapshots by test title and count', () => {
    withEnv({ CI: '1', SNAPSHOT_UPDATE: undefined }, () => {
      snapshot('  Running:  login.cy.ts\n\n  ✓ signs in with a valid password')
      snapshot(runSummary)
    })
  })

  it('throws a diff when the value differs from the stored snapshot', () => {
    withEnv({ CI: '1', SNAPSHOT_UPDATE: undefined }, () => {
      expect(() => snapshot('run summary for e2e/signup.cy.ts', { ...runSummary, totalFailed: 2 }))
      .to.throw('Different value of snapshot "run summary for e2e/signup.cy.ts"')
      .with.property('message')
      .that.includes('-  "totalFailed": 1,\n+  "totalFailed": 2,')
    })
  })

  it('refuses to record a new snapshot on CI', () => {
    withEnv({ CI: '1', SNAPSHOT_UPDATE: undefined }, () => {
      expect(() => snapshot('run summary for e2e/checkout.cy.ts', runSummary))
      .to.throw('Cannot store new snapshot "run summary for e2e/checkout.cy.ts"')
    })

    expect(fs.readFileSync(ownFile, 'utf8')).to.eq(ownFileSource)
  })

  it('records a new snapshot locally after the stored ones', () => {
    withEnv({ CI: undefined, SNAPSHOT_UPDATE: undefined }, () => {
      snapshot('run summary for e2e/cart.cy.ts', runSummary)
    })

    const saved = parseSnapshots(fs.readFileSync(ownFile, 'utf8'))

    expect(Object.keys(saved).pop()).to.eq('run summary for e2e/cart.cy.ts')
    expect(saved['run summary for e2e/cart.cy.ts']).to.deep.eq(runSummary)
  })

  it('overwrites a stored snapshot with SNAPSHOT_UPDATE, even on CI', () => {
    const updated = { ...runSummary, totalPassed: 3, totalFailed: 0 }

    withEnv({ CI: '1', SNAPSHOT_UPDATE: '1' }, () => {
      snapshot('run summary for e2e/profile.cy.ts', updated)
    })

    const saved = parseSnapshots(fs.readFileSync(ownFile, 'utf8'))

    expect(saved['run summary for e2e/profile.cy.ts']).to.deep.eq(updated)
    expect(Object.keys(saved)).to.deep.eq(Object.keys(parseSnapshots(ownFileSource)))
  })

  it('rejects a name used twice unless the snapshot is shared', () => {
    withEnv({ CI: '1', SNAPSHOT_UPDATE: undefined }, () => {
      snapshot('shared run summary', runSummary, { allowSharedSnapshot: true })
      snapshot('shared run summary', runSummary, { allowSharedSnapshot: true })

      snapshot('run summary for e2e/settings.cy.ts', runSummary)
      expect(() => snapshot('run summary for e2e/settings.cy.ts', runSummary))
      .to.throw('Duplicate snapshot key "run summary for e2e/settings.cy.ts"')
    })
  })

  it('writes a name that has quotes and line breaks so it loads back', () => {
    const name = `e2e / it's "flaky"\nwith a line break \\ and a backslash`
    const source = serializeSnapshots({ [name]: runSummary })

    expect(parseSnapshots(source)).to.deep.eq({ [name]: runSummary })
  })

  it('names the snapshot when its value has no JSON form', () => {
    expect(() => snapshot('run summary for e2e/login.cy.ts', () => runSummary))
    .to.throw('Cannot store snapshot "run summary for e2e/login.cy.ts": its value has no JSON form')
  })

  let attempts = 0

  it('lets a retried test check its snapshots again', function () {
    this.retries(1)
    attempts += 1

    withEnv({ CI: '1', SNAPSHOT_UPDATE: undefined }, () => {
      snapshot('retried run summary', runSummary)
    })

    if (attempts === 1) {
      throw new Error('fails on the first attempt, after its snapshot')
    }
  })

  describe('two tests with one title', () => {
    it('stores a run summary', () => {
      withEnv({ CI: '1', SNAPSHOT_UPDATE: undefined }, () => {
        snapshot(runSummary)
      })
    })

    // Loops and systemTests.it can generate repeated titles that lint never sees
    // eslint-disable-next-line mocha/no-identical-title
    it('stores a run summary', () => {
      withEnv({ CI: '1', SNAPSHOT_UPDATE: undefined }, () => {
        expect(() => snapshot(runSummary))
        .to.throw('Duplicate snapshot key "lib/snapshot two tests with one title stores a run summary 1"')
      })
    })
  })
})
