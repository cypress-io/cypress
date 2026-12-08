import { useEffect } from 'react'
import { createRequest } from '@urql/core'
import { useSubscription as urqlUseSubscription } from 'urql'
import type { SubscriptionHandler, UseSubscriptionArgs, UseSubscriptionResponse } from 'urql'
import { logSubscription } from './graphql'

export function useSubscription<Data = any, Result = Data, Variables extends object = object> (
  args: UseSubscriptionArgs<Variables, Data>,
  handler?: SubscriptionHandler<Data, Result>,
): UseSubscriptionResponse<Result, Variables> {
  // urql starts a new subscription only when this key, which covers the query
  // and variables, changes. Log on the same condition rather than on every render.
  const { key } = createRequest(args.query, args.variables)

  useEffect(() => {
    if (!args.pause) {
      logSubscription(args.query, args.variables)
    }
  }, [key, args.pause])

  return urqlUseSubscription(args, handler)
}
