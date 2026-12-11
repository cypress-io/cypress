import { AUT_FRAME_NAME_IDENTIFIER, CY_IN_AUT_ERROR_NAME } from '@packages/types'
import type { RemoteVisitBeforeLoad, RemoteVisitCallbacks, RemoteVisitResult } from '@packages/types'

const RESULT_KEY = 'Symbol.for(\'cypress:remote:visit\')'

export const SERIALIZE_ERROR = `(err) => ({
  name: err && err.name,
  message: err && err.message !== undefined ? String(err.message) : String(err),
  stack: err && err.stack,
})`

const CY_GUARD = `new Proxy({}, {
  get () {
    const err = new Error('cy is not available in the AUT')
    err.name = ${JSON.stringify(CY_IN_AUT_ERROR_NAME)}
    throw err
  },
})`

// `cy` only exists in the spec: in the AUT, `(win) => cy.stub(win, 'fetch')` throws an error the driver can name, not a ReferenceError
export const withCyGuard = (source: string) => `((cy) => (${source}))(${CY_GUARD})`

// Runs onBeforeLoad in the AUT's main world before the app's own scripts. It is registered
// for every frame, so it checks the frame's name, and leaves its result for onLoadExpression.
export const beforeLoadScript = ({ frameName, token, args, onBeforeLoad }: RemoteVisitBeforeLoad) => {
  return `(() => {
    if (window.name !== ${JSON.stringify(frameName)}) return
    let error
    try {
      (${withCyGuard(onBeforeLoad ?? '() => {}')})(window, ${JSON.stringify(args)})
    } catch (err) {
      error = (${SERIALIZE_ERROR})(err)
    }
    Object.defineProperty(window, ${RESULT_KEY}, { value: { token: ${JSON.stringify(token)}, error }, configurable: true })
  })()`
}

// async, so an async onLoad finishes, and its rejection is reported, before the visit resolves
export const onLoadExpression = ({ token, args, onLoad }: RemoteVisitCallbacks) => {
  return `(async () => {
    const before = window[${RESULT_KEY}]
    delete window[${RESULT_KEY}]
    const beforeLoadRan = !!before && before.token === ${JSON.stringify(token)}
    if (beforeLoadRan && before.error) {
      return JSON.stringify({ beforeLoadRan, error: { phase: 'onBeforeLoad', ...before.error } })
    }
    ${onLoad ? `try {
      await (${withCyGuard(onLoad)})(window, ${JSON.stringify(args)})
    } catch (err) {
      return JSON.stringify({ beforeLoadRan, error: { phase: 'onLoad', ...(${SERIALIZE_ERROR})(err) } })
    }` : ''}
    return JSON.stringify({ beforeLoadRan })
  })()`
}

// A preload script runs in every frame of the runner's tab; this picks out the AUT's
export const IS_AUT_DOCUMENT = `window.name.startsWith(${JSON.stringify(AUT_FRAME_NAME_IDENTIFIER)})`

// runs scripts in the AUT's main world over the browser's automation protocol
export interface AutScripts {
  // registers a script to run in every new document, and returns a function that unregisters it
  addPreloadScript: (source: string) => Promise<() => Promise<unknown>>
  // evaluates an expression in the AUT's main world and returns its string result, awaiting it if it's a promise and `awaitPromise` is set
  evaluateInAut: (expression: string, options?: { awaitPromise?: boolean }) => Promise<string>
}

export class RemoteVisit {
  private removePreloadScript: (() => Promise<unknown>) | undefined

  constructor (private transport: AutScripts) {}

  async beforeLoad (data: RemoteVisitBeforeLoad) {
    // a visit that failed before its load never collected its script
    await this.clear()
    this.removePreloadScript = await this.transport.addPreloadScript(beforeLoadScript(data))
  }

  async onLoad (data: RemoteVisitCallbacks): Promise<RemoteVisitResult> {
    await this.clear()

    return JSON.parse(await this.transport.evaluateInAut(onLoadExpression(data), { awaitPromise: true }))
  }

  private async clear () {
    const remove = this.removePreloadScript

    this.removePreloadScript = undefined
    await remove?.().catch(() => {})
  }
}
