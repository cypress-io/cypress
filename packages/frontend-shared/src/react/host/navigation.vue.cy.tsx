import { defineReactIsland } from '../../react-island/defineReactIsland'
import { RouteProbeWithHost } from './__fixtures__/RouteProbe'
import type { AppRoute, AppRouteTarget, HostRouter } from './HostContext'

const RouteProbeIsland = defineReactIsland(RouteProbeWithHost)

const specsRoute: AppRoute = {
  name: 'Specs',
  path: '/specs',
  fullPath: '/specs',
  hash: '',
  params: {},
  query: {},
}

const runsRoute: AppRoute = {
  name: 'Runs',
  path: '/runs',
  fullPath: '/runs?branch=feature%2Flogin-form',
  hash: '',
  params: {},
  query: { branch: 'feature/login-form' },
}

function makeFakeRouter () {
  let current = specsRoute
  const listeners = new Set<() => void>()
  const navigated: AppRouteTarget[] = []

  const router: HostRouter = {
    subscribe: (onChange) => {
      listeners.add(onChange)

      return () => listeners.delete(onChange)
    },
    getCurrentRoute: () => current,
    push: async (to) => {
      navigated.push(to)
    },
    replace: async (to) => {
      navigated.push(to)
    },
  }

  const moveTo = (route: AppRoute) => {
    current = route
    listeners.forEach((onChange) => onChange())
  }

  return { router, navigated, moveTo }
}

describe('navigation hooks with a fake HostRouter', () => {
  it('reads the route the fake reports and re-renders when it changes', () => {
    const { router, moveTo } = makeFakeRouter()

    cy.mount(() => <RouteProbeIsland router={router} />)

    cy.get('[data-cy="react-route-name"]').should('have.text', 'Specs')

    cy.then(() => moveTo(runsRoute))

    cy.get('[data-cy="react-route-name"]').should('have.text', 'Runs')
    cy.get('[data-cy="react-route-full-path"]').should('have.text', '/runs?branch=feature%2Flogin-form')
    cy.get('[data-cy="react-route-query"]').should('have.text', '{"branch":"feature/login-form"}')
  })

  it('sends push and replace to the fake', () => {
    const { router, navigated } = makeFakeRouter()

    cy.mount(() => (
      <RouteProbeIsland
        router={router}
        pushTo={{ name: 'Runs' }}
        replaceTo={{ path: '/settings', query: { section: 'project' } }}
      />
    ))

    cy.contains('button', 'Push from React').click()
    cy.contains('button', 'Replace from React').click()
    cy.wrap(navigated).should('deep.equal', [{ name: 'Runs' }, { path: '/settings', query: { section: 'project' } }])
  })
})
