import _ from 'lodash'
import type { EventEmitter2 } from 'eventemitter2'
import $errUtils from './error_utils'

export type PageEvent = 'window:before:load' | 'window:load'

type PageHandler = (win: unknown, args: unknown) => unknown

export interface PageListener {
  fn: PageHandler
  args: unknown
}

const pageListeners = new WeakMap<object, PageListener>()

export const isPageEvent = (event: unknown): event is PageEvent => event === 'window:before:load' || event === 'window:load'

// the handler and args behind a listener `onPage` added, which the experimental driver sends to the AUT
export const getPageListener = (listener: unknown): PageListener | undefined => {
  return _.isFunction(listener) ? pageListeners.get(listener) : undefined
}

// `onPage(event, [{ args }], fn)`: adds `(win) => fn(win, args)` as a listener for the event and returns a
// function that removes it
export const onPage = (emitter: Pick<EventEmitter2, 'on' | 'off'>, event: unknown, optionsOrFn: unknown, maybeFn?: unknown) => {
  const [options, fn] = _.isFunction(optionsOrFn) ? [{}, optionsOrFn] : [optionsOrFn, maybeFn]

  if (!isPageEvent(event) || !_.isFunction(fn) || !_.isPlainObject(options)) {
    return $errUtils.throwErrByPath('on_page.invalid_arguments', { args: { event: String(event) } })
  }

  const args = _.get(options, 'args')
  const listener = (win: unknown) => fn(win, args)

  pageListeners.set(listener, { fn, args })
  emitter.on(event, listener)

  return () => {
    emitter.off(event, listener)
  }
}
