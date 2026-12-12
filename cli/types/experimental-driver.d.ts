// Types that only apply when the experimental driver is enabled with
// `CYPRESS_INTERNAL_EXPERIMENTAL_DRIVER=1`. `index.d.ts` leaves this file out, so
// they only type-check in a project that opts in:
//
//   /// <reference types="cypress/types/experimental-driver" />
//
// TypeScript prefers overloads from the declaration of `Chainable` it reads last, so this file
// loads the public types first for its overloads to win.
//
// A call that matches none of these overloads still matches a public one, so it compiles with the
// public types' `JQuery` subject. That covers traversals passed an element, jQuery object or function,
// which the driver rejects at run time, and custom commands added with `prevSubject: 'element'`, whose
// subject `PrevSubjectMap` types as `JQuery` and an interface merge can't redeclare.
/// <reference path="./index.d.ts" />

declare namespace Cypress {
  interface LocatorBase<Kind extends 'element' | 'document' | 'window'> {
    readonly __cypressLocator: Kind
    readonly version: 1
    /**
     * The query steps Cypress runs in the AUT to find the locator's target. Their format isn't public.
     */
    readonly steps: readonly unknown[]
    /**
     * How the command log and error messages describe the locator.
     */
    readonly selector: string
  }

  /**
   * What a command yields in place of DOM elements: how to find the elements in the AUT, not the
   * elements themselves. Pass it to `cy.wrap()` and chain commands off it.
   *
   * @example
   *    cy.get('li').each((locator) => {
   *      cy.wrap(locator).click()
   *    })
   */
  type ElementLocator = LocatorBase<'element'>

  /**
   * What `cy.document()` yields: how to find the AUT's document. Chain `.its()`, `.invoke()` or `.find()` off it.
   */
  type DocumentLocator = LocatorBase<'document'>

  /**
   * What `cy.window()` yields: a property path into the AUT's window, which `cy.stub()` and `cy.spy()` target.
   * `.its()` extends the path rather than reading the value.
   *
   * @example
   *    cy.window().its('console').then((console) => cy.spy(console, 'log'))
   */
  interface WindowLocator extends LocatorBase<'window'> {
    readonly path: readonly string[]
  }

  /**
   * What `.its()` and `.invoke()` act on in the AUT for an element or document locator: the document for a
   * document locator, and the element for an element locator that finds one. A locator carries no element
   * type, so this is `HTMLElement`.
   */
  type LocatorTarget<L> = L extends DocumentLocator ? Document : HTMLElement

  /**
   * The property names `.its()` offers as completions on an element or document locator, such as
   * `'textContent'` and `'validationMessage'` on an element and `'title'` on a document.
   */
  type LocatorPropertyName<L> = keyof LocatorTarget<L> & string

  /**
   * The method names `.invoke()` offers as completions on an element or document locator, such as
   * `'getAttribute'` and `'getBoundingClientRect'` on an element.
   */
  type LocatorMethodName<L> = {
    [K in keyof LocatorTarget<L>]: LocatorTarget<L>[K] extends (...args: any[]) => any ? K : never
  }[keyof LocatorTarget<L>] & string

  interface Chainable<Subject = any> {
    /**
     * Get a locator for the AUT's window, which `cy.stub()` and `cy.spy()` target.
     *
     * @example
     *    cy.window().then((win) => cy.stub(win, 'open'))
     */
    window(options?: Partial<Loggable & Timeoutable>): Chainable<WindowLocator>

    /**
     * Get a locator for the AUT's document. Chain `.its()`, `.invoke()` or `.find()` off it.
     *
     * @example
     *    cy.document().its('title').should('eq', 'Checkout')
     */
    document(options?: Partial<Loggable & Timeoutable>): Chainable<DocumentLocator>

    /**
     * Get what an alias holds. An element alias yields a fresh element locator.
     *
     * @example
     *    cy.get('@user').its('name').should('eq', 'Jane Doe')
     */
    get<S = any>(alias: `@${string}`, options?: Partial<Loggable & Timeoutable & Withinable & Shadow>): Chainable<S>

