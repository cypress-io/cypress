import Debug from 'debug'
import type { Protocol } from 'devtools-protocol'
import { RUNNER_FRAME_NAME_IDENTIFIERS } from '@packages/types'
import type { RemoteAgentFrameOwner, RemoteAgentRequest, RemotePageCall } from '@packages/types'
import { getRunnerRemoteAgentContents } from '@packages/resolve-dist'
import type { SendDebuggerCommand } from '../../browsers/cdp-protocol/cdp_automation'
import type { Client as WebDriverClient } from 'webdriver'
import type playwright from 'playwright-webkit'
import type { ScriptEvaluateResult, ScriptRemoteValue } from 'webdriver/build/bidi/localTypes'
import { pageCallDeclaration, pageCallFailed, pageCallInterrupted, pageCallPayload, pageCallUnsettled, pageTargetsExpression, settleWithin, toPageCallResponse } from './remote_page_call'

const debug = Debug('cypress:server:automation:command:remote_agent')

const WORLD_NAME = '__cypress_remote_agent'
const AGENT_GLOBAL = '__cypressAgent'

// An agent error response, which the driver retries until the iframe exists
const frameNotFound = (owner: RemoteAgentFrameOwner, reason: string) => {
  return {
    ok: false,
    error: { name: 'Error', message: `Expected \`${owner.selector}\` to be an iframe, but ${reason}.`, retry: true },
  }
}

// Installs the agent as each AUT document is created, so the first command after a
// navigation doesn't wait for it. The guard matches the remote AUT script's, so the
// runner's own frames and the blank page between tests don't pay for an agent they
// never use; any other frame gets the agent on first use.
//
// WebKit doesn't preload: Playwright can't preload into its utility world, and
// installing as the AUT frame navigates makes a run slower than installing on first use.
const getAgentPreloadSource = async (getSource: () => Promise<Buffer | string>, wrap = (source: string) => source) => {
  return `(() => {
  const isAut = window.parent === window.top && window !== window.top && !${JSON.stringify(RUNNER_FRAME_NAME_IDENTIFIERS)}.some((id) => window.name.startsWith(id))

  if (isAut && /^https?:$/.test(location.protocol)) {
    ${whenDocumentHasRoot(wrap(String(await getSource())))}
  }
})()`
}

// jQuery's selector engine can't initialize until the document has its root
// element, which a document being created doesn't have yet
const whenDocumentHasRoot = (source: string) => {
  return `(() => {
  const install = () => {
    if (window.${AGENT_GLOBAL} !== undefined) {
      return
    }

${source}
  }

  if (document.documentElement) {
    return install()
  }

  const observer = new MutationObserver(() => {
    if (document.documentElement) {
      observer.disconnect()
      install()
    }
  })

  observer.observe(document, { childList: true })
})()`
}

const getSteps = (args: unknown): unknown => {
  return typeof args === 'object' && args !== null && 'steps' in args ? args.steps : []
}

const byIndex = <T>(properties: Iterable<[string, T]>) => {
  return [...properties].filter(([name]) => /^\d+$/.test(name)).sort(([a], [b]) => Number(a) - Number(b)).map(([, value]) => value)
}

const isMissingContextError = (err: unknown) => {
  return err instanceof Error && err.message.includes('Cannot find context with specified id')
}

// Owns the agent's isolated world in each AUT frame. The world shares the
// frame's DOM but not its JS globals, so the agent keeps working whatever the
// AUT's origin is and whatever the AUT does to its own globals.
export class CdpRemoteAgent {
  private worlds: Map<string, Protocol.Runtime.ExecutionContextId> = new Map()
  private source: Promise<string> | undefined
  private pageCalls = 0

  constructor (
    private send: SendDebuggerCommand,
    private contexts: Map<Protocol.Runtime.ExecutionContextId, Protocol.Runtime.ExecutionContextDescription>,
    private getSource: () => Promise<Buffer | string> = getRunnerRemoteAgentContents,
  ) {}

