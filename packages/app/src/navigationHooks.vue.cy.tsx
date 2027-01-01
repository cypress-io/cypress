import { defineComponent } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Router } from 'vue-router'
import { defineReactIsland } from '@packages/frontend-shared/src/react-island/defineReactIsland'
import { RouteProbe } from '@packages/frontend-shared/src/react/host/__fixtures__/RouteProbe'
import type { RouteProbeProps } from '@packages/frontend-shared/src/react/host/__fixtures__/RouteProbe'

const RouteProbeIsland = defineReactIsland(RouteProbe)

function mountWithVueRoute (probeProps: RouteProbeProps = {}, islandCount = 1) {
  let router: Router | undefined

  const VueRoute = defineComponent({
    setup () {
      const route = useRoute()

      router = useRouter()

      return () => <p data-cy="vue-route">{route.fullPath}</p>
    },
  })

  cy.mount(() => (
    <div>
      <VueRoute />
      {Array.from({ length: islandCount }, (_, index) => <RouteProbeIsland key={index} {...probeProps} />)}
    </div>
  ))

  return cy.then(() => {
    if (!router) {
      throw new Error('VueRoute did not mount')
    }

    return router
  })
}

// Asserting that React didn't re-render passes at once, before an async
// navigation has finished, so the tests wait for `afterEach` first.
function watchNavigations (router: Router) {
  router.afterEach(cy.stub().as('navigations'))
}

function shouldShowRouteNames (expected: string[]) {
  cy.get('[data-cy="react-route-name"]').should(($names) => {
    expect([...$names].map((name) => name.textContent)).to.deep.equal(expected)
  })
}

describe('navigation hooks backed by the app router', () => {
  it('reads the Vue route, and follows navigation done from Vue', () => {
    mountWithVueRoute().as('router').then(async (router) => {
      await router.push({ name: 'Settings' })
    })

    cy.get('[data-cy="react-route-name"]').should('have.text', 'Settings')
    cy.get('[data-cy="react-route-path"]').should('have.text', '/settings')

    cy.get<Router>('@router').then(async (router) => {
      await router.push({ path: '/specs/runner', query: { file: 'cypress/e2e/login-form.cy.ts' } })
    })

    cy.get('[data-cy="react-route-name"]').should('have.text', 'SpecRunner')
    cy.get('[data-cy="react-route-path"]').should('have.text', '/specs/runner')
    cy.get('[data-cy="react-route-query"]').should('have.text', '{"file":"cypress/e2e/login-form.cy.ts"}')
    cy.get('[data-cy="vue-route"]').should('have.text', '/specs/runner?file=cypress/e2e/login-form.cy.ts')
  })

  it('follows the browser back button', () => {
    mountWithVueRoute().then(async (router) => {
      await router.push({ name: 'Specs' })
      await router.push({ name: 'Runs' })
    })

    cy.get('[data-cy="react-route-name"]').should('have.text', 'Runs')

    cy.window().then((win) => win.history.back())

    cy.get('[data-cy="vue-route"]').should('have.text', '/specs')
    cy.get('[data-cy="react-route-name"]').should('have.text', 'Specs')
  })

  it('changes the Vue route with push from React', () => {
    mountWithVueRoute({ pushTo: { name: 'Runs', query: { branch: 'feature/login-form' } } }).then(async (router) => {
      await router.push({ name: 'Specs' })
    })

    cy.contains('button', 'Push from React').click()

    cy.get('[data-cy="vue-route"]').should('have.text', '/runs?branch=feature/login-form')
    cy.get('[data-cy="react-route-name"]').should('have.text', 'Runs')
    cy.get('[data-cy="react-route-query"]').should('have.text', '{"branch":"feature/login-form"}')
  })

  it('changes the Vue route with replace from React, without adding a history entry', () => {
    let historyLength = 0

    mountWithVueRoute({ replaceTo: { path: '/settings' } }).then(async (router) => {
      await router.push({ name: 'Specs' })
    })

    cy.window().then((win) => {
      historyLength = win.history.length
    })

    cy.contains('button', 'Replace from React').click()

    cy.get('[data-cy="vue-route"]').should('have.text', '/settings')
    cy.window().then((win) => {
      expect(win.history.length).to.equal(historyLength)
    })
  })

  it('does not re-render when a navigation leaves the route unchanged', () => {
    const onRender = cy.stub().as('onRender')

    mountWithVueRoute({ pushTo: { name: 'Runs' }, onRender }).then(async (router) => {
      await router.push({ name: 'Runs' })
      watchNavigations(router)
    })

    cy.get('[data-cy="react-route-name"]').should('have.text', 'Runs')
    cy.then(() => onRender.resetHistory())

    // A push to the current route is a duplicated navigation: it still runs
    // `afterEach`, but the route is the same object, so React skips the render.
    cy.contains('button', 'Push from React').click()
    cy.get('@navigations').should('have.been.calledOnce')
    cy.get('@onRender').should('not.have.been.called')
  })

  it('keeps the current route, without re-rendering, when a guard blocks the navigation', () => {
    const onRender = cy.stub().as('onRender')

    mountWithVueRoute({ pushTo: { name: 'Settings' }, onRender }).then(async (router) => {
      await router.push({ name: 'Specs' })
      router.beforeEach((to) => to.name !== 'Settings')
      watchNavigations(router)
    })

    cy.get('[data-cy="react-route-name"]').should('have.text', 'Specs')
    cy.then(() => onRender.resetHistory())

    cy.contains('button', 'Push from React').click()
    cy.get('@navigations').should('have.been.calledOnce')
    cy.get('[data-cy="vue-route"]').should('have.text', '/specs')
    cy.get('[data-cy="react-route-name"]').should('have.text', 'Specs')
    cy.get('@onRender').should('not.have.been.called')
  })

  it('updates every island on the page together', () => {
    mountWithVueRoute({}, 2).as('router').then(async (router) => {
      await router.push({ name: 'Runs' })
    })

    shouldShowRouteNames(['Runs', 'Runs'])

    cy.get<Router>('@router').then(async (router) => {
      await router.push({ name: 'Settings' })
    })

    shouldShowRouteNames(['Settings', 'Settings'])
  })
})
