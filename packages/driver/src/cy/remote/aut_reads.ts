// Errors from test code that reads the AUT itself, such as calling a jQuery method on a locator
// or running `Cypress.$('button')` with no context. A custom query fails at once on one of these.
const autReadErrors = new WeakSet<object>()

export const markAutRead = <E extends object>(err: E): E => {
  autReadErrors.add(err)

  return err
}

export const isAutRead = (err: unknown): boolean => typeof err === 'object' && err !== null && autReadErrors.has(err)
