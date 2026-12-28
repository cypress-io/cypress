const rootRetry = Cypress.currentRetry

describe('Cypress.currentRetry', () => {
  const suiteRetry = Cypress.currentRetry

  it('is null outside a running test or hook', () => {
    expect(rootRetry).to.be.null
    expect(suiteRetry).to.be.null
  })

  describe('in hooks and tests across retries', { retries: 2 }, () => {
    const seen: Record<string, Array<number | null>> = {
      before: [],
      beforeEach: [],
      it: [],
      afterEach: [],
    }

    before(() => {
      seen.before.push(Cypress.currentRetry)
    })

    beforeEach(() => {
      seen.beforeEach.push(Cypress.currentRetry)
    })

    afterEach(() => {
      seen.afterEach.push(Cypress.currentRetry)
    })

    after(() => {
      expect(seen.before, 'before').to.deep.eq([0])
      expect(seen.beforeEach, 'beforeEach').to.deep.eq([0, 1, 2])
      expect(seen.it, 'it').to.deep.eq([0, 1, 2])
      expect(seen.afterEach, 'afterEach').to.deep.eq([0, 1, 2])
      expect(Cypress.currentRetry, 'after').to.eq(2)
    })

    it('reads the current attempt and passes on the last retry', () => {
      seen.it.push(Cypress.currentRetry)

      expect(Cypress.currentRetry).to.eq(2)
    })
  })
})
