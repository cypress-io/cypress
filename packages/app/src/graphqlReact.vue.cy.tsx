import { defineComponent, ref } from 'vue'
import type { PropType } from 'vue'
import { useQuery } from '@urql/vue'
import type { RequestPolicy } from '@urql/core'
import { defineReactIsland } from '@packages/frontend-shared/src/react-island/defineReactIsland'
import { ProjectBranch } from './__fixtures__/ProjectBranch'
import { ProjectBranchFixtureDocument, ProjectBranchFixture_BranchChangeDocument } from './generated/graphql'

const ProjectBranchIsland = defineReactIsland(ProjectBranch)

// Reads the same query document as the React `ProjectBranch` fixture
const VueProjectBranch = defineComponent({
  props: {
    requestPolicy: {
      type: String as PropType<RequestPolicy>,
      default: undefined,
    },
  },
  setup (props) {
    const query = useQuery({ query: ProjectBranchFixtureDocument, requestPolicy: props.requestPolicy })

    return () => {
      const project = query.data.value?.currentProject

      return (
        <p data-cy="vue-project" data-project-id={project?.id}>
          {project ? `${project.title} on ${project.branch}` : 'No project in the cache'}
        </p>
      )
    }
  },
})

describe('urql React bindings', () => {
  it('renders a React query from the test client inside the island Provider', () => {
    cy.mount(() => <ProjectBranchIsland />)

    cy.get('[data-cy="react-project"]').should('contain.text', 'test-project on ')
  })

  it('reads in React what a Vue query wrote to the cache', () => {
    const showReact = ref(false)

    cy.mount(() => (
      <div>
        <VueProjectBranch />
        {showReact.value && <ProjectBranchIsland requestPolicy="cache-only" />}
      </div>
    ))

    cy.get('[data-cy="vue-project"]').should('contain.text', 'test-project on ')
    cy.then(() => {
      showReact.value = true
    })

    cy.get('[data-cy="react-project"]').should('contain.text', 'test-project on ')
  })

  it('reads in Vue what a React query wrote to the cache', () => {
    const showVue = ref(false)

    cy.mount(() => (
      <div>
        <ProjectBranchIsland />
        {showVue.value && <VueProjectBranch requestPolicy="cache-only" />}
      </div>
    ))

    cy.get('[data-cy="react-project"]').should('contain.text', 'test-project on ')
    cy.then(() => {
      showVue.value = true
    })

    cy.get('[data-cy="vue-project"]').should('contain.text', 'test-project on ')
  })

  it('finds nothing with cache-only when no query has filled the cache', () => {
    cy.mount(() => <ProjectBranchIsland requestPolicy="cache-only" />)

    cy.get('[data-cy="react-project"]').should('have.text', 'No project in the cache')
  })

  it('updates Vue and React from one cache entry when a React subscription receives an event', () => {
    cy.mount(() => (
      <div>
        <VueProjectBranch />
        <ProjectBranchIsland />
      </div>
    ))

    cy.get('[data-cy="react-project"]').should('contain.text', 'test-project on ')
    cy.get('[data-cy="vue-project"]').should('contain.text', 'test-project on ')
    cy.get('[data-cy="vue-project"]').invoke('attr', 'data-project-id').then((id) => {
      if (typeof id !== 'string') {
        throw new Error('The Vue component rendered no project id to address the subscription event to')
      }

      cy.stubSubscriptionEvent(ProjectBranchFixture_BranchChangeDocument, () => {
        return {
          __typename: 'Subscription' as const,
          branchChange: {
            __typename: 'CurrentProject' as const,
            id,
            branch: 'feature/shared-urql-cache',
          },
        }
      })
    })

    cy.get('[data-cy="vue-project"]').should('have.text', 'test-project on feature/shared-urql-cache')
    cy.get('[data-cy="react-project"]').should('have.text', 'test-project on feature/shared-urql-cache')
  })
})
