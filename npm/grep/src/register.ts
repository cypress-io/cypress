/// <reference types="cypress" />

import { parseGrep, shouldTestRun } from './utils'
import { version } from '../package.json'
import debug from 'debug'
const debugInstance = debug('@cypress/grep')

debugInstance.log = console.info.bind(console)
interface SuiteStackItem {
  name: string
  tags?: string[]
}

// function is intended to be called from the support file
export function register (): void {
  // preserve the real "it" function
  const _it = it
  const _describe = describe

  // define Cypress.grep function
  if (!Cypress.grep) {
    Cypress.grep = function grep (grep?: string, tags?: string, burn?: string): void {
      Cypress.expose('grep', grep)
      Cypress.expose('grepTags', tags)
      Cypress.expose('grepBurn', burn)
      Cypress.expose('grep-tags', null)
      Cypress.expose('grep-burn', null)
      Cypress.expose('burn', null)

      debugInstance('set new grep to "%o" restarting tests', { grep, tags, burn })
      restartTests()
    }
  }

  let grep: string | undefined = Cypress.expose('grep')

  if (grep) {
    grep = String(grep).trim()
  }

  const grepTags: string | undefined = Cypress.expose('grepTags') || Cypress.expose('grep-tags')
  const burnSpecified: string | undefined = Cypress.expose('grepBurn') || Cypress.expose('grep-burn') || Cypress.expose('burn')
  const grepUntagged: string | undefined = Cypress.expose('grepUntagged') || Cypress.expose('grep-untagged')

  if (!grep && !grepTags && !burnSpecified && !grepUntagged) {
    debugInstance('Nothing to grep, version %s', version)

    return
  }

  const grepBurn: number =
    Cypress.expose('grepBurn') ||
    Cypress.expose('grep-burn') ||
    Cypress.expose('burn') ||
    1

  const omitFiltered: boolean =
    Cypress.expose('grepOmitFiltered') || Cypress.expose('grep-omit-filtered')

  debugInstance('grep %o', { grep, grepTags, grepBurn, omitFiltered, version })
  if (!Cypress._.isInteger(grepBurn) || grepBurn < 1) {
    throw new Error(`Invalid grep burn value: ${grepBurn}`)
  }

  const parsedGrep = parseGrep(grep, grepTags)

  debugInstance('parsed grep %o', parsedGrep)

  if (it.name === 'itGrep') {
    debugInstance('already registered @cypress/grep')

    return
  }

  // @ts-expect-error - it is missing only, skip, and retries which are overridden below
  // eslint-disable-next-line no-global-assign -- @cypress/grep filters tests by replacing the global it
  it = function itGrep (name: string, options: any, callback?: Func | AsyncFunc): Mocha.Test | void[] {
    if (typeof options === 'function') {
      callback = options
      options = {}
    }

    if (!callback) {
      return _it(name, options)
    }

    const { nameToGrep, tagsToGrep } = resolveNameAndTags(name, options)

    const shouldRun = shouldTestRun(
      parsedGrep,
      nameToGrep,
      tagsToGrep,
      !!grepUntagged,
    )

    if (tagsToGrep && tagsToGrep.length) {
      debugInstance(
        'should test "%s" with tags %s run? %s',
        name,
        tagsToGrep.join(','),
        shouldRun,
      )
    } else {
      debugInstance('should test "%s" run? %s', nameToGrep, shouldRun)
    }

    if (shouldRun) {
      if (grepBurn > 1) {
        return Cypress._.times(grepBurn, (k) => {
          const fullName = `${name}: burning ${k + 1} of ${grepBurn}`

          _it(fullName, options, callback)
        })
      }

      return _it(name, options, callback)
    }

    if (omitFiltered) {
      return
    }

    return _it.skip(name, options, callback)
  }

  const suiteStack: SuiteStackItem[] = []

  // The title and tags a test is filtered on, including everything it
  // inherits from the suites it sits in.
  const resolveNameAndTags = (name: string, options: any) => {
    let configTags = options && options.tags

    if (typeof configTags === 'string') {
      configTags = [configTags]
    }

    return {
      nameToGrep: suiteStack
        .map((item) => item.name)
        .concat(name)
        .join(' '),
      tagsToGrep: suiteStack
        .flatMap((item) => item.tags)
        .concat(configTags)
        .filter(Boolean),
    }
  }

    // @ts-expect-error - it is missing only and skip which are overridden below
  // eslint-disable-next-line no-global-assign -- @cypress/grep filters tests by replacing the global describe
  describe = function describeGrep (name: string, options: any, callback?: Func | AsyncFunc): Mocha.Suite {
    if (typeof options === 'function') {
      callback = options
      options = {}
    }

    const stackItem: SuiteStackItem = { name }

    suiteStack.push(stackItem)

    if (!callback) {
      const result = _describe(name, options)

      suiteStack.pop()

      return result
    }

    let configTags = options && options.tags

    if (typeof configTags === 'string') {
      configTags = [configTags]
    }

    if (!configTags || !configTags.length) {
      _describe(name, options, callback)
      suiteStack.pop()

      return
    }

    stackItem.tags = configTags
    _describe(name, options, callback)
    suiteStack.pop()
  }

  // eslint-disable-next-line no-global-assign -- @cypress/grep filters tests by replacing the global context alias
  context = describe
  // eslint-disable-next-line no-global-assign -- @cypress/grep filters tests by replacing the global specify alias
  specify = it

  // A skipped test has to pass the filter too.  Mocha registers one as
  // pending, and a registered test is enough for its suite's before() hooks
  // to run, so handing a non-matching test straight to the real it.skip
  // defeats grepOmitFiltered and can fail a run over hooks belonging to
  // tests that were filtered out.
  // @ts-expect-error - itGrepSkip is narrower than Mocha's PendingTestFunction
  it.skip = function itGrepSkip (name: string, options: any, callback?: Func | AsyncFunc): Mocha.Test | void {
    if (typeof options === 'function') {
      callback = options
      options = {}
    }

    if (omitFiltered) {
      const { nameToGrep, tagsToGrep } = resolveNameAndTags(name, options)

      if (!shouldTestRun(parsedGrep, nameToGrep, tagsToGrep, !!grepUntagged)) {
        debugInstance('omitting skipped test "%s"', nameToGrep)

        return
      }
    }

    if (!callback) {
      return _it.skip(name, options)
    }

    return _it.skip(name, options, callback)
  }

  // mocha binds xit and xspecify to its own it.skip while setting up the BDD
  // interface, which happens before register() runs, so they still hold the
  // unfiltered skip and have to be pointed at the wrapper by hand.
  // eslint-disable-next-line no-global-assign
  xit = it.skip
  // eslint-disable-next-line no-global-assign
  xspecify = it.skip

  it.only = _it.only
  it.retries = _it.retries
  // @ts-expect-error - is missing each on Mocha.TestFunction type
  if (typeof _it.each === 'function') {
    // @ts-expect-error - is missing each on Mocha.TestFunction type
    it.each = _it.each
  }

  describe.skip = _describe.skip
  describe.only = _describe.only
  // @ts-expect-error - is missing each on Mocha.Suite type
  if (typeof _describe.each === 'function') {
    // @ts-expect-error - is missing each on Mocha.Suite type
    describe.each = _describe.each
  }
}

function restartTests (): void {
  setTimeout(() => {
    window.top.document.querySelector<HTMLButtonElement>('.reporter .restart').click()
  }, 0)
}
