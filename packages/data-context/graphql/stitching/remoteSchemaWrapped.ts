import { delegateToSchema } from '@graphql-tools/delegate'
import type { SubschemaConfig } from '@graphql-tools/delegate'
import { wrapSchema } from '@graphql-tools/wrap'
import type { DataContext } from '../../src'
import type { RequestPolicy } from '@urql/core'
import assert from 'assert'
import debugLib from 'debug'
import { BREAK, visit } from 'graphql'
import type { OperationDefinitionNode } from 'graphql'
import { remoteSchema } from './remoteSchema'

const debug = debugLib('cypress:graphql:remoteSchemaWrapped')

// Cloud fields that bypass the unauthenticated short-circuit in executeRemoteGraphQL.
const PUBLIC_CLOUD_FIELDS = new Set<string>(['cloudAppMessages'])

const COMMERCIAL_RECOMMENDATIONS_DISABLED = (): boolean => {
  return process.env.CYPRESS_COMMERCIAL_RECOMMENDATIONS === '0' || process.env.CYPRESS_COMMERCIAL_RECOMMENDATIONS === 'false'
}

export interface RemoteExecutionRoot {
  requestPolicy?: RequestPolicy
}

type RemoteExecutor = NonNullable<SubschemaConfig<any, any, any, DataContext>['executor']>

// Takes the remote schema & wraps with an "executor", allowing us to delegate
// queries we know should be executed against this server
export const remoteSchemaWrapped = wrapSchema<DataContext>({
  schema: remoteSchema,
  createProxyingResolver: ({
    subschemaConfig,
    operation,
    transformedSchema,
  }) => {
    return (source, args, context, info) => {
      return delegateToSchema({
        rootValue: source,
        schema: subschemaConfig,
        operation,
        transformedSchema,
        context,
        info,
      })
    }
  },
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- Safe because graphql-tools' Executor lets each caller pick the result type, and this returns the Cloud's result for the operation it is given
  executor: ((obj: Parameters<RemoteExecutor>[0]) => {
    const info = obj.info

    assert(obj.context?.cloud, 'Cannot execute without a DataContext')
    assert(info, 'Cannot execute without GraphQLResolveInfo')

    if (info.fieldName === 'cloudAppMessages' && COMMERCIAL_RECOMMENDATIONS_DISABLED()) {
      debug('cloudAppMessages disabled via CYPRESS_COMMERCIAL_RECOMMENDATIONS env var; returning empty')

      return { data: { cloudAppMessages: [] } }
    }

    const operationName = obj.context.cloud.makeOperationName(info)
    const rootValue: RemoteExecutionRoot = obj.rootValue ?? {}
    const requestPolicy = rootValue.requestPolicy ?? 'cache-first'

    debug('executing: %j', { rootValue: obj.rootValue, operationName, requestPolicy })

    const operationDoc = visit(obj.document, {
      OperationDefinition (node) {
        if (!node.name) {
          return {
            ...node, name: { kind: 'Name', value: operationName },
          } satisfies OperationDefinitionNode
        }

        return BREAK
      },
    })

    const context = obj.context

    return context.cloud.executeRemoteGraphQL({
      fieldName: info.fieldName,
      requestPolicy,
      operationType: obj.operationType ?? 'query',
      operationDoc,
      operationVariables: obj.variables,
      allowUnauthenticated: PUBLIC_CLOUD_FIELDS.has(info.fieldName),
      // When we respond eagerly with a result, but receive an updated value
      // for the query, we can "push" the data down using the pushFragment subscription
      onUpdatedResult (result) {
        context.graphql.pushResult({
          result: result?.[info.fieldName] ?? null,
          source: obj.rootValue,
          info,
          ctx: context,
        })
      },
    })
  }) as RemoteExecutor,
})
