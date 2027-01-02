import { beforeEach, describe, expect, it, vi } from 'vitest'
import { execute, parse } from 'graphql'
import type { DataContext } from '../../../src'
import { graphqlSchema } from '../../../graphql/schema'
import { createTestDataContext } from '../helper'

const CLOUD_PROJECT_REMOTE = `{
  currentProject {
    cloudProjectRemote(name: "cloudProjectInSpecsList") {
      id
      operation
      fetchingStatus
      data { __typename ... on CloudProject { id name } }
    }
  }
}`

const LOAD_REMOTE_FETCHABLES = `mutation LoadRemoteFetchables ($ids: [ID!]!) {
  loadRemoteFetchables(ids: $ids) {
    id
    fetchingStatus
  }
}`

describe('remoteField', () => {
  let ctx: DataContext

  const run = async (source: string, variableValues?: Record<string, unknown>) => {
    return execute({ schema: graphqlSchema, document: parse(source), contextValue: ctx, variableValues })
  }

  beforeEach(() => {
    ctx = createTestDataContext('open')
    ctx.coreData.currentProject = '/Users/jane.doe/projects/todo-app'
    vi.spyOn(ctx.project, 'maybeGetProjectId').mockResolvedValue('ypt4pf')
    vi.spyOn(ctx.cloud, 'readFromCache').mockReturnValue(null)
    vi.spyOn(ctx.cloud, 'executeRemoteGraphQL').mockResolvedValue({ data: { cloudProjectBySlug: { __typename: 'CloudProject', id: 'Q2xvdWRQcm9qZWN0Onlwd', name: 'todo-app' } } })
  })

  it('builds the Cloud operation for the remote field without fetching it', async () => {
    const result = await run(CLOUD_PROJECT_REMOTE)

    expect(result.errors).toBeUndefined()
    expect(result.data?.currentProject.cloudProjectRemote.fetchingStatus).toEqual('NOT_FETCHED')
    expect(result.data?.currentProject.cloudProjectRemote.operation).toContain('cloudProjectBySlug(slug: $slug)')
    expect(ctx.cloud.executeRemoteGraphQL).not.toHaveBeenCalled()
  })

  it('refuses a selection that aliases the data field', async () => {
    const result = await run(`{
      currentProject {
        cloudProjectRemote(name: "cloudProjectInSpecsList") {
          id
          data { __typename }
          project: data { __typename }
        }
      }
    }`)

    expect(result.errors?.[0]?.message).toContain('Cannot alias the data field')
  })

  it('refetches a remote field by the id it returned', async () => {
    const resolved = await run(CLOUD_PROJECT_REMOTE)
    const id = resolved.data?.currentProject.cloudProjectRemote.id

    const result = await run(LOAD_REMOTE_FETCHABLES, { ids: [id] })

    expect(result.errors).toBeUndefined()
    expect(result.data?.loadRemoteFetchables).toEqual([{ id, fetchingStatus: 'FETCHING' }])
    expect(ctx.cloud.executeRemoteGraphQL).toHaveBeenCalledWith(expect.objectContaining({ operationVariables: { slug: 'ypt4pf' } }))
  })

  it('refuses to refetch an id whose type has not resolved', async () => {
    const resolved = await run(CLOUD_PROJECT_REMOTE)
    const [, operationHash, variables] = Buffer.from(resolved.data?.currentProject.cloudProjectRemote.id, 'base64').toString().split(':')
    const id = Buffer.from(`RemoteFetchableCloudProjectSpecResult:${operationHash}:${variables}`).toString('base64')

    const result = await run(LOAD_REMOTE_FETCHABLES, { ids: [id] })

    expect(result.errors?.[0]?.message).toContain('Unable to execute RemoteFetchable')
  })
})
