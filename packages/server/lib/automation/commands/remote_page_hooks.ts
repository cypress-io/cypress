import Debug from 'debug'
import { REMOTE_AUT_API } from '@packages/types'
import type { RemotePageHook, RemotePageHookError, RemotePageLoadResult } from '@packages/types'
import { IS_AUT_DOCUMENT, SERIALIZE_ERROR, withCyGuard, type AutScripts } from './remote_visit'

const debug = Debug('cypress:server:automation:remote_page_hooks')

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

export const loadHooksExpression = (hooks: RemotePageHook[]) => {
  return `(async () => {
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

    try {
      return JSON.parse(await this.transport.evaluateInAut(loadHooksExpression(hooks), { awaitPromise: true }))
    } catch (err) {
      // the handlers catch their own errors, so this is the page navigating away while one awaited, which ends it
      debug('window:load handlers ended without a result: %o', err)

      return { errors: [], navigatedAway: true }
    }
  }
}
