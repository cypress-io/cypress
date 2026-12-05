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
    // Print the stack only for an Error thrown outside graphql, such as by a
    // resolver. A syntax or validation error's stack points into graphql itself,
    // and a Cypress Cloud error's originalError is the plain `{ message, path }`
    // from the response, which has no stack.
    const thrownOutsideGraphql = error.originalError instanceof Error && !(error.originalError instanceof GraphQLError)

    debugErrors('%s failed at %s: %s', operationName ?? '(anonymous)', error.path?.join('.') ?? '(root)', thrownOutsideGraphql ? error.stack : error.message)
  }
}
