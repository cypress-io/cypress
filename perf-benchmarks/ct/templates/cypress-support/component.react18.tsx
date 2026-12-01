import { mount } from 'cypress/react18'
import '../../src/styles/global.css'
import './bench-open-mode'

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Cypress {
    interface Chainable {
      mount: typeof mount
    }
  }
}

Cypress.Commands.add('mount', mount)
