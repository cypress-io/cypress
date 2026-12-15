/** @jsxImportSource react */
import { defineComponent, h } from 'vue'
import { gql } from '@urql/core'
import { useQuery as useVueQuery } from '@urql/vue'
import { useQuery } from 'urql'
import { defineReactIsland } from '@packages/frontend-shared/src/react-island/defineReactIsland'
import { useSubscription } from './graphqlReact'
import { GraphqlReact_BranchChangeDocument, GraphqlReact_ProjectBranchDocument } from './generated/graphql'

gql`
query GraphqlReact_ProjectBranch {
  currentProject {
    id
    title
    branch
  }
}
`

gql`
subscription GraphqlReact_BranchChange {
  branchChange {
    id
    branch
  }
}
`

// `cache-only` never reaches the network, so this only renders a project that
// the Vue query has already written to the shared graphcache.
function ReactProjectBranch () {
  const [{ data }] = useQuery({ query: GraphqlReact_ProjectBranchDocument, requestPolicy: 'cache-only' })

  useSubscription({ query: GraphqlReact_BranchChangeDocument })

  const project = data?.currentProject

  if (!project) {
    return <p data-cy="react-project">No project in the cache</p>
  }

  return <p data-cy="react-project">{project.title} on {project.branch ?? 'no branch'}</p>
}

const ReactProjectBranchIsland = defineReactIsland(ReactProjectBranch)

const VueProjectBranch = defineComponent({
  name: 'VueProjectBranch',
  setup () {
    // A Vue composable in a Vue component's setup, not a React hook
    // eslint-disable-next-line @eslint-react/rules-of-hooks
    const query = useVueQuery({ query: GraphqlReact_ProjectBranchDocument })

    return () => {
      const project = query.data.value?.currentProject

      if (!project) {
        return null
      }

      return h('div', [
        h('p', { 'data-cy': 'vue-project', 'data-project-id': project.id }, `${project.title} on ${project.branch ?? 'no branch'}`),
        h(ReactProjectBranchIsland),
      ])
    }
  },
})

describe('urql in React islands', () => {
  it('reads the cache entry a Vue query wrote, through the same client', () => {
    cy.mount(() => h(VueProjectBranch))

    cy.get('[data-cy="vue-project"]').should('have.text', 'test-project on no branch')
    cy.get('[data-cy="react-project"]').should('have.text', 'test-project on no branch')
  })

  it('updates the React hook and the Vue component from one subscription event', () => {
    cy.mount(() => h(VueProjectBranch))

    cy.get('[data-cy="react-project"]').should('have.text', 'test-project on no branch')

    cy.get('[data-cy="vue-project"]').invoke('attr', 'data-project-id').then((projectId) => {
      cy.stubSubscriptionEvent(GraphqlReact_BranchChangeDocument, () => {
        return {
          branchChange: {
            __typename: 'CurrentProject' as const,
            id: projectId!,
            branch: 'feature/checkout-redesign',
          },
        }
      })
    })

    cy.get('[data-cy="vue-project"]').should('have.text', 'test-project on feature/checkout-redesign')
    cy.get('[data-cy="react-project"]').should('have.text', 'test-project on feature/checkout-redesign')
  })
})
