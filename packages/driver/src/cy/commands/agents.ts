import _ from 'lodash'
import sinon from 'sinon'

import Promise from 'bluebird'

import $utils from '../../cypress/utils'
import $errUtils from '../../cypress/error_utils'
import $stackUtils from '../../cypress/stack_utils'
import type { RemoteStubBehavior, RemoteStubCall, RemoteStubFakeError, RemoteStubMissing, RemoteStubSpec } from '@packages/types'
import { isExperimentalDriverEnabled, serializeCallback } from '../remote'
import { isDocumentLocator, isRemoteSubject, isWindowLocator, setWindowAssignmentHandler } from '../remote/locators'
import type { WindowLocator } from '../remote/locators'
import { fromPageValue, isPageValue, toPageError, toPageValue } from '../remote/stub_values'

type Counts = {
  spy: number
  stub: number
  children: Record<string, number>
}

// the spec's half of a stub or spy on the AUT's window, which records the calls the AUT reports
interface RemoteAgent {
  // its path from the AUT's window, such as `analytics.track`
  method: string
  // the test that created it, so a report that arrives after that test is dropped
  test: number
  behaviors: () => RemoteStubBehavior[]
  record: (args: unknown[], returned: unknown) => void
}

interface MissingRemoteStub {
  id: string
  method: string
  missing: RemoteStubMissing
}

// A stub or spy created without a target, which `win.sendEvent = cy.stub()` can send to the AUT. Its behaviors
// are kept as they're set, so they can be sent when it's assigned and each time they change.
interface Assignable {
  type: 'spy' | 'stub'
  behaviors: RemoteStubBehavior[]
  ids: string[]
}

const BEHAVIORS: Record<string, (...params: any[]) => RemoteStubBehavior> = {
  returns: (value) => ({ kind: 'returns', value: toPageValue(value) }),
  resolves: (value) => ({ kind: 'resolves', value: toPageValue(value) }),
  throws: (error) => ({ kind: 'throws', error: toPageError(error) }),
  rejects: (error) => ({ kind: 'rejects', error: toPageError(error) }),
  callsFake: (fn) => ({ kind: 'callsFake', source: serializeCallback(fn) }),
  callThrough: () => ({ kind: 'callThrough' }),
}

// Calls `onBehavior` with each behavior set on the agent or a `withArgs` child of it, which still applies
// the behavior to the agent itself if it has one of its own.
const trackBehaviors = (agent, onBehavior: (behavior: RemoteStubBehavior) => void) => {
  const track = (target, args?: unknown[]) => {
    for (const [name, toBehavior] of Object.entries(BEHAVIORS)) {
      const own = target[name]

      target[name] = (...params) => {
        const behavior = toBehavior(...params)

        onBehavior(args ? { ...behavior, args } : behavior)

        return typeof own === 'function' ? own.apply(target, params) : target
      }
    }
  }

  track(agent)

  const { withArgs } = agent

  agent.withArgs = function (...args) {
    const child = withArgs.apply(this, args)

    track(child, args.map(toPageValue))

    return child
  }
}

// `fixture is not defined` in Chrome and Firefox, `Can't find variable: fixture` in WebKit
const missingName = (message: string) => /^(\S+) is not defined/.exec(message)?.[1] ?? /^Can't find variable: (\S+)/.exec(message)?.[1]

let counts: Counts | null = null

sinon.setFormatter($utils.stringifyArg.bind($utils))

const createSandbox = () => {
  return sinon.createSandbox().usingPromise(Promise)
}

const display = (name) => {
  if (name === 'spy') {
    return 'Spied Obj'
  }

  if (name === 'stub') {
    return 'Stubbed Obj'
  }

  return ''
}

const formatArgs = (args) => {
  return _.map(args, (arg) => {
    return $utils.stringifyArg(arg)
  })
}

const getMessage = (method, args) => {
  method = method ?? 'function'

  args = args.length > 3
    ? formatArgs(args.slice(0, 3)).concat('...')
    : formatArgs(args)

  return `${method}(${args.join(', ')})`
}

