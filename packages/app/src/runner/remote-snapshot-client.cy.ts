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

  it('names a canvas image by an absolute URL on the runner\'s origin', () => {
    const client = createRemoteSnapshotClient('__cypress')

    expect(client.imageUrl('9b2e6c1a-4f3d-4e8b-a5c7-1d0f2b3e4a56')).to.eq(`${window.location.origin}/__cypress/remote-snapshots/images/9b2e6c1a-4f3d-4e8b-a5c7-1d0f2b3e4a56`)
  })
})
