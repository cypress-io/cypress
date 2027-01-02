import { ref } from 'vue'
import { defineReactIsland } from '../../react-island/defineReactIsland'
import { GuardedRouteProbeWithoutHost, RouteProbeWithHost } from './__fixtures__/RouteProbe'
import type { AppRoute, AppRouteTarget, HostRouter } from './HostContext'

const RouteProbeIsland = defineReactIsland(RouteProbeWithHost)
const RouteProbeWithoutHostIsland = defineReactIsland(GuardedRouteProbeWithoutHost)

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

  return { router, navigated, moveTo, listeners }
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

  it('stops listening for route changes when the island unmounts', () => {
    const { router, listeners } = makeFakeRouter()
    const shown = ref(true)

    cy.mount(() => (shown.value ? <RouteProbeIsland router={router} /> : <p>Island removed</p>))

    cy.get('[data-cy="react-route-name"]').should('have.text', 'Specs')
    cy.wrap(listeners).its('size').should('equal', 1)

    cy.then(() => {
      shown.value = false
    })

    cy.contains('Island removed')
    cy.wrap(listeners).its('size').should('equal', 0)
  })
})

describe('navigation hooks outside a React island', () => {
  it('fail with a message that says how to provide HostContext', () => {
    // React's development build reports an error that a boundary caught as
    // uncaught too. The boundary renders the message, which the test checks.
    cy.on('uncaught:exception', (err) => !err.message.includes('outside a React island'))

    cy.mount(() => <RouteProbeWithoutHostIsland />)

    cy.get('[data-cy="react-error"]').should('have.text', 'useAppRoute() was called outside a React island. Render the component with ReactIsland or defineReactIsland from @packages/frontend-shared/src/react-island, or wrap it in HostContext.Provider in a test.')
  })
})