const onInvoke = function (Cypress, obj, args) {
  const { agent } = obj
  const agentName = agent._cyName

  // fakes are children of the agent created with `withArgs`
  const fakes = agent.matchingFakes(args)

  agent._cyLog.set('callCount', agent.callCount)
  for (const fake of fakes) {
    fake._cyLog.set('callCount', fake.callCount)
  }

  // bail if we've turned off logging this agent
  if (agent._log === false) {
    return
  }

  const logProps: Record<string, any> = {
    name: agentName,
    message: obj.message,
    state: obj.error ? 'failed' : 'passed',
    type: 'parent',
    end: true,
    snapshot: !agent._noSnapshot,
    event: true,
    consoleProps () {
      const consoleObj: Record<string, any> = {}

      consoleObj.name = `${agentName} called`
      consoleObj.error = null

      consoleObj[agent._cyType] = agent
      consoleObj['Call #'] = agent.callCount
      consoleObj.Alias = agent._cyAlias

      consoleObj[display(obj.name)] = obj.obj
      consoleObj.Arguments = obj.call.args
      consoleObj.Context = obj.call.thisValue
      consoleObj.Returned = obj.call.returnValue

      if (obj.error) {
        consoleObj.Error = obj.error.stack
      }

      for (const fake of fakes) {
        const count = fake._cyCount

        consoleObj[`Child ${fake._cyType} (${count})`] = '---'
        consoleObj[`  ${count} ${fake._cyType}`] = fake
        consoleObj[`  ${count} call #`] = fake.callCount
        consoleObj[`  ${count} alias`] = fake._cyAlias
        consoleObj[`  ${count} matching arguments`] = fake.matchingArguments
      }

      return consoleObj
    },
  }

  const aliases = _.compact([agent._cyAlias].concat(_.map(fakes, '_cyAlias')))

  if (aliases.length) {
    logProps.alias = aliases
    logProps.aliasType = 'agent'
  }

  return Cypress.log(logProps)
}

const onError = (err) => {
  return $errUtils.throwErr(err)
}

// create a global sandbox
// to be used through all the tests
const sandbox = createSandbox()

const reset = () => {
  counts = {
    spy: 0,
    stub: 0,
    children: {},
  }

  sandbox.restore()

  return null
}

