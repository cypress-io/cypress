import { createRemoteSnapshotClient } from './remote-snapshot-client'

const ID = '3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85'

describe('remote snapshot client', () => {
  it('fetches a snapshot once for every time it is shown', () => {
    const client = createRemoteSnapshotClient('__cypress')

    cy.intercept(`/__cypress/remote-snapshots/${ID}`, { fixture: 'remote-snapshot.json' }).as('snapshot')

    cy.then(() => Promise.all([client.get(ID), client.get(ID)])).then(([first, again]) => {
      expect(first.baseUri).to.eq(again.baseUri)
    })

    cy.then(() => client.get(ID))
    cy.get('@snapshot.all').should('have.length', 1)
  })

  it('says a snapshot the server no longer holds is no longer stored, and asks again the next time', () => {
    const client = createRemoteSnapshotClient('__cypress')

    cy.intercept(`/__cypress/remote-snapshots/${ID}`, { statusCode: 404 }).as('snapshot')

    cy.then(() => {
      return client.get(ID).then(() => {
        throw new Error('expected the fetch to fail')
      }, (err: Error) => {
        expect(err.message).to.eq('it is no longer stored')
      })
    })

    cy.then(() => client.get(ID).catch(() => {}))
    cy.get('@snapshot.all').should('have.length', 2)
  })

  it('keeps a snapshot fetched again after an earlier fetch of it was evicted and then failed', () => {
    const client = createRemoteSnapshotClient('__cypress')
    let requests = 0

    cy.intercept('/__cypress/remote-snapshots/*', { fixture: 'remote-snapshot.json' })
    cy.intercept(`/__cypress/remote-snapshots/${ID}`, (req) => {
      requests++
      req.reply(requests === 1 ? { statusCode: 500, delay: 500 } : { fixture: 'remote-snapshot.json' })
    })

    cy.then(() => {
      const failing = client.get(ID).catch(() => {})
      const others = Array.from({ length: 10 }, (_, i) => client.get(`7c1e4b2a-9d3f-4e6a-b8c5-2f0a1d3e5b${String(i).padStart(2, '0')}`))

      return Promise.all(others).then(() => client.get(ID)).then(() => failing)
    })

    cy.then(() => client.get(ID)).then(() => {
      expect(requests).to.eq(2)
    })
  })

  it('fills in a markup the snapshots share, fetched once', () => {
    const client = createRemoteSnapshotClient('__cypress')
    const markup = '5d8e1f3a-7b2c-4e9d-a6f0-3c1b8e2d4f70'
    const html = '<!DOCTYPE html><html><head></head><body><p>Hello, Ada Lovelace</p></body></html>'
    const snapshot = { html: '', markup, baseUri: 'http://localhost:3500/fixtures/customers.html', scroll: { x: 0, y: 0 }, elements: {}, adoptedSheets: [], frames: {} }
    const other = '7c1e4b2a-9d3f-4e6a-b8c5-2f0a1d3e5b00'

    cy.intercept(`/__cypress/remote-snapshots/${ID}`, { body: snapshot })
    cy.intercept(`/__cypress/remote-snapshots/${other}`, { body: { ...snapshot, scroll: { x: 0, y: 240 } } })
    cy.intercept(`/__cypress/remote-snapshots/markups/${markup}`, { body: { html } }).as('markup')

    cy.then(() => Promise.all([client.get(ID), client.get(other)])).then(([first, second]) => {
      expect(first.html).to.eq(html)
      expect(second.html).to.eq(html)
      expect(first.markup).to.be.undefined
    })

    cy.get('@markup.all').should('have.length', 1)
  })

  it('reads a canvas image once for every time it is drawn', () => {
    const client = createRemoteSnapshotClient('__cypress')
    const image = '9b2e6c1a-4f3d-4e8b-a5c7-1d0f2b3e4a56'

    cy.intercept(`/__cypress/remote-snapshots/images/${image}`, { fixture: 'remote-snapshot-canvas.png,null', headers: { 'content-type': 'image/png' } }).as('image')

    cy.then(() => Promise.all([client.image(image), client.image(image)])).then(([first, again]) => {
      expect(again).to.eq(first)
      expect(first.type).to.eq('image/png')
    })

    cy.get('@image.all').should('have.length', 1)
  })

  it('says a canvas image the server refuses can\'t be read', () => {
    const client = createRemoteSnapshotClient('__cypress')

    cy.intercept('/__cypress/remote-snapshots/images/*', { statusCode: 403 })

    cy.then(() => {
      return client.image('9b2e6c1a-4f3d-4e8b-a5c7-1d0f2b3e4a56').then(() => {
        throw new Error('expected the read to fail')
      }, (err: Error) => {
        expect(err.message).to.eq('the server answered 403')
      })
    })
  })
})
