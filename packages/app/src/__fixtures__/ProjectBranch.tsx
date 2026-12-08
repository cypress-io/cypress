/** @jsxImportSource react */
import { gql } from '@urql/core'
import type { RequestPolicy } from '@urql/core'
import { useQuery } from 'urql'
import { useSubscription } from '../graphqlReact'
import { ProjectBranchFixtureDocument, ProjectBranchFixture_BranchChangeDocument } from '../generated/graphql'

gql`
query ProjectBranchFixture {
  currentProject {
    id
    title
    branch
  }
}
`

gql`
subscription ProjectBranchFixture_BranchChange {
  branchChange {
    id
    branch
  }
}
`

export interface ProjectBranchProps {
  requestPolicy?: RequestPolicy
}

export function ProjectBranch ({ requestPolicy }: ProjectBranchProps) {
  const [{ data }] = useQuery({ query: ProjectBranchFixtureDocument, requestPolicy })

  useSubscription({ query: ProjectBranchFixture_BranchChangeDocument })

  const project = data?.currentProject

  return (
    <p data-cy="react-project">
      {project ? `${project.title} on ${project.branch}` : 'No project in the cache'}
    </p>
  )
}
