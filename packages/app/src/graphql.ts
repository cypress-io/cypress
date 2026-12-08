import Debug from 'debug'
import type { DocumentNode } from 'graphql'
import { unref } from 'vue'
import { getOperationName } from '@urql/core'
import { useSubscription as urqlUseSubscription } from '@urql/vue'

const debugSubscription = Debug('cypress:app:graphql-subscription')

export function logSubscription (query: string | DocumentNode, variables: unknown) {
  const name = typeof query === 'string' ? undefined : getOperationName(query)

  debugSubscription('Subscribing to %s: Variables: %o', name, variables)
}

export const useSubscription: typeof urqlUseSubscription = (...args) => {
  logSubscription(unref(args[0].query), unref(args[0].variables))

  return urqlUseSubscription(...args)
}
