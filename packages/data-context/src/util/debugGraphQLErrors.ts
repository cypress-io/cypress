import debugLib from 'debug'
import { GraphQLError } from 'graphql'

const debugErrors = debugLib(`cypress:data-context:graphql:errors`)

/**
 * The browser only logs GraphQL errors to its own DevTools console, so this
 * prints them to the terminal too when this namespace is enabled.
 */
export function debugGraphQLErrors (operationName: string | null | undefined, errors: readonly GraphQLError[] | undefined) {
  if (!debugErrors.enabled || !errors?.length) {
    return
  }

  for (const error of errors) {
    // Print the stack only for an Error a resolver threw. A syntax or
    // validation error's stack points into graphql itself, and a Cypress Cloud
    // error's originalError is the plain `{ message, path }` from the response.
    const thrownByResolver = error.originalError instanceof Error && !(error.originalError instanceof GraphQLError)

    debugErrors('%s failed at %s: %s', operationName ?? '(anonymous)', error.path?.join('.') ?? '(root)', thrownByResolver ? error.stack : error.message)
  }
}
