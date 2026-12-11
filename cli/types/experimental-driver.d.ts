// Types that only apply when the experimental driver is enabled with
// `CYPRESS_INTERNAL_EXPERIMENTAL_DRIVER=1`. `index.d.ts` leaves this file out, so
// they only type-check in a project that opts in:
//
//   /// <reference types="cypress/types/experimental-driver" />
//
// TypeScript prefers overloads from the declaration of `Chainable` it reads last, so this file
// loads the public types first for its overloads to win.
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

  interface Chainable<Subject = any> {
    /**
     * Get a locator for the AUT's window, which `cy.stub()` and `cy.spy()` target.
     *
     * @example
     *    cy.window().then((win) => cy.stub(win, 'open'))
     */
    window(options?: Partial<Loggable & Timeoutable>): Chainable<WindowLocator>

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
    frame(options?: Partial<LogTimeoutOptions>): Chainable<JQuery<HTMLBodyElement>>

    /**
     * Get the `<body>` of a tab the app opened, such as a login popup. A string matches any
     * part of the tab's URL, and with no URL the newest tab is used.
     *
     * @example
     *    cy.get('#sign-in-with-idp').click()
     *    cy.tab(/login\.idp/).find('#username').type('ada')
     */
    tab(url?: string | RegExp, options?: Partial<LogTimeoutOptions>): Chainable<JQuery<HTMLBodyElement>>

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
