import $errUtils from '../../cypress/error_utils'
import type { QueryFunction } from '../../cypress/state'
import { isLocator } from './locators'
import { isAutRead } from './aut_reads'

export type QueryFactory = (this: unknown, ...args: unknown[]) => QueryFunction

// `TypeError: subject.querySelector is not a function`, or the first paragraph of a Cypress
// error, which may go on to suggest built-in commands a query can't chain
const describeCause = (err: object) => {
  const message = String(Reflect.get(err, 'message'))

  if (isAutRead(err)) {
    return message.split('\n\n')[0]
  }

  return `${Reflect.get(err, 'name')}: ${message}`
}

// `certain` when the error can only come from reading the AUT, and `possible` for a TypeError
// thrown while the subject was a locator, which can also be a bug in the query's own code
type AutRead = 'certain' | 'possible'

const customQueryError = (name: string, overwritten: boolean, autRead: AutRead, cause: string) => {
  return $errUtils.cypressErrByPath('experimental_driver.custom_query', {
    args: { cmd: name, overwritten, certain: autRead === 'certain', cause },
    errProps: { retry: false },
  })
}

// A custom query can only reach the AUT through the built-in queries it calls, so these are
// errors from reading a locator or the AUT's window as if they held the AUT's DOM. The
// built-in queries don't throw them, so retrying can't make them pass.
const readAutDirectly = (err: object, subject?: unknown): AutRead | undefined => {
  const name = Reflect.get(err, 'name')

  // a cross-origin AUT's document throws a SecurityError
  if (isAutRead(err) || name === 'SecurityError') {
    return 'certain'
  }

  // such as calling a method a locator doesn't have, like `subject.querySelector()`
  if (name === 'TypeError' && isLocator(subject)) {
    return 'possible'
  }

  return undefined
}

// Fails a query added with Commands.addQuery() or overwritten with Commands.overwriteQuery()
// once, when it reads the AUT directly, instead of retrying the error until it times out.
export const wrapCustomQuery = (name: string, fn: QueryFactory, overwritten: boolean): QueryFactory => {
  const rethrow = (err: unknown, subject?: unknown): never => {
    // an error the test's code threw comes from the spec's realm, so `instanceof Object` is false for it
    if (typeof err === 'object' && err !== null) {
      const autRead = readAutDirectly(err, subject)

      if (autRead) {
        throw customQueryError(name, overwritten, autRead, describeCause(err))
      }
    }

    throw err
  }

  return function (this: unknown, ...args: unknown[]) {
    let queryFn: QueryFunction

    try {
      queryFn = fn.apply(this, args)
    } catch (err) {
      return rethrow(err)
    }

    if (typeof queryFn !== 'function') {
      return queryFn
    }

    return (subject) => {
      try {
        return queryFn(subject)
      } catch (err) {
        return rethrow(err, subject)
      }
    }
  }
}
