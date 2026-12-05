import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import debugLib from 'debug'
import dedent from 'dedent'
import path from 'path'
import { format } from 'util'
import type { ExecutionResult } from 'graphql'
import { execute, parse, subscribe } from 'graphql'
import type { DataContext } from '../../../src'
import { createTestDataContext, scaffoldProject } from '../helper'

describe('GraphQLDataSource', () => {
  let ctx: DataContext
  let projectPath: string
  let pushFragmentIterator: AsyncIterableIterator<ExecutionResult>
  let pushFragmentNextVal: Promise<ExecutionResult>

  beforeEach(async () => {
    ctx = createTestDataContext('open')
    ctx.update((d) => {
      d.user = {
        name: 'test tester',
        email: 'test@example.com',
        authToken: 'abc123',
      }
    })

    projectPath = await scaffoldProject('component-tests')
    await ctx.actions.project.setCurrentProject(projectPath)
    ctx.project.projectId = async () => 'abc123'

    pushFragmentIterator = await Promise.resolve(subscribe({
      schema: ctx.config.schema,
      contextValue: ctx,
      document: parse(`subscription {
        pushFragment {
          target
          fragment
          data
          errors
        }
      }`),
    })) as AsyncIterableIterator<ExecutionResult>

    pushFragmentNextVal = pushFragmentIterator.next().then(({ value }) => value)
  })

  afterEach(() => {
    process.chdir(path.join(__dirname, '../../../'))
    pushFragmentIterator.return()
    ctx.destroy()
  })

  function executeQuery (query: string) {
    return Promise.resolve(execute({
      document: parse(query),
      schema: ctx.config.schema,
      contextValue: ctx,
    }))
  }

  describe('pushed errors', () => {
    let lines: string[]
    let previousNamespaces: string
    const originalLog = debugLib.log

    beforeEach(() => {
      lines = []
      previousNamespaces = debugLib.disable()
      debugLib.enable('cypress:data-context:graphql:errors')
      debugLib.log = (...args: unknown[]) => {
        lines.push(format(...args))
      }
    })

    afterEach(() => {
      debugLib.log = originalLog
      debugLib.enable(previousNamespaces)
    })

    it('pushes and prints a field error from Cypress Cloud', async () => {
      const stubbedFetch = ctx.util.fetch

      ctx.util.fetch = async function (url, init) {
        const res = await stubbedFetch.call(this, url, init)

        if (!String(url).endsWith('/test-runner-graphql')) {
          return res
        }

        const body = await res.json()

        body.data.cloudViewer.fullName = null
        body.errors = [{ message: 'Unable to load the user profile', path: ['cloudViewer', 'fullName'] }]

        return new Response(JSON.stringify(body), { status: 200 })
      }

      await executeQuery(`query CypressViewer { cloudViewer { id fullName } }`)

      const { errors } = (await pushFragmentNextVal).data.pushFragment[0]

      expect(errors).toEqual([{ message: 'Unable to load the user profile', path: ['cloudViewer', 'fullName'], extensions: {} }])
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain('CypressViewer failed at cloudViewer.fullName: Unable to load the user profile')
    })

    it('pushes an error it catches with its message and the field path', async () => {
      const pushFragment = ctx.emitter.pushFragment.bind(ctx.emitter)

      vi.spyOn(ctx.emitter, 'pushFragment').mockImplementationOnce(() => {
        throw new Error('Cannot write the fragment for cloudViewer')
      }).mockImplementation(pushFragment)

      await executeQuery(`query CypressViewer { cloudViewer { id } }`)

      const { data, errors } = (await pushFragmentNextVal).data.pushFragment[0]

      expect(data).toBeNull()
      expect(errors).toEqual([{ message: 'Cannot write the fragment for cloudViewer', locations: [{ line: 1, column: 23 }], path: ['cloudViewer'] }])
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain('CypressViewer failed at cloudViewer: Error: Cannot write the fragment for cloudViewer')
    })
  })

  describe('pushQueryFragment', () => {
    it('calls "pushQueryFragment" on a query field that has resolved', async () => {
      const result = await executeQuery(`{ cloudViewer { id } }`)

      // Initial cloudViewer result returns null
      expect(result.data.cloudViewer).toEqual(null)

      const { target, data, fragment } = (await pushFragmentNextVal).data.pushFragment[0]

      expect(target).toEqual('Query')
      expect(data).toEqual({
        cloudViewer: {
          id: 'Q2xvdWRVc2VyOjE=',
        },
      })

      expect(fragment.trim()).toEqual(dedent`
        fragment GeneratedFragment on Query {
          cloudViewer {
            id
          }
        }
      `)
    })
  })

  describe('pushNodeFragment', () => {
    it('calls "pushNodeFragment" on a node field that eventually resolves', async () => {
      const result = await executeQuery(`{ currentProject { id cloudProject { __typename ... on CloudProject { id name } } } }`)

      // Initial cloudProject result returns null
      expect(result.data.currentProject.cloudProject).toBeNull()

      const { target, data, fragment } = (await pushFragmentNextVal).data.pushFragment[0]

      expect(target).toEqual('CurrentProject')
      expect(data).toEqual({
        __typename: 'CurrentProject',
        cloudProject: {
          __typename: 'CloudProject',
          id: 'Q2xvdWRQcm9qZWN0OjY=',
          name: 'cloud-project-abc123',
        },
        id: Buffer.from(`CurrentProject:${projectPath}`, 'utf8').toString('base64'),
      })

      expect(fragment.trim()).toEqual(dedent`
        fragment GeneratedFragment on CurrentProject {
          id
          cloudProject {
            __typename
            ... on CloudProject {
              id
              name
            }
          }
        }
      `)
    })

    it('calls "pushNodeFragment" on a node field that eagerly resolves, but has an updated value', async () => {
      const result = await executeQuery(`{ cloudViewer { id } }`)

      // Initial cloudProject result returns null
      expect(result.data.cloudViewer).toBeNull()
      await pushFragmentNextVal

      pushFragmentNextVal = pushFragmentIterator.next().then(({ value }) => value)

      const result2 = await executeQuery(`{ cloudViewer { id cloudOrganizationsUrl } }`)

      // Initial cloudProject result returns null
      expect(result2.data.cloudViewer).toEqual({ id: 'Q2xvdWRVc2VyOjE=', cloudOrganizationsUrl: null })

      const { target, data, fragment } = (await pushFragmentNextVal).data.pushFragment[0]

      expect(target).toEqual('Query')
      expect(data).toEqual({
        cloudViewer: {
          id: 'Q2xvdWRVc2VyOjE=',
          cloudOrganizationsUrl: 'http://dummy.cypress.io/organizations',
        },
      })

      expect(fragment.trim()).toEqual(dedent`
        fragment GeneratedFragment on Query {
          cloudViewer {
            id
            cloudOrganizationsUrl
          }
        }
      `)
    })
  })
})
