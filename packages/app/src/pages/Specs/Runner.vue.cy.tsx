import { Runner_ConfigChangeDocument } from '../../generated/graphql'
import type { Runner_ConfigChangeSubscription } from '../../generated/graphql'
import Runner from './Runner.vue'

describe('<Runner />', () => {
  it('throws when a config change arrives without the served config', (done) => {
    cy.on('fail', (err) => {
      expect(err.message).to.contain('Did not get expected serveConfig from subscription')
      done()
    })

    cy.mount(Runner, { global: { stubs: { SpecRunnerContainerOpenMode: true } } })

    cy.stubSubscriptionEvent(Runner_ConfigChangeDocument, (): Runner_ConfigChangeSubscription => {
      return { __typename: 'Subscription', configChange: { __typename: 'CurrentProject', id: 'project-1', serveConfig: null } }
    })

    cy.then(() => done(new Error('Expected the config change to throw')))
  })
})
