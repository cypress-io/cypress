/** @jsxImportSource react */
import { GlobalProjectCardFragmentDoc } from './generated/graphql-test'
import type { GlobalProjectCardFragment } from './generated/graphql-test'

function ProjectList ({ projects }: { projects: readonly GlobalProjectCardFragment[] }) {
  return (
    <ul data-cy="react-projects">
      {projects.map((project) => (
        <li key={project.id} data-cy="react-project">{project.title}: {project.projectRoot}</li>
      ))}
    </ul>
  )
}

describe('React component test harness in launchpad', () => {
  it('mounts a React component with a GraphQL fragment list and takes a Percy snapshot', () => {
    cy.mountFragmentListReact(GlobalProjectCardFragmentDoc, {
      render: (gql) => <ProjectList projects={gql} />,
    })

    cy.get('[data-cy="react-project"]').first().should('have.text', 'some-test-title: /usr/local/dev/projects/some-test-title')

    cy.percySnapshot()
  })
})
