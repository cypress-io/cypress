import { defineReactIsland } from '@packages/frontend-shared/src/react-island/defineReactIsland'
import { GuardedNavigateProbe, GuardedRouteProbe } from '@packages/frontend-shared/src/react/host/__fixtures__/RouteProbe'

const RouteProbeIsland = defineReactIsland(GuardedRouteProbe)
const NavigateProbeIsland = defineReactIsland(GuardedNavigateProbe)

describe('navigation hooks in Launchpad, which has no router', () => {
  beforeEach(() => {
    // React's development build reports an error that a boundary caught as
    // uncaught too. The boundary renders the message, which the tests check.
    cy.on('uncaught:exception', (err) => !err.message.includes('Launchpad has no router'))
  })

  it('fails useAppRoute with a message that names the cause', () => {
    cy.mount(() => <RouteProbeIsland />)

    cy.get('[data-cy="react-error"]').should('have.text', 'useAppRoute() needs the app\'s router, and this app has none. Launchpad has no router, so a component that navigates or reads the route can only render in @packages/app.')
  })

  it('fails useAppNavigate with a message that names the cause', () => {
    cy.mount(() => <NavigateProbeIsland />)

    cy.get('[data-cy="react-error"]').should('contain.text', 'useAppNavigate() needs the app\'s router')
    cy.contains('Navigation is available').should('not.exist')
  })
})
