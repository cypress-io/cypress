import $errUtils from '../../cypress/error_utils'
import type { QueryFunction } from '../../cypress/state'
import { isLocatorMisuse, isRemoteSubject } from './locators'

export type QueryFactory = (this: unknown, ...args: unknown[]) => QueryFunction

// `TypeError: subject.querySelector is not a function`, or the first paragraph of a locator
// misuse error, which goes on to suggest built-in commands a query can't chain
const describeCause = (err: Error) => {
  if (isLocatorMisuse(err)) {
    return err.message.split('\n\n')[0]
  }

  return `${err.name}: ${err.message}`
}

const customQueryError = (name: string, overwritten: boolean, cause: string) => {
  return $errUtils.cypressErrByPath('experimental_driver.custom_query', {
    args: { cmd: name, overwritten, cause },
    errProps: { retry: false },
  })
}

// A custom query can only reach the AUT through the built-in queries it calls, so these are
// errors from reading a locator or the AUT's window as if they held the AUT's DOM. The
// built-in queries don't throw them, so retrying can't make them pass.
const readAutDirectly = (err: unknown, subject?: unknown): err is Error => {
  // an error the test's code threw comes from the spec's realm, so `instanceof Object` is false for it
  if (typeof err !== 'object' || err === null) {
    return false
  }

  if (isLocatorMisuse(err)) {
    return true
  }

  const name = Reflect.get(err, 'name')

  // a cross-origin AUT's document
  if (name === 'SecurityError') {
    return true
  }

  // a method a locator doesn't have, such as `subject.querySelector()`
  return name === 'TypeError' && isRemoteSubject(subject)
}

// Fails a query added with Commands.addQuery() or overwritten with Commands.overwriteQuery()
// once, when it reads the AUT directly, instead of retrying the error until it times out.
export const wrapCustomQuery = (name: string, fn: QueryFactory, overwritten: boolean): QueryFactory => {
  const rethrow = (err: unknown, subject?: unknown): never => {
    if (readAutDirectly(err, subject)) {
      throw customQueryError(name, overwritten, describeCause(err))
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
