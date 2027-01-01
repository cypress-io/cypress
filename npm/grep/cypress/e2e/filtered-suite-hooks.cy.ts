// The hooks of a suite whose tests are all filtered out must not run.
// Run with grepTags=@smoke or grepTags=-@regression: every hook of a filtered
// suite throws, so a hook that still runs fails the spec.
describe('Suite filtered out by tag', { tags: '@regression' }, () => {
  before(() => {
    throw new Error('before() of a filtered suite ran')
  })

  after(() => {
    throw new Error('after() of a filtered suite ran')
  })

  it('filtered test', () => {})
})

describe('Suite with a matching test', () => {
  const hooks: string[] = []

  before(() => {
    hooks.push('before')
  })

  it('matching test', { tags: '@smoke' }, () => {
    expect(hooks).to.deep.equal(['before'])
  })

  describe('Nested suite filtered out', { tags: '@regression' }, () => {
    before(() => {
      throw new Error('before() of a filtered nested suite ran')
    })

    it('filtered nested test', () => {})
  })
})
