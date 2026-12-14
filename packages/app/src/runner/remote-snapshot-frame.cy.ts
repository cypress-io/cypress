import type { RemoteSnapshotDocument } from '@packages/types'
import { createRemoteSnapshotClient } from './remote-snapshot-client'
import { RemoteSnapshotFrame } from './remote-snapshot-frame'

const page = (body: string, frames: RemoteSnapshotDocument['frames'] = {}): RemoteSnapshotDocument => {
  return {
    html: `<!DOCTYPE html><html><head></head><body>${body}</body></html>`,
    baseUri: 'http://localhost:3500/fixtures/remote-snapshot.html',
    scroll: { x: 0, y: 0 },
    elements: {},
    adoptedSheets: [],
    frames,
  }
}

// a page whose #inner frame holds a button, highlighted or not
const framed = (highlighted: boolean) => {
  return page('<iframe id="inner" data-cypress-snapshot-id="3"></iframe>', {
    3: {
      kind: 'document',
      document: { ...page('<button id="save" data-cypress-snapshot-id="3">Save</button>'), elements: highlighted ? { 3: { highlight: true } } : {} },
    },
  })
}

const coords = { x: 40, y: 20 }

const show = (snapshot: RemoteSnapshotDocument, subjectOutsideAutDocument: boolean) => {
  const client = createRemoteSnapshotClient('__cypress')
  const highlight = cy.stub()

  cy.stub(client, 'get').resolves(snapshot)

  const frame = new RemoteSnapshotFrame((html, attrs) => Cypress.$<HTMLIFrameElement>(html, attrs), 'snapshot', client, highlight)

  Cypress.$(document.body).append(frame.$iframe)

  return cy.wrap(frame.show({ remote: { id: Promise.resolve('3f9c1e2a-7b4d-4e8a-9c6f-1d2b3a4e5f60'), subjectOutsideAutDocument } }, { coords })).then(() => ({ frame, highlight }))
}

describe('RemoteSnapshotFrame', () => {
  afterEach(() => {
    document.querySelectorAll('iframe').forEach((iframe) => iframe.remove())
  })

  it('highlights a subject in an iframe in that frame\'s document', () => {
    show(framed(true), true).then(({ frame, highlight }) => {
      const inner = frame.$iframe[0].contentDocument?.querySelector<HTMLIFrameElement>('#inner')?.contentDocument

      expect(highlight).to.have.been.calledOnceWith(inner, { coords, highlightAttr: 'data-cypress-el' })
    })
  })

  it('draws no hit box for a subject in an iframe that is gone', () => {
    show(framed(false), true).then(({ highlight }) => {
      expect(highlight).not.to.have.been.called
    })
  })

  it('draws the hit box in the page for a subject in it that is gone', () => {
    show(page('<p>Saved</p>'), false).then(({ frame, highlight }) => {
      expect(highlight).to.have.been.calledOnceWith(frame.$iframe[0].contentDocument, { coords, highlightAttr: 'data-cypress-el' })
    })
  })

  it('reports a snapshot as loading until it is shown, and not once another is asked for', () => {
    const client = createRemoteSnapshotClient('__cypress')
    let deliver: (snapshot: RemoteSnapshotDocument) => void = () => {}

    cy.stub(client, 'get').returns(new Promise<RemoteSnapshotDocument>((resolve) => {
      deliver = resolve
    }))

    const frame = new RemoteSnapshotFrame((html, attrs) => Cypress.$<HTMLIFrameElement>(html, attrs), 'snapshot', client, cy.stub())

    Cypress.$(document.body).append(frame.$iframe)

    const shown = frame.show({ remote: { id: Promise.resolve('8a1d4c7e-2f3b-4a6c-9d8e-5b7f1c2a3e4d'), subjectOutsideAutDocument: false } }, {})

    cy.wrap(frame).its('isLoading').should('eq', true)
    cy.then(() => {
      deliver(page('<p>Saved</p>'))

      return shown
    })

    cy.then(() => {
      expect(frame.isLoading).to.eq(false)

      void frame.show({ remote: { id: new Promise(() => {}), subjectOutsideAutDocument: false } }, {})
      expect(frame.isLoading).to.eq(true)

      frame.hide()
      expect(frame.isLoading).to.eq(false)
    })
  })
})
