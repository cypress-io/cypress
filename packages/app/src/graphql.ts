import Debug from 'debug'
import type { DocumentNode } from 'graphql'
import { useSubscription as urqlUseSubscription } from '@urql/vue'

const debugSubscription = Debug('cypress:app:graphql-subscription')

export function logSubscription (query: string | DocumentNode | unknown, variables: unknown) {
  const name = (query as any)?.definitions?.[0]?.name?.value

  debugSubscription('Subscribing to %s: Variables: %o', name, variables)
}

export const useSubscription: typeof urqlUseSubscription = (...args) => {
  logSubscription(args[0].query, args[0].variables)

  return urqlUseSubscription(...args)
}
