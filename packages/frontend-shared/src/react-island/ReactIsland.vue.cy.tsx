import { h, isProxy, reactive, ref, shallowRef } from 'vue'
import { ReactIsland } from './ReactIsland'
import { defineReactIsland } from './defineReactIsland'
import { Counter, Summary } from './__fixtures__/components'
import type { CounterProps } from './__fixtures__/components'

const CounterIsland = defineReactIsland(Counter)

describe('ReactIsland', () => {
  it('renders a React component inside a Vue parent', () => {
    cy.mount(() => (
      <main data-cy="vue-parent">
        <h1>Project settings</h1>
        <CounterIsland label="Specs run" count={3} />
      </main>
    ))

    cy.get('[data-cy="vue-parent"] [data-cy="react-label"]').should('have.text', 'Specs run: 3')
  })

  it('re-renders React when Vue props change and keeps React state', () => {
    const count = ref(0)

    cy.mount(() => <CounterIsland label="Specs run" count={count.value} />)

    cy.contains('button', 'Click in React').click()
    cy.get('[data-cy="react-clicks"]').should('have.text', 'React clicks: 1')

    cy.then(() => {
      count.value = 5
    })

    cy.get('[data-cy="react-label"]').should('have.text', 'Specs run: 5')
    cy.get('[data-cy="react-clicks"]').should('have.text', 'React clicks: 1')
  })

  it('calls Vue callbacks passed as function props', () => {
    const count = ref(0)

    cy.mount(() => <CounterIsland label="Specs run" count={count.value} onIncrement={() => count.value++} />)

    cy.contains('button', 'Increment from React').click()
    cy.contains('button', 'Increment from React').click()
    cy.get('[data-cy="react-label"]').should('have.text', 'Specs run: 2')
  })

  it('camelizes kebab-case attributes the way a Vue template writes them', () => {
    const onIncrement = cy.stub().as('onIncrement')

    cy.mount(() => h(CounterIsland, { label: 'Specs run', count: 1, 'on-increment': onIncrement }))

    cy.contains('button', 'Increment from React').click()
    cy.get('@onIncrement').should('have.been.calledOnce')
  })

  it('re-renders on nested reactive changes and passes no Vue proxies to React', () => {
    const owner = reactive({ name: 'Priya Raman' })
    const onPropsReceived = cy.stub().as('onPropsReceived')

    cy.mount(() => <CounterIsland label="Specs run" count={1} owner={owner} onPropsReceived={onPropsReceived} />)

    cy.get('[data-cy="react-owner"]').should('have.text', 'Owner: Priya Raman')

    cy.then(() => {
      owner.name = 'Marcus Chen'
    })

    cy.get('[data-cy="react-owner"]').should('have.text', 'Owner: Marcus Chen')

    cy.get('@onPropsReceived').should(() => {
      const calls = onPropsReceived.getCalls()

      expect(calls).to.have.length.greaterThan(1)

      for (const call of calls) {
        const props: CounterProps = call.args[0]

        expect(isProxy(props), 'props').to.equal(false)
        expect(isProxy(props.owner), 'props.owner').to.equal(false)
      }
    })
  })

  it('passes no Vue proxies to React through a cycle in the props', () => {
    const team = reactive({ name: 'Test Platform' })
    const owner: { name: string, team: typeof team, manager?: unknown } = { name: 'Priya Raman', team }
    const onPropsReceived = cy.stub().as('onPropsReceived')

    owner.manager = owner

    cy.mount(() => <CounterIsland label="Specs run" count={1} owner={owner} onPropsReceived={onPropsReceived} />)

    cy.get('@onPropsReceived').should(() => {
      const props = onPropsReceived.lastCall.args[0]

      expect(isProxy(props.owner.team), 'props.owner.team').to.equal(false)
      expect(props.owner.manager, 'props.owner.manager').to.equal(props.owner)
      expect(isProxy(props.owner.manager.team), 'props.owner.manager.team').to.equal(false)
    })
  })

  it('passes an object changed in place as the same object, so memoized children need replaced data', () => {
    const owner = ref({ name: 'Priya Raman' })

    cy.mount(() => <CounterIsland label="Specs run" count={1} owner={owner.value} />)

    cy.get('[data-cy="react-memo-owner"]').should('have.text', 'Memoized owner: Priya Raman')

    cy.then(() => {
      owner.value.name = 'Marcus Chen'
    })

    cy.get('[data-cy="react-owner"]').should('have.text', 'Owner: Marcus Chen')
    cy.get('[data-cy="react-memo-owner"]').should('have.text', 'Memoized owner: Priya Raman')

    cy.then(() => {
      owner.value = { name: 'Dana Okafor' }
    })

    cy.get('[data-cy="react-memo-owner"]').should('have.text', 'Memoized owner: Dana Okafor')
  })

  it('swaps the React tree when the component changes', () => {
    const component = shallowRef<typeof Counter | typeof Summary>(Counter)

    cy.mount(() => <ReactIsland component={component.value} props={{ label: 'Specs run', count: 4 }} />)

    cy.get('[data-cy="react-label"]').should('have.text', 'Specs run: 4')

    cy.then(() => {
      component.value = Summary
    })

    cy.get('[data-cy="react-summary"]').should('have.text', 'Summary of Specs run')
    cy.get('[data-cy="react-counter"]').should('not.exist')
  })

  it('routes data-cy to the container for ReactIsland and to React for a defined island', () => {
    const onPropsReceived = cy.stub().as('onPropsReceived')

    cy.mount(() => (
      <div>
        <ReactIsland data-cy="direct-island" component={Summary} props={{ label: 'Specs run' }} />
        <CounterIsland data-cy="defined-island" label="Specs run" count={1} onPropsReceived={onPropsReceived} />
      </div>
    ))

    cy.get('[data-cy="direct-island"] [data-cy="react-summary"]').should('be.visible')
    cy.get('[data-cy="react-counter"]').should('be.visible')
    cy.get('[data-cy="defined-island"]').should('not.exist')
    cy.get('@onPropsReceived').should('have.been.calledWithMatch', { 'data-cy': 'defined-island' })
  })

  it('renders a component and props passed to ReactIsland directly, with class on the container', () => {
    cy.mount(() => <ReactIsland class="p-4" component={Counter} props={{ label: 'Specs run', count: 2 }} />)

    cy.get('[data-cy="react-label"]').should('have.text', 'Specs run: 2')
    cy.get('[data-cy="react-counter"]').parent().should('have.class', 'p-4')
  })

  it('puts class and style on the container for a defined island', () => {
    cy.mount(() => <CounterIsland class="p-4" style={{ width: '300px' }} label="Specs run" count={2} />)

    cy.get('[data-cy="react-counter"]').parent()
    .should('have.class', 'p-4')
    .and('have.css', 'width', '300px')
  })

  it('unmounts the React tree with the Vue component', () => {
    const show = ref(true)
    const onUnmount = cy.stub().as('onUnmount')

    cy.mount(() => (
      <div data-cy="vue-parent">
        {show.value && <CounterIsland label="Specs run" count={1} onUnmount={onUnmount} />}
      </div>
    ))

    cy.get('[data-cy="react-counter"]').should('be.visible')
    cy.get('@onUnmount').should('not.have.been.called')

    cy.then(() => {
      show.value = false
    })

    cy.get('[data-cy="react-counter"]').should('not.exist')
    cy.get('[data-cy="vue-parent"]').should('be.empty')
    cy.get('@onUnmount').should('have.been.calledOnce')
  })
})