  async preload () {
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source: await getAgentPreloadSource(this.getSource), worldName: WORLD_NAME })
  }

  async call (frame: Protocol.Page.Frame, request: RemoteAgentRequest): Promise<unknown> {
    let frameId = frame.id

    for (const owner of request.frames ?? []) {
      const child = await this.inWorld(frameId, (contextId) => this.getOwnedFrameId(contextId, owner))

      if (typeof child !== 'string') {
        return child
      }

      frameId = child
    }

    const { page } = request

    return this.inWorld(frameId, (contextId) => page ? this.callInPage(contextId, request, page) : this.evaluate(contextId, request))
  }

  private async inWorld<T> (frameId: string, fn: (contextId: Protocol.Runtime.ExecutionContextId) => Promise<T>): Promise<T> {
    try {
      return await fn(await this.getWorld(frameId))
    } catch (err) {
      if (!isMissingContextError(err)) {
        throw err
      }

      debug('agent world for frame %s went away, recreating it', frameId)
      this.worlds.delete(frameId)

      return fn(await this.getWorld(frameId))
    }
  }

  private async getOwnedFrameId (contextId: Protocol.Runtime.ExecutionContextId, owner: RemoteAgentFrameOwner) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      contextId,
      expression: `${AGENT_GLOBAL}.frameOwner(${JSON.stringify(owner.steps)})`,
    })

    if (exceptionDetails) {
      throw new Error(`The remote agent threw while finding \`${owner.selector}\`: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
    }

    if (!result.objectId) {
      return frameNotFound(owner, String(result.value))
    }

    try {
      const { node } = await this.send('DOM.describeNode', { objectId: result.objectId })

      return node.frameId ?? frameNotFound(owner, 'its document is not loaded')
    } finally {
      await this.send('Runtime.releaseObject', { objectId: result.objectId }).catch(() => {})
    }
  }

  private async evaluate (contextId: Protocol.Runtime.ExecutionContextId, { method, context, args }: RemoteAgentRequest) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      contextId,
      expression: `${AGENT_GLOBAL}.call(${JSON.stringify(method)}, ${JSON.stringify(context)}, ${JSON.stringify(args)})`,
      awaitPromise: true,
      returnByValue: true,
    })

    if (exceptionDetails) {
      throw new Error(`The remote agent threw while running '${method}': ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
    }

    return result.value
  }

  // The agent's world finds the nodes, and DOM.resolveNode hands each to the main world of its frame
  private async callInPage (contextId: Protocol.Runtime.ExecutionContextId, request: RemoteAgentRequest, page: RemotePageCall) {
    const objectGroup = `cypress-page-call-${++this.pageCalls}`

    try {
      const { result: targets, exceptionDetails } = await this.send('Runtime.evaluate', {
        contextId,
        expression: pageTargetsExpression(AGENT_GLOBAL, request.context, getSteps(request.args)),
        objectGroup,
      })

      if (exceptionDetails) {
        return pageCallFailed(`The remote agent threw while finding the subject: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
      }

      if (!targets.objectId) {
        return pageCallFailed(`The remote agent returned ${targets.type} instead of the subject's nodes.`)
      }

      const { result: properties } = await this.send('Runtime.getProperties', { objectId: targets.objectId, ownProperties: true })
      const objectIds = byIndex(properties.flatMap(({ name, value }): [string, string][] => value?.objectId ? [[name, value.objectId]] : []))
      const nodes = await Promise.all(objectIds.map(async (objectId) => {
        const { node } = await this.send('DOM.describeNode', { objectId })
        const { object } = await this.send('DOM.resolveNode', { backendNodeId: node.backendNodeId, objectGroup })

        return { objectId: object.objectId }
      }))

      let settled: Awaited<ReturnType<typeof settleWithin<Protocol.Runtime.CallFunctionOnResponse>>>

      try {
        settled = await settleWithin(this.send('Runtime.callFunctionOn', {
          objectId: nodes[0].objectId,
          functionDeclaration: pageCallDeclaration(page),
          arguments: [{ value: pageCallPayload(page) }, ...nodes],
          awaitPromise: true,
          returnByValue: true,
        }), page.timeout)
      } catch (err) {
        return pageCallInterrupted(err instanceof Error ? err.message : String(err))
      }

      if (!settled.settled) {
        return pageCallUnsettled()
      }

      const called = settled.value

      if (called.exceptionDetails) {
        return pageCallInterrupted(called.exceptionDetails.exception?.description ?? called.exceptionDetails.text)
      }

      return toPageCallResponse(called.result.value)
    } finally {
      await this.send('Runtime.releaseObjectGroup', { objectGroup }).catch(() => {})
    }
  }

  private async getWorld (frameId: string) {
    const existing = this.worlds.get(frameId)

    // a navigation destroys the world along with the frame's other contexts
    if (existing !== undefined && this.contexts.has(existing)) {
      return existing
    }

    // the preload creates the world when the document does, but skips frames other than the AUT
    const preloaded = [...this.contexts.values()].find((context) => context.name === WORLD_NAME && context.auxData?.frameId === frameId)
    const executionContextId = preloaded?.id ?? (await this.send('Page.createIsolatedWorld', {
      frameId,
      worldName: WORLD_NAME,
    })).executionContextId

    const { result } = await this.send('Runtime.evaluate', {
      contextId: executionContextId,
      expression: `window.${AGENT_GLOBAL} !== undefined`,
      returnByValue: true,
    })

    if (!result.value) {
      await this.install(executionContextId)
    }

    debug('using agent world %d for frame %s (preloaded: %s)', executionContextId, frameId, !!result.value)
    this.worlds.set(frameId, executionContextId)

    return executionContextId
  }

  private async install (contextId: Protocol.Runtime.ExecutionContextId) {
    this.source ??= Promise.resolve(this.getSource()).then(String)

    const { exceptionDetails } = await this.send('Runtime.evaluate', {
      contextId,
      expression: await this.source,
    })

    if (exceptionDetails) {
      throw new Error(`The remote agent failed to load: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
    }
  }
}

type TabMatcher = NonNullable<RemoteAgentRequest['tab']>

const matchesTab = (url: string, matcher: TabMatcher) => {
  if (matcher.url === undefined) {
    return true
  }

  if (typeof matcher.url === 'string') {
    return url.includes(matcher.url)
  }

  return new RegExp(matcher.url.source, matcher.url.flags).test(url)
}

const describeTab = (matcher: TabMatcher) => {
  if (matcher.url === undefined) {
    return 'any tab'
  }

  return typeof matcher.url === 'string' ? `\`${matcher.url}\`` : `/${matcher.url.source}/${matcher.url.flags}`
}

export const tabsNotSupported = (browser: string) => {
  return { ok: false, error: { name: 'Error', message: `\`cy.tab()\` is not supported in ${browser} yet.`, retry: false } }
}

// A tab the app opened, however the browser's protocol drives it
export interface RemoteTab {
  url (): Promise<string>
  call (request: RemoteAgentRequest): Promise<unknown>
}

// Sends each agent call to the AUT or to the tab it names. The tab stays where
// it is: the agent fires focus events itself when its document isn't focused.
export class RemoteTabs {
  constructor (private getTabs: () => RemoteTab[] | Promise<RemoteTab[]>) {}

  async call (request: RemoteAgentRequest, callInAut: () => Promise<unknown>): Promise<unknown> {
    const { tab: matcher } = request

    if (!matcher) {
      return callInAut()
    }

    const tab = await this.find(matcher)

    if (!tab) {
      // a missing tab has no elements, which lets `cy.tab(url).should('not.exist')` wait for it to close
      return request.method === 'resolve'
        ? { ok: true, value: { elements: [] } }
        : { ok: false, error: { name: 'Error', message: `Expected to find a tab matching ${describeTab(matcher)}, but never found one.`, retry: true } }
    }

    return tab.call(request)
  }

  // newest first, so a matcher that fits several tabs picks the one opened last
  private async find (matcher: TabMatcher) {
    const tabs = [...await this.getTabs()].reverse()

    for (const tab of tabs) {
      try {
        if (matchesTab(await tab.url(), matcher)) {
          return tab
        }
      } catch (err) {
        debug('could not read the URL of a tab, skipping it: %o', err)
      }
    }

    return undefined
  }
}

export interface CdpTab {
  targetId: string
  send: SendDebuggerCommand
  on: (event: 'Runtime.executionContextCreated' | 'Runtime.executionContextDestroyed' | 'Runtime.executionContextsCleared', cb: (params: any) => void) => void
}

// Each CDP tab has its own client, so each gets its own agent and execution context tracking
export class CdpRemoteTabs {
  private agents = new Map<string, Promise<CdpRemoteAgent>>()

  constructor (
    private getTabs: () => CdpTab[],
    private getSource: () => Promise<Buffer | string> = getRunnerRemoteAgentContents,
  ) {}

  list (): RemoteTab[] {
    const tabs = this.getTabs()

    for (const targetId of this.agents.keys()) {
      if (!tabs.some((tab) => tab.targetId === targetId)) {
        this.agents.delete(targetId)
      }
    }

    return tabs.map((tab) => {
      const getFrame = async () => (await tab.send('Page.getFrameTree')).frameTree.frame

      return {
        url: async () => (await getFrame()).url,
        call: async (request) => (await this.getAgent(tab)).call(await getFrame(), request),
      }
    })
  }

  private getAgent (tab: CdpTab) {
    let agent = this.agents.get(tab.targetId)

    if (!agent) {
      const contexts = new Map<Protocol.Runtime.ExecutionContextId, Protocol.Runtime.ExecutionContextDescription>()

      tab.on('Runtime.executionContextCreated', ({ context }) => contexts.set(context.id, context))
      tab.on('Runtime.executionContextDestroyed', ({ executionContextId }) => contexts.delete(executionContextId))
      tab.on('Runtime.executionContextsCleared', () => contexts.clear())

      agent = tab.send('Runtime.enable').then(() => new CdpRemoteAgent(tab.send, contexts, this.getSource))
      agent.catch(() => this.agents.delete(tab.targetId))
      this.agents.set(tab.targetId, agent)
    }

    return agent
  }
}

const AGENT_MISSING = '__cypress_remote_agent_missing__'

// The BiDi counterpart of CdpRemoteAgent. A named sandbox shares the frame's
// DOM but not its JS globals, and lives until the frame navigates, which also
// clears the agent installed in it.
export class BidiRemoteAgent {
  private source: Promise<string> | undefined

  constructor (
    private client: WebDriverClient,
    private getSource: () => Promise<Buffer | string> = getRunnerRemoteAgentContents,
  ) {}

  // Firefox runs a preload script in every document of every frame, so the agent stays
  // a string there and only the AUT frame, which passes the guard, parses it
  async preload () {
    const source = await getAgentPreloadSource(this.getSource, (agent) => `(0, eval)(${JSON.stringify(agent)})`)

    await this.client.scriptAddPreloadScript({ functionDeclaration: `() => ${source}`, sandbox: WORLD_NAME })
  }

  async call (autContextId: string, request: RemoteAgentRequest): Promise<unknown> {
    let contextId = autContextId

    for (const owner of request.frames ?? []) {
      const child = await this.getOwnedContextId(contextId, owner)

      if (typeof child !== 'string') {
        return child
      }

      contextId = child
    }

    if (request.page) {
      return this.callInPage(contextId, request, request.page)
    }

    const { method, context, args } = request
    const result = await this.withAgent(contextId, `running '${method}'`, `(async () => JSON.stringify(await window.${AGENT_GLOBAL}.call(${JSON.stringify(method)}, ${JSON.stringify(context)}, ${JSON.stringify(args)})))()`)

    return JSON.parse(String(result.value))
  }

  // A node's sharedId refers to it from any realm in its browsing context, including the page's own
  private async callInPage (contextId: string, request: RemoteAgentRequest, page: RemotePageCall) {
    let targets: ScriptRemoteValue & { value?: any }

    try {
      targets = await this.withAgent(contextId, 'finding the subject', pageTargetsExpression(`window.${AGENT_GLOBAL}`, request.context, getSteps(request.args)))
    } catch (err) {
      return pageCallFailed(err instanceof Error ? err.message : String(err))
    }

    const nodes: ScriptRemoteValue[] = targets.type === 'array' ? targets.value ?? [] : []
    const sharedIds = nodes.flatMap((node) => node.type === 'node' && node.sharedId ? [{ sharedId: node.sharedId }] : [])

    // a node left out would shift the rest, passing an element as the document
    if (targets.type !== 'array' || !nodes.length || sharedIds.length !== nodes.length) {
      return pageCallFailed('The remote agent found a subject that could not be passed to the page.')
    }

    let settled: Awaited<ReturnType<typeof settleWithin<ScriptEvaluateResult>>>

    try {
      settled = await settleWithin(this.client.scriptCallFunction({
        functionDeclaration: pageCallDeclaration(page),
        awaitPromise: true,
        target: { context: contextId },
        arguments: [{ type: 'string', value: pageCallPayload(page) }, ...sharedIds],
      }) as Promise<ScriptEvaluateResult>, page.timeout)
    } catch (err) {
      return pageCallInterrupted(err instanceof Error ? err.message : String(err))
    }

    if (!settled.settled) {
      return pageCallUnsettled()
    }

    const result = settled.value

    if (result.type === 'exception') {
      return pageCallInterrupted(result.exceptionDetails.text)
    }

    return toPageCallResponse(String(result.result.type === 'string' ? result.result.value : undefined))
  }

  // BiDi has no DOM.describeNode, but serializes a WindowProxy as the id of its browsing context
  private async getOwnedContextId (contextId: string, owner: RemoteAgentFrameOwner) {
    const result = await this.withAgent(contextId, `finding \`${owner.selector}\``, `(() => {
      const owner = window.${AGENT_GLOBAL}.frameOwner(${JSON.stringify(owner.steps)})

      return typeof owner === 'string' ? owner : (owner.contentWindow ?? 'its document is not loaded')
    })()`)

    if (result.type === 'window') {
      return result.value.context
    }

    return frameNotFound(owner, String(result.type === 'string' ? result.value : result.type))
  }

  // Installs the agent first when the frame has none, so the common case is one round trip
  private async withAgent (contextId: string, action: string, expression: string): Promise<ScriptRemoteValue & { value?: any }> {
    const guarded = `window.${AGENT_GLOBAL} === undefined ? ${JSON.stringify(AGENT_MISSING)} : ${expression}`
    let result = await this.evaluate(contextId, action, guarded)

    if (result.type === 'string' && result.value === AGENT_MISSING) {
      await this.install(contextId)
      result = await this.evaluate(contextId, action, expression)
    }

    return result
  }

  private async install (contextId: string) {
    this.source ??= Promise.resolve(this.getSource()).then(String)

    const result = await this.client.scriptEvaluate({
      expression: await this.source,
      target: { context: contextId, sandbox: WORLD_NAME },
      awaitPromise: false,
    }) as ScriptEvaluateResult

    if (result.type === 'exception') {
      throw new Error(`The remote agent failed to load: ${result.exceptionDetails.text}`)
    }

    debug('installed agent in sandbox for browsing context %s', contextId)
  }

  private async evaluate (contextId: string, action: string, expression: string) {
    const result = await this.client.scriptEvaluate({
      expression,
      target: { context: contextId, sandbox: WORLD_NAME },
      awaitPromise: true,
    }) as ScriptEvaluateResult

    if (result.type === 'exception') {
      throw new Error(`The remote agent threw while ${action}: ${result.exceptionDetails.text}`)
    }

    return result.result
  }
}

type EvaluateOptions = { world: 'utility' | 'main', isFunction: boolean }

interface PlaywrightServerHandle {
  _value?: unknown
  asElement (): PlaywrightServerElementHandle | null
  internalGetProperties (): Promise<Map<string, PlaywrightServerHandle>>
  dispose (): void
}

interface PlaywrightServerElementHandle extends PlaywrightServerHandle {
  _contentFrame (): Promise<PlaywrightServerFrame | null>
}

interface PlaywrightServerFrame {
  // a handle in `arg` is adopted into the world the expression runs in
  _evaluateExpression (expression: string, options: EvaluateOptions, arg?: unknown): Promise<unknown>
  _evaluateExpressionHandle (expression: string, options: EvaluateOptions): Promise<PlaywrightServerHandle>
}

const UTILITY: EvaluateOptions = { world: 'utility', isFunction: false }

const MAIN_FUNCTION: EvaluateOptions = { world: 'main', isFunction: true }

const isServerFrame = (frame: unknown): frame is PlaywrightServerFrame => {
  return typeof frame === 'object' && frame !== null
    && '_evaluateExpression' in frame && typeof frame._evaluateExpression === 'function'
    && '_evaluateExpressionHandle' in frame && typeof frame._evaluateExpressionHandle === 'function'
}

// Only a Playwright client created in-process can reach the server-side object behind it
export const toPlaywrightServerObject = (clientObject: object): unknown => {
  const connection: unknown = Reflect.get(clientObject, '_connection')
  const toImpl: unknown = typeof connection === 'object' && connection !== null ? Reflect.get(connection, 'toImpl') : undefined

  return typeof toImpl === 'function' ? toImpl(clientObject) : undefined
}

// Playwright has no public API for an isolated world, so this reaches the
// server frame for the utility world Playwright keeps in every frame
const toServerFrame = (frame: playwright.Frame): PlaywrightServerFrame => {
  const serverFrame = toPlaywrightServerObject(frame)

  if (!isServerFrame(serverFrame)) {
    throw new Error('The remote agent could not reach Playwright\'s isolated world. In WebKit, `CYPRESS_INTERNAL_EXPERIMENTAL_DRIVER` must be set when Cypress starts, and playwright-webkit must be 1.59.0 or later.')
  }

  return serverFrame
}

// The WebKit counterpart of CdpRemoteAgent, run in Playwright's utility world.
// The world is recreated on navigation, which also clears the agent installed in it.
export class WebKitRemoteAgent {
  private source: Promise<string> | undefined

  constructor (private getSource: () => Promise<Buffer | string> = getRunnerRemoteAgentContents) {}

  async call (autFrame: playwright.Frame, request: RemoteAgentRequest): Promise<unknown> {
    let frame = toServerFrame(autFrame)

    for (const owner of request.frames ?? []) {
      const child = await this.getOwnedFrame(frame, owner)

      if (!isServerFrame(child)) {
        return child
      }

      frame = child
    }

    if (request.page) {
      return this.callInPage(frame, request, request.page)
    }

    const { method, context, args } = request

    return this.withAgent(frame, `running '${method}'`, `window.${AGENT_GLOBAL}.call(${JSON.stringify(method)}, ${JSON.stringify(context)}, ${JSON.stringify(args)})`)
  }

  // Playwright adopts each node into the main world when it's passed to an evaluation there
  private async callInPage (frame: PlaywrightServerFrame, request: RemoteAgentRequest, page: RemotePageCall) {
    let targets: PlaywrightServerHandle

    try {
      await this.withAgent(frame, 'finding the subject', 'undefined')
    } catch (err) {
      return pageCallFailed(err instanceof Error ? err.message : String(err))
    }

    try {
      targets = await frame._evaluateExpressionHandle(pageTargetsExpression(`window.${AGENT_GLOBAL}`, request.context, getSteps(request.args)), UTILITY)
    } catch (err) {
      return pageCallFailed(`The remote agent threw while finding the subject: ${err instanceof Error ? err.message : String(err)}`)
    }

    try {
      const nodes = byIndex(await targets.internalGetProperties())

      try {
        const settled = await settleWithin(frame._evaluateExpression(`(call) => (${pageCallDeclaration(page)})(call.payload, ...call.nodes)`, MAIN_FUNCTION, { payload: pageCallPayload(page), nodes }), page.timeout)

        return settled.settled ? toPageCallResponse(String(settled.value)) : pageCallUnsettled()
      } catch (err) {
        return pageCallInterrupted(err instanceof Error ? err.message : String(err))
      } finally {
        nodes.forEach((node) => node.dispose())
      }
    } finally {
      targets.dispose()
    }
  }

  private async getOwnedFrame (frame: PlaywrightServerFrame, owner: RemoteAgentFrameOwner) {
    await this.withAgent(frame, `finding \`${owner.selector}\``, 'undefined')

    const handle = await frame._evaluateExpressionHandle(`window.${AGENT_GLOBAL}.frameOwner(${JSON.stringify(owner.steps)})`, UTILITY)

    try {
      const element = handle.asElement()

      if (!element) {
        return frameNotFound(owner, String(handle._value))
      }

      return await element._contentFrame() ?? frameNotFound(owner, 'its document is not loaded')
    } finally {
      handle.dispose()
    }
  }

  // Installs the agent first when the frame has none, so the common case is one round trip
  private async withAgent (frame: PlaywrightServerFrame, action: string, expression: string): Promise<unknown> {
    const guarded = `window.${AGENT_GLOBAL} === undefined ? ${JSON.stringify(AGENT_MISSING)} : ${expression}`
    let result = await this.evaluate(frame, action, guarded)

    if (result === AGENT_MISSING) {
      await this.install(frame)
      result = await this.evaluate(frame, action, expression)
    }

    return result
  }

  private async install (frame: PlaywrightServerFrame) {
    this.source ??= Promise.resolve(this.getSource()).then(String)

    await this.evaluate(frame, 'loading', await this.source)
    debug('installed agent in the utility world of a WebKit frame')
  }

  private async evaluate (frame: PlaywrightServerFrame, action: string, expression: string) {
    try {
      return await frame._evaluateExpression(expression, UTILITY)
    } catch (err) {
      throw new Error(`The remote agent threw while ${action}: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    }
  }
}
