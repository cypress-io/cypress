import Debug from 'debug'
import { useEffect } from 'react'
import { createRequest, getOperationName, useSubscription as urqlUseSubscription } from 'urql'

const debugSubscription = Debug('cypress:app:graphql-subscription')

/**
 * urql's React `useSubscription`, logging each subscription it opens to
 * `cypress:app:graphql-subscription`, as `useSubscription` in `./graphql` does
 * for Vue components.
 */
export const useSubscription: typeof urqlUseSubscription = (...args) => {
  const [{ query, variables, pause }] = args
  const request = createRequest(query, variables)

  // Logged once per subscription rather than on every render: the request key
  // only changes with the query or its variables.
  useEffect(() => {
    if (!pause) {
      debugSubscription('Subscribing to %s: Variables: %o', getOperationName(request.query), request.variables)
    }
  }, [request.key, pause])

  return urqlUseSubscription(...args)
}
