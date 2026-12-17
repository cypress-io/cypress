// Specs that run under both drivers call cy.evaluate and cy.onPage in their experimental bodies
// (see support/driver.ts), but can't load `cypress/types/experimental-driver`: it also changes what
// commands such as cy.window() yield, which their legacy bodies rely on. These are its declarations
// of the two commands, which add to the public types without changing them. tsconfig.experimental-driver.json
// leaves this file out, since it loads the originals.
declare namespace Cypress {
  interface PageHookOptions {
    args?: any
  }

  interface OnPage {
    (event: 'window:before:load' | 'window:load', options: PageHookOptions, fn: (win: AUTWindow, args: any) => void): () => void
    (event: 'window:before:load' | 'window:load', fn: (win: AUTWindow) => void): () => void
  }

  interface Cypress {
    onPage: OnPage
  }

  interface Chainable<Subject = any> {
    evaluate<R = any>(fn: (this: void, subject: any) => R | Promise<R>): Chainable<R>
    evaluate<A, R = any>(options: Partial<Loggable & Timeoutable> & { args: A }, fn: (this: void, subjectOrArgs: any, args: A) => R | Promise<R>): Chainable<R>
    evaluate<R = any>(options: Partial<Loggable & Timeoutable>, fn: (this: void, subject: any) => R | Promise<R>): Chainable<R>
    onPage: OnPage
  }
}
