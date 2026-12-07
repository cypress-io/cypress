const hooksRun: string[] = []

describe('beforeEach hooks and the test', { testTimeout: 1000 }, () => {
  beforeEach(() => {
    cy.wait(600)
  })

  it('fails when they run past the limit together', () => {
    cy.wait(600)
  })

  it('passes when they finish inside the limit together', () => {
    cy.wait(100)
  })
})

describe('afterEach hooks', { testTimeout: 1000 }, () => {
  afterEach(() => {
    cy.wait(600)
    cy.then(() => {
      hooksRun.push('afterEach')
    })
  })

  it('fails when the test runs past the limit', () => {
    cy.wait(5000)
  })

  it('still ran with their own limit after the test above failed', () => {
    expect(hooksRun).to.include('afterEach')
  })
})

describe('afterEach hooks that run past their own limit', { testTimeout: 500 }, () => {
  afterEach(() => {
    cy.wait(2000)
  })

  it('fails in the afterEach hook', () => {})
})

describe('a before hook in a describe block with a limit', { testTimeout: 500 }, () => {
  before(() => {
    cy.wait(2000)
  })

  it('fails in the before hook', () => {})
})

describe('a before hook in a describe block without a limit', () => {
  before(() => {
    cy.wait(1000)
  })

  it('passes when only the test sets a limit', { testTimeout: 500 }, () => {})
})

describe('retries', { testTimeout: 1000 }, () => {
  let attempt = 0

  it('passes on the retry with a fresh budget', { retries: 1 }, () => {
    attempt++

    cy.wait(attempt === 1 ? 2000 : 700)
  })
})

describe('fail handlers', { testTimeout: 500 }, () => {
  it('passes when a fail handler swallows the time limit error', () => {
    cy.on('fail', (err) => {
      expect(err.message).to.include('`testTimeout`')
    })

    cy.wait(2000)
  })

  it('fails with the time limit error a fail handler rethrows', () => {
    cy.on('fail', (err) => {
      throw err
    })

    cy.wait(2000)
  })
})

describe('a test waiting on done() with no command running', { testTimeout: 500 }, () => {
  it('fails at the limit', (done) => {})
})

describe('an async test with no commands', { testTimeout: 500 }, () => {
  it('fails at the limit', async () => {
    await new Promise((resolve) => setTimeout(resolve, 1500))
  })
})

describe('an async test with no commands after a beforeEach hook that ran commands', { testTimeout: 500 }, () => {
  beforeEach(() => {
    cy.wrap(null)
  })

  it('fails at the limit', async () => {
    await new Promise((resolve) => setTimeout(resolve, 1500))
  })
})

// @ts-expect-error -- a limit written as a string has to fail config validation
describe('a limit that fails config validation', { testTimeout: '500' }, () => {
  it('fails with the validation error', () => {
    cy.wait(100)
  })
})

// @ts-expect-error -- a limit written as a string has to fail config validation
describe('a limit that fails config validation in a describe block with a before hook', { testTimeout: '500' }, () => {
  before(() => {
    cy.wait(100)
  })

  it('fails in the before hook with the validation error', () => {})
})
