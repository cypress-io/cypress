/** @jsxImportSource react */
import { useQuery } from 'urql'
import { useSubscription } from './graphqlReact'
import { FlakyInformationProjectFragmentDoc, GraphqlReact_BranchChangeDocument, GraphqlReact_ProjectBranchDocument } from './generated/graphql-test'
import type { FlakyInformationProjectFragment } from './generated/graphql-test'

function ProjectBranch () {
  const [{ data }] = useQuery({ query: GraphqlReact_ProjectBranchDocument })

  useSubscription({ query: GraphqlReact_BranchChangeDocument })

  const project = data?.currentProject

  if (!project) {
    return null
  }

  return <p data-cy="react-project" data-project-id={project.id}>{project.title} on {project.branch ?? 'no branch'}</p>
}

function FlakyProject ({ gql }: { gql: FlakyInformationProjectFragment }) {
  return <p data-cy="react-flaky-project">{gql.projectId} on {gql.branch ?? 'no branch'}</p>
}

describe('React component test harness in app', () => {
  it('runs React queries and subscriptions against the test client', () => {
    cy.mountReact(<ProjectBranch />)

    cy.get('[data-cy="react-project"]').should('have.text', 'test-project on no branch')

    cy.get('[data-cy="react-project"]').invoke('attr', 'data-project-id').then((projectId) => {
      cy.stubSubscriptionEvent(GraphqlReact_BranchChangeDocument, () => {
        return {
          branchChange: {
            __typename: 'CurrentProject' as const,
            id: projectId!,
            branch: 'feature/react-harness',
          },
        }
      })
    })

    cy.get('[data-cy="react-project"]').should('have.text', 'test-project on feature/react-harness')
  })

  it('mounts a React component with a GraphQL fragment and takes a Percy snapshot', () => {
    cy.mountFragmentReact(FlakyInformationProjectFragmentDoc, {
      onResult: (result) => {
        result.branch = 'main'
      },
      render: (gql) => <FlakyProject gql={gql} />,
    })

    cy.get('[data-cy="react-flaky-project"]').should('have.text', 'some-test-title-id on main')

    cy.percySnapshot()
  })
})