export default function (Commands, Cypress, cy, state) {
  // reset initially on a new run because we could be
  // re-running from the UI or from a spec file change
  reset()

  const resetAndSetSandbox = () => {
    reset()

    // attach the sandbox to state
    return state('sandbox', sandbox)
  }

  // stubs and spies on the AUT's window under the experimental driver, by the id the AUT reports calls with
  const remoteAgents = new Map<string, RemoteAgent>()
  const assignables = new WeakMap<object, Assignable>()
  // cy.stub() and its behavior methods are synchronous, but each change reaches the AUT through automation.
  // The next command waits for them, so a stub can't be called before the behavior set up for it is in place.
  const pendingRemoteChanges = new Set<Promise<unknown>>()
  let isWaitingForRemoteChanges = false
  // the first change the AUT couldn't apply, which fails the next command
  let remoteChangeError: Error | undefined
  // stubs the current document lacks an object or method for, which fail the next command unless it navigates
  let missingRemoteStubs: MissingRemoteStub[] = []
  // stubs a navigation may have given what they lacked, checked again once it's done
  let recheckRemoteStubs: MissingRemoteStub[] = []
  // bumped when a test ends and when the next one starts, so a report or change that settles late is dropped
  let remoteTest = 0

  const endRemoteTest = () => {
    remoteTest += 1
    remoteChangeError = undefined
    missingRemoteStubs = []
    recheckRemoteStubs = []
  }

  const resetRemoteAgents = () => {
    endRemoteTest()

    if (!remoteAgents.size) {
      return
    }

    remoteAgents.clear()
    Cypress.automation('remote:stubs:reset', {}).catch(() => {})
  }

  // before each of our tests we always want
  // to reset the counts + the sandbox
  Cypress.on('test:before:run', resetAndSetSandbox)
  Cypress.on('test:before:run', resetRemoteAgents)
  Cypress.on('test:after:run', endRemoteTest)

  const fail = (err: Error) => {
    const reject = state('reject')

    // a finished run's reject is left in state and does nothing
    if (reject && state('promise')?.isPending()) {
      return reject(err)
    }

    return cy.fail(err, { async: true })
  }

  const fakeReferenceError = (method: string, error: RemoteStubFakeError) => {
    const err = $errUtils.errByPath('experimental_driver.stub_fake_reference_error', { method, name: missingName(error.message) ?? 'a name', error: `${error.name}: ${error.message}` })

    err.name = error.name

    if (error.stack) {
      err.stack = $stackUtils.replacedStack(err, error.stack)
    }

    return err
  }

  // the AUT reports each call to a remote stub or spy, which is replayed on its agent so sinon records it
  Cypress.on('internal:remote:stub:call', (call: RemoteStubCall) => {
    const remote = remoteAgents.get(call.id)

    if (!remote || remote.test !== remoteTest) {
      return
    }

    // an async fake's rejection comes after the call it belongs to was recorded
    if ('args' in call) {
      const replayArgs = fromPageValue(call.args)

      remote.record(Array.isArray(replayArgs) ? replayArgs : [], fromPageValue(call.returned))
    }

    if (call.fakeError) {
      fail(fakeReferenceError(remote.method, call.fakeError))
    }
  })

  // A command that may load a new page lets a stub wait for it: the preload script installs the stub once
  // that page creates what this one lacks. It's checked again after the command, since `cy.go` or a
  // hash-only `cy.visit` can stay in the same document.
  const NAVIGATION_COMMANDS = ['visit', 'reload', 'go']

  const missingStubError = ({ method, missing }: MissingRemoteStub) => {
    return $errUtils.errByPath(`experimental_driver.stub_missing_${missing.missing}`, { method, path: missing.path })
  }

  const sendRemote = (method: string, message: 'remote:stub:add' | 'remote:stub:update', data: RemoteStubSpec | Pick<RemoteStubSpec, 'id' | 'behaviors'>) => {
    const test = remoteTest
    const change = Promise.resolve(Cypress.automation(message, data))
    .then((missing?: RemoteStubMissing) => {
      if (missing && test === remoteTest) {
        missingRemoteStubs.push({ id: data.id, method, missing })
      }
    }, (err) => {
      if (test === remoteTest) {
        remoteChangeError = remoteChangeError ?? $errUtils.errByPath('experimental_driver.stub_not_applied', { method, message: err.message })
      }
    })
    .finally(() => pendingRemoteChanges.delete(change))

    pendingRemoteChanges.add(change)

    // registered on first use so a spec that never stubs the AUT's window doesn't wait on it
    if (!isWaitingForRemoteChanges) {
      isWaitingForRemoteChanges = true
      Cypress.on('command:start:async', (command) => {
        const isNavigation = NAVIGATION_COMMANDS.includes(command.get('name'))

        if (!isNavigation) {
          // an update applies the stub to the current document again, reporting it if it's still missing
          recheckRemoteStubs.forEach(({ id, method }) => sendRemote(method, 'remote:stub:update', { id, behaviors: remoteAgents.get(id)?.behaviors() ?? [] }))
          recheckRemoteStubs = []
        }

        return Promise.all(pendingRemoteChanges).then(() => {
          const err = remoteChangeError
          const missing = missingRemoteStubs

          remoteChangeError = undefined
          missingRemoteStubs = []

          if (err) {
            throw err
          }

          if (isNavigation) {
            recheckRemoteStubs.push(...missing)
          } else if (missing.length) {
            throw missingStubError(missing[0])
          }
        })
      })
    }
  }

  const remoteId = (type: 'spy' | 'stub') => `${type}-${_.uniqueId()}-${Date.now()}`

  // `win.sendEvent = cy.stub()` defines `sendEvent` in the AUT as that stub, in the current document and every later one
  setWindowAssignmentHandler((locator: WindowLocator, prop: string, value: unknown) => {
    const assignable = typeof value === 'function' ? assignables.get(value) : undefined

    if (!assignable) {
      return $errUtils.throwErrByPath('experimental_driver.window_assignment', { args: { prop } })
    }

    const id = remoteId(assignable.type)
    const path = [...locator.path, prop]
    // Safe because only cy.stub() and cy.spy() add agents to `assignables`, and `invoke` is sinon's own, untyped
    const agent = value as sinon.SinonSpy & { invoke: (func: () => unknown, thisValue: unknown, args: unknown[]) => unknown }

    // replayed with the AUT's return value rather than through the agent, so its behaviors don't run in the spec too
    remoteAgents.set(id, {
      method: path.join('.'),
      test: remoteTest,
      behaviors: () => assignable.behaviors,
      record: (args, returned) => agent.invoke(() => returned, undefined, args),
    })

    assignable.ids.push(id)
    sendRemote(path.join('.'), 'remote:stub:add', { id, type: assignable.type, path, behaviors: assignable.behaviors, assigned: true })
  })

  const wrap = function (ctx, type, agent, obj, method, count?) {
    if (!count) {
      count = (counts![type] += 1)
    }

    const name = `${type}-${count}`

    if (!agent.parent) {
      counts!.children[name] = 0
    }

    const log = Cypress.log({
      instrument: 'agent',
      name,
      functionName: method,
      count,
      callCount: 0,
    })

    agent._cyCount = count
    agent._cyLog = log
    agent._cyName = name
    agent._cyType = type

    const { invoke } = agent

    agent.invoke = function (func, thisValue, args) {
      let error = null
      let returned = null

      // because our spy could potentially fail here
      // we need to wrap this in a try / catch
      // so we still emit the command that failed
      // and the user can easily find the error
      try {
        returned = invoke.call(this, func, thisValue, args)
      } catch (e: any) {
        error = e
      }

      const props = {
        count,
        name: type,
        message: getMessage(method, args),
        obj,
        agent,
        call: agent.lastCall,
        callCount: agent.callCount,
        error,
        log,
      }

      onInvoke(Cypress, props, args)

      // if an error did exist then we need
      // to bubble it up
      if (error) {
        onError(error)
      }

      // make sure we return the invoked return value
      // of the spy
      return returned
    }

    // enable not logging this agent
    agent.log = (bool = true) => {
      agent._log = bool

      return agent
    }

    // disable DOM snapshots during log for this agent
    agent.snapshot = (bool = true) => {
      agent._noSnapshot = !bool

      return agent
    }

    agent.as = (alias) => {
      cy.validateAlias(alias)
      cy.addAlias(ctx, {
        subjectChain: [agent],
        command: log,
        alias,
      })

      agent._cyAlias = alias
      log.set({
        alias,
        aliasType: 'agent',
      })

      agent.named(alias)

      return agent
    }

    const { withArgs } = agent

    agent.withArgs = function (...args) {
      const childCount = (counts!.children[name] += 1)

      return wrap(ctx, type, withArgs.apply(this, args), obj, method, `${count}.${childCount}`)
    }

    return agent
  }

  // The AUT's window is cross-origin to the spec under the experimental driver, so the agent is split in two:
  // a recorder in the AUT replaces the property and returns what the stub's behaviors say, and the
  // agent here records each call it reports, for assertions, aliases and the command log.
  const remoteAgent = function (ctx, type: 'spy' | 'stub', path: readonly string[]) {
    const id = remoteId(type)
    const method = path.join('.')
    const behaviors: RemoteStubBehavior[] = []
    let returned: unknown

    const agent = wrap(ctx, type, sandbox.spy(function () {
      return returned
    }), `[AUT window]`, method)

    remoteAgents.set(id, {
      method,
      test: remoteTest,
      behaviors: () => behaviors,
      record: (args, value) => {
        returned = value
        agent(...args)
      },
    })

    if (type === 'stub') {
      trackBehaviors(agent, (behavior) => {
        behaviors.push(behavior)
        sendRemote(method, 'remote:stub:update', { id, behaviors })
      })
    }

    sendRemote(method, 'remote:stub:add', { id, type, path: [...path], behaviors })

    return agent
  }

  // a stub or spy here wouldn't reach the AUT, so it fails rather than doing nothing
  const ensureReachable = (cmd: 'spy' | 'stub', obj: unknown) => {
    if (isRemoteSubject(obj) || isPageValue(obj)) {
      const kind = isRemoteSubject(obj) ? (isDocumentLocator(obj) ? 'document' : 'element') : 'value'

      $errUtils.throwErrByPath('experimental_driver.stub_unreachable_target', { args: { cmd, kind } })
    }
  }

  // under the experimental driver, a stub or spy without a target can be assigned to the AUT's window
  const makeAssignable = (type: 'spy' | 'stub', agent) => {
    if (!isExperimentalDriverEnabled(Cypress)) {
      return agent
    }

    const assignable: Assignable = { type, behaviors: [], ids: [] }

    assignables.set(agent, assignable)

    if (type === 'stub') {
      trackBehaviors(agent, (behavior) => {
        assignable.behaviors.push(behavior)
        assignable.ids.forEach((id) => sendRemote(remoteAgents.get(id)?.method ?? '', 'remote:stub:update', { id, behaviors: assignable.behaviors }))
      })
    }

    return agent
  }

  const spy = function (obj, method) {
    if (isWindowLocator(obj)) {
      return remoteAgent(this, 'spy', [...obj.path, method])
    }

    ensureReachable('spy', obj)

    const theSpy = sandbox.spy(obj, method)
    const wrapped = wrap(this, 'spy', theSpy, obj, method)

    return obj === undefined ? makeAssignable('spy', wrapped) : wrapped
  }

  // `{ load () {} }` gives `['load']`: the object's own and inherited methods, as sinon's `stub(obj)` finds them,
  // without `constructor` or `Object.prototype`'s methods. Sinon only skips its own realm's `Object.prototype`,
  // and an object from the spec or the AUT comes from another realm, so the chain's last prototype is skipped here.
  const methodsOf = (obj: object) => {
    const seen = new Set<string>()
    const methods: string[] = []

    for (let owner: object | null = obj; owner && (owner === obj || Object.getPrototypeOf(owner) !== null); owner = Object.getPrototypeOf(owner)) {
      for (const name of Object.getOwnPropertyNames(owner)) {
        if (seen.has(name)) {
          continue
        }

        seen.add(name)

        if (name !== 'constructor' && typeof Object.getOwnPropertyDescriptor(owner, name)?.value === 'function') {
          methods.push(name)
        }
      }
    }

    return methods
  }

  // `cy.stub(obj)` stubs every method, so each method's stub is wrapped and logged on its own, and the object
  // gets nothing added to it: a method named `log` or `as` is stubbed like any other.
  const stubEveryMethod = function (ctx, obj: Record<string, unknown>) {
    const methods = methodsOf(obj)

    if (!methods.length) {
      $errUtils.throwErrByPath('stub.object_without_methods')
    }

    const agents = methods.map((name) => wrap(ctx, 'stub', sandbox.stub(obj, name), obj, name))

    // The object is returned through a proxy that adds `.log()` and `.snapshot()` for every method's stub, and an
    // `.as()` that explains it can't name one stub, unless the object has its own. The rest is read from the
    // object itself, with it as the receiver, since a getter that reads a private field or a built-in's
    // internal slot, such as a Map's `size`, throws when it runs on a proxy.
    const proxy = new Proxy(obj, {
      get (target, prop) {
        if (prop in target) {
          return Reflect.get(target, prop, target)
        }

        if (prop === 'as') {
          return (alias: unknown) => {
            $errUtils.throwErrByPath('stub.object_alias', { args: { alias, method: methods[0] } })
          }
        }

        if (prop === 'log' || prop === 'snapshot') {
          return (bool = true) => {
            agents.forEach((agent) => agent[prop](bool))

            return proxy
          }
        }

        return undefined
      },
    })

    return proxy
  }

  const stub = function (obj, method: string) {
    if (isWindowLocator(obj)) {
      return remoteAgent(this, 'stub', [...obj.path, method])
    }

    ensureReachable('stub', obj)

    if (method === undefined && obj !== null && typeof obj === 'object') {
      return stubEveryMethod(this, obj)
    }

    // TODO: make the code below work with `packages/runner` type check without casting to `never`.
    const theStub = sandbox.stub.call(sandbox, obj, method as never)
    const wrapped = wrap(this, 'stub', theStub, obj, method)

    return obj === undefined ? makeAssignable('stub', wrapped) : wrapped
  }

  return Commands.addAllSync({
    spy,
    stub,
  })
}
