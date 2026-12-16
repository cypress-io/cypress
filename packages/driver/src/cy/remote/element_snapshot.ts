import _ from 'lodash'
import $ from 'jquery'
import type { ReadEntries, RemoteElementProps, RemoteReads } from '../../remote/protocol'
import type { RemoteSubject } from './locator_types'
import { fromPageValue } from './stub_values'

// Only the record's own keys, so a name every object inherits, such as `constructor`, isn't answered by Object.prototype
const hasOwn = (obj: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(obj, key)

// what the agent read for a key, or undefined when it hasn't read it yet
const findRead = <T>(entries: ReadEntries<T> | undefined, key: string) => {
  const entry = entries?.find(([readKey]) => readKey === key)

  return entry && { value: entry[1] }
}

const SUPPORTED_PSEUDOS = {
  ':visible': (el: RemoteElementProps) => el.visible,
  ':hidden': (el: RemoteElementProps) => !el.visible,
  ':checked': (el: RemoteElementProps) => el.checked,
  ':selected': (el: RemoteElementProps) => el.selected,
  ':disabled': (el: RemoteElementProps) => el.disabled,
  ':enabled': (el: RemoteElementProps) => !el.disabled,
  ':focus': (el: RemoteElementProps) => el.focused,
  ':focused': (el: RemoteElementProps) => el.focused,
  ':empty': (el: RemoteElementProps) => el.empty,
}

// a compound of a tag, ids and classes, which the snapshot can answer without the AUT
const SIMPLE_SELECTOR = /^([a-z][\w-]*|\*)?((?:[#.][\w-]+)*)$/i

const matchesSimpleSelector = (el: RemoteElementProps, selector: string) => {
  const [, tag, rest] = SIMPLE_SELECTOR.exec(selector) ?? []

  if (tag && tag !== '*' && tag.toLowerCase() !== el.tagName.toLowerCase()) {
    return false
  }

  return (rest.match(/[#.][\w-]+/g) ?? []).every((part) => {
    return part[0] === '#' ? el.id === part.slice(1) : el.classes.includes(part.slice(1))
  })
}

const PROPS = {
  id: (el: RemoteElementProps) => el.id,
  checked: (el: RemoteElementProps) => el.checked,
  selected: (el: RemoteElementProps) => el.selected,
  disabled: (el: RemoteElementProps) => el.disabled,
  value: (el: RemoteElementProps) => el.value,
  tagName: (el: RemoteElementProps) => el.tagName.toUpperCase(),
}

export const createRemoteReads = (): RemoteReads => ({ styles: [], descendants: [], props: [], matches: [] })

export const countRemoteReads = (reads: RemoteReads) => _.sumBy(Object.values(reads), 'length')

type Matcher = (el: RemoteElementProps) => boolean

// The snapshot's own answer for each comma-separated part, or undefined when any part needs the AUT
const snapshotMatchers = (selector: string) => {
  const matchers = selector.split(',').map((part) => {
    const trimmed = part.trim()

    if (hasOwn(SUPPORTED_PSEUDOS, trimmed)) {
      return SUPPORTED_PSEUDOS[trimmed]
    }

    if (trimmed && SIMPLE_SELECTOR.test(trimmed)) {
      return (el: RemoteElementProps) => matchesSimpleSelector(el, trimmed)
    }

    return undefined
  })

  return matchers.every((matcher): matcher is Matcher => matcher !== undefined) ? matchers : undefined
}

const unsupported = (what: string) => {
  const err = new Error(`\`${what}\` is not supported on a subject from the experimental driver, since the element is in the AUT. Use \`.invoke()\` or \`.its()\` to run it there.`)

  // @ts-expect-error - retry is a Cypress error prop
  err.retry = false

  return err
}

// What a locator's steps found in the AUT on one attempt. Assertions and the command log read it
// through the subset of the jQuery API the DOM assertions use; it's never yielded to a test.
export class ElementSnapshot {
  readonly length: number

  // reads, when given, collects what the snapshot lacked, for a retrying assertion's next attempt to read
  constructor (readonly locator: RemoteSubject, readonly elements: RemoteElementProps[], readonly reads?: RemoteReads) {
    this.length = elements.length

    // the elements are in the AUT, so indexing fails loudly instead of yielding undefined
    elements.forEach((el, index) => {
      Object.defineProperty(this, index, {
        get: () => {
          throw unsupported(`[${index}]`)
        },
      })
    })
  }

  get selector () {
    return this.locator.selector
  }

  get node () {
    if (!this.length) {
      return this.selector
    }

    return this.length === 1 ? this.elements[0].node : `[${_.map(this.elements, 'node').join(', ')}]`
  }

  text () {
    return _.map(this.elements, 'text').join('')
  }

  html () {
    return this.elements[0]?.html
  }

  val () {
    return this.elements[0]?.value
  }

  hasClass (className: string) {
    return this.elements.some((el) => el.classes.includes(className))
  }

  attr (name: string) {
    return this.elements[0]?.attributes[name]
  }

  prop (name: string) {
    const el = this.elements[0]

    if (hasOwn(PROPS, name)) {
      return el ? PROPS[name](el) : undefined
    }

    if (!el) {
      return undefined
    }

    const read = findRead(el.props, name)

    if (!read) {
      throw this.unread('props', name, `.prop('${name}')`)
    }

    return fromPageValue(read.value)
  }

  is (selector: string) {
    if (typeof selector !== 'string') {
      throw unsupported('.is()')
    }

    const matchers = snapshotMatchers(selector)

    if (matchers) {
      return this.elements.some((el) => matchers.some((matches) => matches(el)))
    }

    // an invalid selector fails here at once instead of in the AUT on every retry until the timeout
    try {
      $(document.createElement('div')).is(selector)
    } catch (err) {
      err.retry = false
      throw err
    }

    const reads = this.elements.map((el) => findRead(el.matches, selector))

    if (reads.some((read) => !read)) {
      throw this.unread('matches', selector, `.is('${selector}')`)
    }

    return reads.some((read) => read?.value)
  }

  css (name: string) {
    if (typeof name !== 'string') {
      throw unsupported('.css()')
    }

    const el = this.elements[0]

    if (!el) {
      return undefined
    }

    const read = findRead(el.styles, name)

    if (!read) {
      throw this.unread('styles', name, `.css('${name}')`)
    }

    return read.value
  }

  // jQuery reads data from data-* attributes, which the snapshot has, so a detached element answers it
  data (key?: string) {
    const el = this.elements[0]

    if (!el) {
      return undefined
    }

    const detached = document.createElement('div')

    _.each(el.attributes, (value, name) => {
      if (name.startsWith('data-')) {
        detached.setAttribute(name, value)
      }
    })

    return key === undefined ? $(detached).data() : $(detached).data(key)
  }

  has (selector: string) {
    if (typeof selector !== 'string') {
      throw unsupported('.has()')
    }

    const reads = this.elements.map((el) => findRead(el.descendants, selector))

    if (reads.some((read) => !read)) {
      throw this.unread('descendants', selector, `.has('${selector}')`)
    }

    // the have.descendants assertion only counts what jQuery's .has() would keep
    return { length: reads.filter((read) => read?.value).length }
  }

  private unread (kind: keyof RemoteReads, value: string, what: string) {
    if (!this.reads) {
      return unsupported(what)
    }

    if (!this.reads[kind].includes(value)) {
      this.reads[kind].push(value)
    }

    return new Error(`\`${what}\` hasn't been read from the AUT yet.`)
  }
}

// Any other jQuery method an assertion calls on a snapshot fails with a clear error. Only methods are
// stubbed, so `jquery` stays undefined and the snapshot is never mistaken for a jQuery object.
Object.keys($.fn).forEach((name) => {
  if (typeof $.fn[name] !== 'function' || name in ElementSnapshot.prototype) {
    return
  }

  Object.defineProperty(ElementSnapshot.prototype, name, {
    value () {
      throw unsupported(`.${name}()`)
    },
  })
})

export const isElementSnapshot = (value: unknown): value is ElementSnapshot => value instanceof ElementSnapshot
