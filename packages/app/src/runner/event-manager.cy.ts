import { EventManager } from './event-manager'
import type { SocketShape } from '@packages/socket/browser/client'

describe('EventManager', () => {
  describe('.setup', () => {
    it('rejects without creating the driver when a before:spec handler throws in open mode', () => {
      const error = new Error('Could not seed the database: connect ECONNREFUSED 127.0.0.1:5432')
      const spec = { relative: 'cypress/e2e/checkout.cy.ts' }
      const driver = { create: cy.stub() }
      const emit = cy.stub()

      emit.withArgs('plugins:before:spec', spec).callsArgWith(2, { error })

      const ws: SocketShape = Object.create({ emit })
      const eventManager = new EventManager(driver, ws)

      const setup = eventManager.setup({
        spec,
        isTextTerminal: false,
        experimentalInteractiveRunEvents: true,
      })

      cy.wrap(setup.then(() => 'resolved', (err) => err)).should('equal', error).then(() => {
        expect(driver.create).not.to.be.called
      })
    })
  })
})
