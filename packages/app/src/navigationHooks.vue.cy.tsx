import { defineComponent } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Router } from 'vue-router'
import { defineReactIsland } from '@packages/frontend-shared/src/react-island/defineReactIsland'
import { RouteProbe } from '@packages/frontend-shared/src/react/host/__fixtures__/RouteProbe'
import type { RouteProbeProps } from '@packages/frontend-shared/src/react/host/__fixtures__/RouteProbe'

const RouteProbeIsland = defineReactIsland(RouteProbe)

function mountWithVueRoute (probeProps: RouteProbeProps = {}) {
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
      <RouteProbeIsland {...probeProps} />
    </div>
  ))

  return cy.then(() => {
    if (!router) {
      throw new Error('VueRoute did not mount')
    }

    return router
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
    })

    cy.get('[data-cy="react-route-name"]').should('have.text', 'Runs')
    cy.then(() => onRender.resetHistory())

    // A push to the current route is a duplicated navigation: it still runs
    // `afterEach`, but the route is the same object, so React skips the render.
    cy.contains('button', 'Push from React').click()
    cy.get('@onRender').should('not.have.been.called')
  })
})
