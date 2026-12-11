import Debug from 'debug'
import { REMOTE_AUT_API } from '@packages/types'
import type { RemotePageHook, RemotePageHookError, RemotePageLoadResult } from '@packages/types'
import { IS_AUT_DOCUMENT, SERIALIZE_ERROR, withCyGuard, type AutScripts } from './remote_visit'

const debug = Debug('cypress:server:automation:remote_page_hooks')

const LEFT_DOCUMENT_ATTEMPTS = 10
const LEFT_DOCUMENT_INTERVAL_MS = 100

// the AUT frame's own http document: not the app's iframes, which the preload script also runs in, nor about:blank between tests
const IS_AUT_MAIN_DOCUMENT = `window.parent === window.top && window !== window.top && ${IS_AUT_DOCUMENT} && /^https?:$/.test(location.protocol)`

const runHooks = (hooks: RemotePageHook[], hook: RemotePageHookError['hook'], { awaitEach = false } = {}) => {
  return hooks.map(({ source, args }) => {
    return `try {
      ${awaitEach ? 'await ' : ''}(${withCyGuard(source)})(window, ${JSON.stringify(args)})
    } catch (err) {
      errors.push({ hook: ${JSON.stringify(hook)}, ...(${SERIALIZE_ERROR})(err) })
    }`
  }).join('\n    ')
}

// Runs the test's window:before:load handlers in each new AUT document before its scripts, and reports
// what they threw through the AUT script, which is registered first and so has already run.
export const beforeLoadHooksScript = (hooks: RemotePageHook[]) => {
  return `(() => {
    if (!(${IS_AUT_MAIN_DOCUMENT})) return
    const errors = []
    ${runHooks(hooks, 'window:before:load')}
    const api = window[${JSON.stringify(REMOTE_AUT_API)}]
    if (errors.length && api && api.reportPageHookErrors) api.reportPageHookErrors(errors)
  })()`
}

const LOAD_TOKEN_KEY = 'Symbol.for(\'cypress:remote:page:hooks:load\')'

// whether the AUT still shows the document a load's handlers started in
const sameDocumentExpression = (token: string) => `String(window[${LOAD_TOKEN_KEY}] === ${JSON.stringify(token)})`

export const loadHooksExpression = (hooks: RemotePageHook[], token: string) => {
  return `(async () => {
    window[${LOAD_TOKEN_KEY}] = ${JSON.stringify(token)}
    const errors = []
    if (/^https?:$/.test(location.protocol)) {
      ${runHooks(hooks, 'window:load', { awaitEach: true })}
    }
    return JSON.stringify({ errors })
  })()`
}

// The test's window:before:load and window:load handlers, run in the AUT's main document with its real window
export class RemotePageHooks {
  private removePreloadScript: (() => Promise<unknown>) | undefined
  // the driver sends changes without waiting, so they're applied in the order they arrive
  private queue: Promise<unknown> = Promise.resolve()

  constructor (private transport: AutScripts) {}

  setBeforeLoad (hooks: RemotePageHook[]) {
    const next = this.queue.then(async () => {
      const remove = this.removePreloadScript

      this.removePreloadScript = undefined
      await remove?.().catch(() => {})

      if (hooks.length) {
        this.removePreloadScript = await this.transport.addPreloadScript(beforeLoadHooksScript(hooks))
      }
    })

    this.queue = next.catch(() => {})

    return next
  }

  async onLoad (hooks: RemotePageHook[]): Promise<RemotePageLoadResult> {
    if (!hooks.length) {
      return { errors: [] }
    }

    const token = `${Date.now()}-${Math.random()}`
    let result: string

    try {
      result = await this.transport.evaluateInAut(loadHooksExpression(hooks, token), { awaitPromise: true })
    } catch (err) {
      if (await this.leftDocument(token)) {
        debug('the page navigated away while window:load handlers awaited: %o', err)

        return { errors: [], navigatedAway: true }
      }

      throw err
    }

    return JSON.parse(result)
  }

  // A navigation destroys the document an evaluation runs in, which fails it. The next document can take a moment
  // to accept evaluations, so it's checked a few times before the failure counts as the AUT's own.
  private async leftDocument (token: string) {
    for (let attempt = 0; attempt < LEFT_DOCUMENT_ATTEMPTS; attempt++) {
      try {
        return await this.transport.evaluateInAut(sameDocumentExpression(token)) !== 'true'
      } catch {
        await new Promise((resolve) => setTimeout(resolve, LEFT_DOCUMENT_INTERVAL_MS))
      }
    }

    return false
  }
}
