// The capture code is loaded from Cypress Cloud and can throw a value that is not an Error,
// and `in` throws on a primitive.
export const isAggregateError = (error: unknown): error is AggregateError => {
  return typeof error === 'object' && error !== null && 'errors' in error && Array.isArray(error.errors)
}
