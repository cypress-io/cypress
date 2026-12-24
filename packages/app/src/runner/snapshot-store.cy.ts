import type { AutIframe } from './aut-iframe'
import type { AutSnapshot } from './iframe-model'
import { useSnapshotStore } from './snapshot-store'
import { createTestAutIframe } from '../../cypress/component/support/ctSupport'

describe('runner/snapshot-store', () => {
  const makeSnapshot = (overrides: Partial<AutSnapshot>): AutSnapshot => {
    return {
      $el: undefined,
      coords: [0, 0],
      scrollBy: { x: 0, y: 0 },
      snapshots: [],
      highlightAttr: 'data-cypress-el',
      htmlAttrs: {},
      viewportHeight: 660,
      viewportWidth: 1000,
      url: 'https://store.example.com/checkout',
      body: { get: () => undefined },
      ...overrides,
    }
  }

  const before = makeSnapshot({ name: 'before' })
  const after = makeSnapshot({ name: 'after' })
  const snapshotProps = makeSnapshot({ id: 'log-1', testId: 'r2', snapshots: [before, after] })

  let autIframe: AutIframe

  beforeEach(() => {
    autIframe = createTestAutIframe()
    cy.stub(autIframe, 'restoreDom').as('restoreDom')
    cy.stub(autIframe, 'highlightEl').as('highlightEl')
    cy.stub(autIframe, 'removeHighlights').as('removeHighlights')
  })

  context('without a pinned snapshot', () => {
    it('throws when updating highlighting', () => {
      expect(() => useSnapshotStore().updateHighlighting(autIframe))
      .to.throw('Cannot update highlighting if this.snapshot not defined')
    })

    it('throws when changing state', () => {
      expect(() => useSnapshotStore().changeState(0, autIframe))
      .to.throw('Cannot change state without first assigning this.snapshot')
    })
  })

  context('with a pinned snapshot', () => {
    beforeEach(() => {
      useSnapshotStore().pinSnapshot(snapshotProps)
    })

    it('restores and highlights the snapshot at the new index', () => {
      const store = useSnapshotStore()

      store.changeState(1, autIframe)

      expect(store.snapshot?.stateIndex).to.eq(1)
      cy.get('@restoreDom').should('have.been.calledOnceWith', after)
      cy.get('@highlightEl').should('have.been.calledOnceWith', after, snapshotProps)
    })

    it('throws for an index with no snapshot and keeps the current one', () => {
      const store = useSnapshotStore()

      expect(() => store.changeState(2, autIframe)).to.throw('Could not find snapshot index 2')

      expect(store.snapshot?.stateIndex).to.eq(0)
      cy.get('@restoreDom').should('not.have.been.called')
    })

    it('removes highlights when they are toggled off', () => {
      useSnapshotStore().toggleHighlights(autIframe)

      cy.get('@removeHighlights').should('have.been.calledOnce')
      cy.get('@highlightEl').should('not.have.been.called')
    })
  })
})