    // The element-yielding overloads below keep the public overloads' type parameters, unused here,
    // so a call that passes one, such as `cy.get<HTMLInputElement>('#name')`, still matches them.

    /**
     * Get an element locator for the elements matching a selector. Pass it to `cy.wrap()` or chain commands off it.
     *
     * @example
     *    cy.get('#name').type('Jane Doe')
     *    cy.get('#name').its('validationMessage').should('eq', 'Please fill out this field.')
     */
    get<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable & Withinable & Shadow>): Chainable<ElementLocator>

    /**
     * Get an element locator for the descendants of the subject that match a selector.
     *
     * @example
     *    cy.get('form').find('input[name="email"]').type('jane.doe@example.com')
     */
    find<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable & Shadow>): Chainable<ElementLocator>

    /**
     * Get an element locator for the deepest element containing the content, within the subject if there is one.
     *
     * @example
     *    cy.contains('button', 'Save').click()
     */
    contains<E extends Node = HTMLElement>(content: string | number | RegExp, options?: Partial<Loggable & Timeoutable & CaseMatchable & Shadow>): Chainable<ElementLocator>
    /**
     * Get an element locator for the deepest element containing the content, within the subject if there is one.
     *
     * @example
     *    cy.contains('button', 'Save').click()
     */
    contains<E extends Node = HTMLElement>(selector: string, text: string | number | RegExp, options?: Partial<Loggable & Timeoutable & CaseMatchable & Shadow>): Chainable<ElementLocator>

    /**
     * Get an element locator for the elements with an ARIA role.
     *
     * @example
     *    cy.getByRole('button', { name: 'Save' }).click()
     */
    getByRole<E extends Node = HTMLElement>(role: import('./aria-query').ARIARole | (string & {}), options?: Partial<GetByRoleOptions>): Chainable<ElementLocator>

    /**
     * Get an element locator for the `<html>` element, or inside `.within()` the within subject.
     */
    root<E extends Node = HTMLHtmlElement>(options?: Partial<LogTimeoutOptions>): Chainable<ElementLocator>

    /**
     * Get an element locator for the focused element.
     */
    focused(options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    // Traversals run in the AUT, so they take selectors and numbers, not elements or functions.

    /**
     * Get an element locator for the first element the subject finds.
     */
    first(options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the last element the subject finds.
     */
    last<E extends Node = HTMLElement>(options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the element at an index of those the subject finds.
     */
    eq<E extends Node = HTMLElement>(index: number, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the elements the subject finds that match a selector.
     */
    filter<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the elements the subject finds that don't match a selector.
     */
    not(selector: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the children of the elements the subject finds, optionally filtered by a selector.
     */
    children<E extends Node = HTMLElement>(options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>
    /**
     * Get an element locator for the children of the elements the subject finds, optionally filtered by a selector.
     */
    children<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the closest ancestor, starting from each element itself, that matches a selector.
     */
    closest<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the parent of each element the subject finds, optionally filtered by a selector.
     */
    parent<E extends Node = HTMLElement>(options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>
    /**
     * Get an element locator for the parent of each element the subject finds, optionally filtered by a selector.
     */
    parent<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the ancestors of the elements the subject finds, optionally filtered by a selector.
     */
    parents<E extends Node = HTMLElement>(options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>
    /**
     * Get an element locator for the ancestors of the elements the subject finds, optionally filtered by a selector.
     */
    parents<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the ancestors of the elements the subject finds, up to the first that matches a selector.
     */
    parentsUntil<E extends Node = HTMLElement>(selector: string, filter?: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>
    /**
     * Get an element locator for the ancestors of the elements the subject finds, up to the first that matches a selector.
     */
    parentsUntil<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the siblings of the elements the subject finds, optionally filtered by a selector.
     */
    siblings<E extends Node = HTMLElement>(options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>
    /**
     * Get an element locator for the siblings of the elements the subject finds, optionally filtered by a selector.
     */
    siblings<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the next sibling of each element the subject finds, optionally filtered by a selector.
     */
    next<E extends Node = HTMLElement>(options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>
    /**
     * Get an element locator for the next sibling of each element the subject finds, optionally filtered by a selector.
     */
    next<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for all following siblings of the elements the subject finds, optionally filtered by a selector.
     */
    nextAll<E extends Node = HTMLElement>(options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>
    /**
     * Get an element locator for all following siblings of the elements the subject finds, optionally filtered by a selector.
     */
    nextAll<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the following siblings of the elements the subject finds, up to the first that matches a selector.
     */
    nextUntil<E extends Node = HTMLElement>(selector: string, filter?: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>
    /**
     * Get an element locator for the following siblings of the elements the subject finds, up to the first that matches a selector.
     */
    nextUntil<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the previous sibling of each element the subject finds, optionally filtered by a selector.
     */
    prev<E extends Node = HTMLElement>(options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>
    /**
     * Get an element locator for the previous sibling of each element the subject finds, optionally filtered by a selector.
     */
    prev<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for all preceding siblings of the elements the subject finds, optionally filtered by a selector.
     */
    prevAll<E extends Node = HTMLElement>(options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>
    /**
     * Get an element locator for all preceding siblings of the elements the subject finds, optionally filtered by a selector.
     */
    prevAll<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the preceding siblings of the elements the subject finds, up to the first that matches a selector.
     */
    prevUntil<E extends Node = HTMLElement>(selector: string, filter?: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>
    /**
     * Get an element locator for the preceding siblings of the elements the subject finds, up to the first that matches a selector.
     */
    prevUntil<E extends Node = HTMLElement>(selector: string, options?: Partial<Loggable & Timeoutable>): Chainable<ElementLocator>

    /**
     * Get an element locator for the shadow roots of the elements the subject finds.
     */
    shadow(options?: Partial<LogTimeoutOptions>): Chainable<ElementLocator>

    /**
     * Call a function with a locator for each element the subject finds, which finds that element by its index.
     *
     * @example
     *    cy.get('li').each((item, index) => {
     *      cy.wrap(item).should('have.attr', 'data-index', String(index))
     *    })
     */
    each(this: Chainable<ElementLocator>, fn: (item: ElementLocator, index: number, subject: ElementLocator) => void): Chainable<ElementLocator>
    /**
     * Call a function with a locator for each element the subject finds, which finds that element by its index.
     *
     * @example
     *    cy.get('li').each((item, index) => {
     *      cy.wrap(item).should('have.attr', 'data-index', String(index))
     *    })
     */
    each(this: Chainable<ElementLocator>, options: Partial<Timeoutable>, fn: (item: ElementLocator, index: number, subject: ElementLocator) => void): Chainable<ElementLocator>

    /**
     * Read a property of what an element or document locator finds, in the AUT. Property names of an element,
     * or of the document, autocomplete. A locator that finds several elements reads the property of their
     * array, such as `.its('0.textContent')`. A value comes back as a JSON copy, and an element as a new locator.
     *
     * @example
     *    cy.get('#name').its('validationMessage').should('eq', 'Please fill out this field.')
     *    cy.document().its('title').should('eq', 'Checkout')
     */
    its<L extends ElementLocator | DocumentLocator>(
      this: Chainable<L>,
      propertyPath: LocatorPropertyName<L> | (string & {}) | number,
      options?: Partial<Loggable & Timeoutable & MultipleOptions>,
    ): Chainable

    /**
     * Call a method of what an element or document locator finds, in the AUT. Method names of an element,
     * or of the document, autocomplete. jQuery's methods, such as `'text'` and `'prop'`, aren't available.
     * A value comes back as a JSON copy, and an element as a new locator.
     *
     * @example
     *    cy.get('#name').invoke('getAttribute', 'name').should('eq', 'name')
     *    cy.get('li').invoke({ multiple: true }, 'getAttribute', 'id').should('deep.equal', ['one', 'two'])
     */
    invoke<L extends ElementLocator | DocumentLocator>(
      this: Chainable<L>,
      functionName: LocatorMethodName<L> | (string & {}),
      ...args: any[]
    ): Chainable
    /**
     * Call a method of what an element or document locator finds, in the AUT. Method names of an element,
     * or of the document, autocomplete. jQuery's methods, such as `'text'` and `'prop'`, aren't available.
     * A value comes back as a JSON copy, and an element as a new locator.
     *
     * @example
     *    cy.get('#name').invoke('getAttribute', 'name').should('eq', 'name')
     *    cy.get('li').invoke({ multiple: true }, 'getAttribute', 'id').should('deep.equal', ['one', 'two'])
     */
    invoke<L extends ElementLocator | DocumentLocator>(
      this: Chainable<L>,
      options: Partial<Loggable & Timeoutable & MultipleOptions>,
      functionName: LocatorMethodName<L> | (string & {}),
      ...args: any[]
    ): Chainable

    /**
     * Extend a window locator's path to a property of the AUT's window, without reading its value.
     *
     * @example
     *    cy.window().its('console').then((console) => cy.spy(console, 'log'))
     */
    its(this: Chainable<WindowLocator>, propertyPath: string, options?: Partial<Loggable & Timeoutable>): Chainable<WindowLocator>

    /**
     * Spy on a method of the AUT's window, or of an object on it, through a window locator.
     *
     * @example
     *    cy.window().its('console').then((console) => cy.spy(console, 'log').as('log'))
     */
    spy(locator: WindowLocator, method: string): Agent<sinon.SinonSpy>

    /**
     * Stub a method of the AUT's window, or of an object on it, through a window locator.
     *
     * @example
     *    cy.window().then((win) => cy.stub(win, 'open').as('open'))
     */
    stub(locator: WindowLocator, method: string): Agent<sinon.SinonStub>

    /**
     * Traverse into the `<body>` of an iframe's document, whatever its origin.
     *
     * @example
     *    cy.get('iframe#checkout')
     *    .frame()
     *    .find('#card-number')
     *    .type('4242 4242 4242 4242')
     */
    frame(options?: Partial<LogTimeoutOptions>): Chainable<ElementLocator>

    /**
     * Get the `<body>` of a tab the app opened, such as a login popup. A string matches any
     * part of the tab's URL, and with no URL the newest tab is used.
     *
     * @example
     *    cy.get('#sign-in-with-idp').click()
     *    cy.tab(/login\.idp/).find('#username').type('ada')
     */
    tab(url?: string | RegExp, options?: Partial<LogTimeoutOptions>): Chainable<ElementLocator>

    /**
     * Get a property of the subject. With `multiple: true`, the subject must be an array, such as the elements
     * `.get()` found, and this yields an array of the property read from each item.
     *
     * @example
     *    cy.get('li').its('textContent', { multiple: true }).should('deep.equal', ['One', 'Two'])
     */
    its(propertyPath: string | number, options: Partial<Loggable & Timeoutable> & MultipleOptions): Chainable

    /**
     * Invoke a function on the subject. With `multiple: true`, the subject must be an array, such as the elements
     * `.get()` found, and this yields an array of what the function returned for each item.
     *
     * @example
     *    cy.get('li').invoke({ multiple: true }, 'getAttribute', 'id').should('deep.equal', ['one', 'two'])
     */
    invoke(options: Partial<Loggable & Timeoutable> & MultipleOptions, functionName: string | number, ...args: any[]): Chainable

    /**
     * Run a function in the page's own window, where the app's objects are, and yield what it returns. It runs in
     * the AUT, or in the iframe or tab the subject is in. Chained off a command that yields elements, such as
     * `cy.get()`, `cy.contains()`, `.find()` or `.first()`, its first argument is the array of elements; off
     * `cy.document()` it is the document, and off `cy.window()` the window. `args` comes after the subject, or
     * first when there is no subject, as in `cy.evaluate({ args }, (args) => …)`. It retries with the assertions
     * that follow it, which runs it again.
     *
     * The function is sent to the AUT as source, so it can't use variables from the test or call `cy`
     * commands; pass values in through `args`. Code that a build step or coverage tool adds to it, such as
     * `_this` or a downleveled `async`, isn't defined in the AUT. `args` and what the function returns cross
     * as JSON, so objects lose their prototypes, `args` can't hold functions, a returned promise is awaited, and
     * returning an element fails.
     *
     * @example
     *    cy.evaluate(() => window.store.getState().user.name).should('eq', 'Ada Lovelace')
     *    cy.evaluate({ args: { id: 7 } }, ({ id }) => window.store.getState().users[id].name)
     *    cy.get('my-slider').evaluate((els) => els[0].value).should('eq', 40)
     */
    evaluate<R = any>(fn: (this: void, subject: any) => R | Promise<R>): Chainable<R>
    evaluate<A, R = any>(options: Partial<Loggable & Timeoutable> & { args: A }, fn: (this: void, subjectOrArgs: any, args: A) => R | Promise<R>): Chainable<R>
    evaluate<R = any>(options: Partial<Loggable & Timeoutable>, fn: (this: void, subject: any) => R | Promise<R>): Chainable<R>
  }

  interface MultipleOptions {
    /**
     * Apply `.its()` or `.invoke()` to each item of an array subject, and yield an array of the results.
     *
     * @default false
     */
    multiple: boolean
  }

  interface VisitOptions {
    /**
     * Runs inside the page before it loads. `args` is the `args` option; declare it optional,
     * so the callback also matches the one-argument signature in `cypress.d.ts`.
     */
    onBeforeLoad(win: AUTWindow, args?: any): void

    /**
     * Runs inside the page after it loads. `args` is the `args` option; declare it optional,
     * so the callback also matches the one-argument signature in `cypress.d.ts`.
     */
    onLoad(win: AUTWindow, args?: any): void

    /**
     * Passed to `onBeforeLoad` and `onLoad` as their second argument. They run inside the page, so this is
     * how they get values from the test. It must be serializable as JSON.
     */
    args: any
  }

  interface PageHookOptions {
    /**
     * Passed to the handler as its second argument. The handler runs inside the page, so this is how it gets
     * values from the test. It must be serializable as JSON.
     */
    args?: any
  }

  interface OnPage {
    /**
     * Runs inside each page the AUT loads, before the page's scripts, with its real window. It can't use variables
     * from the test or `cy`, so pass values with `args`. Returns a function that removes the handler.
     *
     * @example
     *    cy.onPage('window:before:load', { args: { token } }, (win, { token }) => {
     *      win.localStorage.setItem('auth', token)
     *    })
     */
    (event: 'window:before:load' | 'window:load', options: PageHookOptions, fn: (win: AUTWindow, args: any) => void): () => void
    (event: 'window:before:load' | 'window:load', fn: (win: AUTWindow) => void): () => void
  }

  interface Cypress {
    /**
     * Create a command log. `$el` takes the element or document locator a command yielded, which the
     * log's snapshots highlight.
     *
     * @example
     *    cy.get('#save').then((save) => {
     *      Cypress.log({ name: 'save', $el: save })
     *    })
     */
    log(options: Partial<Omit<LogConfig, '$el'>> & { $el?: ElementLocator | DocumentLocator }): Log

    /**
     * Adds a `window:before:load` or `window:load` handler that runs inside the AUT for the rest of the spec.
     */
    onPage: OnPage
  }

  interface Chainable<Subject = any> {
    /**
     * Adds a `window:before:load` or `window:load` handler that runs inside the AUT for the rest of the test.
     */
    onPage: OnPage
  }
}
