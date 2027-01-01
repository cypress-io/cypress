import { beforeEach, describe, expect, it, vi } from 'vitest'
import { execute, parse } from 'graphql'
import type { FoundBrowser } from '@packages/types'
import type { DataContext } from '../../../src'
import { graphqlSchema } from '../../../graphql/schema'
import { createTestDataContext } from '../helper'

const chrome: FoundBrowser = { name: 'chrome', family: 'chromium', channel: 'stable', displayName: 'Chrome', path: '/usr/bin/google-chrome', version: '120.0.6099.109', majorVersion: '120' }

describe('the node query', () => {
  let ctx: DataContext

  const execute_ = (source: string, variableValues?: Record<string, unknown>) => {
    return execute({ schema: graphqlSchema, document: parse(source), contextValue: ctx, variableValues })
  }

  const run = async (source: string, variableValues?: Record<string, unknown>) => {
    const result = await execute_(source, variableValues)

    expect(result.errors).toBeUndefined()

    return result.data
  }

  beforeEach(() => {
    ctx = createTestDataContext('open')
    ctx.coreData.currentProject = '/Users/jane.doe/projects/todo-app'
    // @ts-expect-error - `_projectRoot` is private
    ctx.lifecycleManager._projectRoot = '/Users/jane.doe/projects/todo-app'
  })

  it('gives a Browser the id of its name, family and channel', async () => {
    ctx.coreData.activeBrowser = chrome

    const data = await run('{ currentProject { activeBrowser { id } } }')

    expect(Buffer.from(data?.currentProject.activeBrowser.id, 'base64').toString()).toEqual('Browser:chrome-chromium-stable')
  })

  it('resolves the current project from its id', async () => {
    const { currentProject } = await run('{ currentProject { id } }') ?? {}

    const data = await run('query Node ($id: ID!) { node(id: $id) { __typename id } }', { id: currentProject.id })

    expect(data?.node).toEqual({ __typename: 'CurrentProject', id: currentProject.id })
  })

  it('sends the node query for a Cloud id to the Cloud as cloudNode', async () => {
    const id = Buffer.from('CloudRun:ZQ9m3k').toString('base64')

    vi.spyOn(ctx.cloud, 'executeRemoteGraphQL').mockResolvedValue({ data: { cloudNode: { __typename: 'CloudRun', id, runNumber: 412 } } })

    await execute_(`{ node(id: "${id}") { id ... on CloudRun { runNumber } } }`)

    expect(ctx.cloud.executeRemoteGraphQL).toHaveBeenCalledWith(expect.objectContaining({ fieldName: 'cloudNode' }))
  })
})
