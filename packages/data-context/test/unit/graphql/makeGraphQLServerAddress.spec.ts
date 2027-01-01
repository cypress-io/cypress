import { afterEach, describe, expect, it, vi } from 'vitest'
import { Server } from 'http'
import { setCtx } from '../../../src'
import { makeGraphQLServer } from '../../../graphql/makeGraphQLServer'
import { createTestDataContext } from '../helper'

describe('makeGraphQLServer without a TCP address', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('closes the server and rejects', async () => {
    delete process.env.CYPRESS_INTERNAL_GRAPHQL_PORT
    const ctx = createTestDataContext('open')

    setCtx(ctx)
    vi.spyOn(Server.prototype, 'address').mockReturnValue(null)
    const close = vi.spyOn(Server.prototype, 'close')

    await expect(makeGraphQLServer()).rejects.toThrow('Expected the GraphQL server to listen on a TCP port, got null')
    expect(close).toHaveBeenCalled()
    expect(ctx.coreData.servers.gqlServer).toBeUndefined()
  })
})
