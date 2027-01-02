import _ from 'lodash'
import { allCommands } from '../cy/commands'
import { addCommand as addNetstubbingCommand } from '../cy/net-stubbing'
import $errUtils from './error_utils'
import $stackUtils from './stack_utils'
import type { $Cy } from './cy'
import type { QueryFunction } from './state'

// Built-in commands that Cypress.Commands.add() may replace without an error,
// because support files commonly define their own: `mount` is added by the
// component testing support file, `hover` is a stub that throws until a user
// adds one, and users' support files define `group` to nest their steps.
const PLACEHOLDER_COMMANDS = ['mount', 'hover', 'group']

const builtInCommands = [
  // `default` is necessary if a file uses `export default` syntax.
  // @ts-expect-error - not every command module has a default export
  ..._.toArray(allCommands).map((c) => c.default || c),
  addNetstubbingCommand,
]

const getTypeByPrevSubject = (prevSubject) => {
  if (prevSubject === 'optional') {
    return 'dual'
  }

  if (prevSubject) {
    return 'child'
  }

  return 'parent'
}

const internalError = (path, args) => {
  $errUtils.throwErrByPath(path, {
    args,
    stack: (new (cy.state('specWindow').Error)('add command stack')).stack,
    errProps: {
      appendToStack: {
        title: 'From Cypress Internals',
        content: $stackUtils.stackWithoutMessage((new Error('add command internal stack')).stack || ''),
      } },
  })
}

export default {
  create: (Cypress: Cypress.Cypress, cy: $Cy, state, config) => {
    const reservedCommandNames = new Set(Object.keys(cy))
    const commands = {}
    const queries = {}

    // we track built in commands to ensure users cannot
    // add custom commands with the same name
    const builtInCommandNames = {}
    let addingBuiltIns

    // the driver's own commands are added first; a built-in of the same name is left out
    const driverCommandNames = new Set<string>()
    let addingDriverCommands = false

    const isReplacedByDriver = (name: string) => {
      if (addingDriverCommands) {
        driverCommandNames.add(name)

        return false
      }

      return addingBuiltIns && driverCommandNames.has(name)
    }

    const wrapCustomQuery = (name: string, fn, overwritten: boolean) => cy.driver.wrapCustomQuery?.(name, fn, overwritten) ?? fn

    const Commands = {
      addAllSync (obj) {
        // perf loop
        for (const name in obj) {
          const fn = obj[name]

          Commands.addSync(name, fn)
        }

        // prevent loop comprehension
        return null
      },

      addSync (name: string, fn: (...args: any[]) => any) {
        if (isReplacedByDriver(name)) {
          return
        }

        return cy.addCommandSync(name, fn)
      },

      addAll (options, obj) {
        if (!obj) {
          obj = options
          options = {}
        }

        // perf loop
        for (const name in obj) {
          const fn = obj[name]

          Commands.add(name, options, fn)
        }

        // prevent loop comprehension
        return null
      },

      add (name, options, fn) {
        if (isReplacedByDriver(name)) {
          return
        }

        if (builtInCommandNames[name]) {
          internalError('miscellaneous.invalid_new_command', { name })
        }

        if (reservedCommandNames.has(name)) {
          internalError('miscellaneous.reserved_command', { name })
        }

        if (addingBuiltIns && !PLACEHOLDER_COMMANDS.includes(name)) {
          builtInCommandNames[name] = true
        }

        if (_.isFunction(options)) {
          fn = options
          options = {}
        }

        const { prevSubject } = options

        // normalize type by how they validate their
        // previous subject (unless they're explicitly set)
        const type = options.type ?? getTypeByPrevSubject(prevSubject)

        commands[name] = {
          name,
          fn,
          type,
          prevSubject,
        }

        return cy.addCommand(commands[name])
      },

      overwrite (name, fn) {
        const original = commands[name]

        if (queries[name]) {
          internalError('miscellaneous.invalid_overwrite_query_with_command', { name })
        }

        if (!original) {
          internalError('miscellaneous.invalid_overwrite', { name, type: 'command' })
        }

        function originalFn (...args) {
          const current = state('current')
          let storedArgs = args

          if (current.get('type') === 'child') {
            storedArgs = args.slice(1)
          }

          current.set('args', storedArgs)

          return original.fn.apply(this, args)
        }

        const overridden = _.clone(original)

        overridden.fn = function (...args) {
          args = ([] as any).concat(originalFn, args)

          return fn.apply(this, args)
        }

        return cy.addCommand(overridden)
      },

      addQuery (name: string, fn: (...args: any[]) => QueryFunction) {
        if (isReplacedByDriver(name)) {
          return
        }

        if (reservedCommandNames.has(name)) {
          internalError('miscellaneous.reserved_command_query', { name })
        }

        if (cy[name]) {
          internalError('miscellaneous.invalid_new_query', { name })
        }

        if (addingBuiltIns) {
          builtInCommandNames[name] = true
        }

        queries[name] = fn
        cy.addQuery({ name, fn: addingBuiltIns ? fn : wrapCustomQuery(name, fn, false) })
      },

      overwriteQuery (name: string, fn: (...args: any[]) => QueryFunction) {
        if (commands[name]) {
          internalError('miscellaneous.invalid_overwrite_command_with_query', { name })
        }

        const original = queries[name]

        if (!original) {
          internalError('miscellaneous.invalid_overwrite', { name, type: 'command' })
        }

        queries[name] = function overridden (...args) {
          args.unshift(original)

          return fn.apply(this, args)
        }

        cy.addQuery({ name, fn: wrapCustomQuery(name, queries[name], true) })
      },
    }

    addingBuiltIns = true
    addingDriverCommands = true
    for (const cmd of cy.driver.commands) {
      cmd(Commands, Cypress, cy, state, config)
    }
    addingDriverCommands = false

    for (const cmd of builtInCommands) {
      cmd(Commands, Cypress, cy, state, config)
    }
    addingBuiltIns = false

    return Commands
  },
}
