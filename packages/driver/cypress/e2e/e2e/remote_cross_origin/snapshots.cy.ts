import type { RemoteSnapshotDocument, RemoteSnapshotElementState } from '@packages/types'

const PAGE = '/fixtures/remote-snapshot.html'

const idOf = (snapshot: unknown): PromiseLike<string> => {
  if (typeof snapshot !== 'object' || snapshot === null || !('remote' in snapshot) || typeof snapshot.remote !== 'object' || snapshot.remote === null || !('id' in snapshot.remote)) {
    throw new Error(`expected a remote snapshot, got ${JSON.stringify(snapshot)}`)
  }

  // Safe because the experimental driver's snapshot handle holds the id the server will give it
  return snapshot.remote.id as PromiseLike<string>
}

// takes a snapshot the way a command's log does, highlighting the log's subject
const takeSnapshot = (subject?: JQuery<HTMLElement>) => {
  const log = subject ? Cypress.log({ name: 'snapshot', $el: subject }) : undefined

  return idOf(cy.createSnapshot('snapshot', undefined, undefined, log))
}

const fetchSnapshot = (id: string): Promise<RemoteSnapshotDocument> => {
  return fetch(`/__cypress/remote-snapshots/${id}`).then((res) => {
    expect(res.status, 'runner reads the snapshot').to.eq(200)

    return res.json()
  })
}

const states = (doc: RemoteSnapshotDocument) => Object.values(doc.elements)

const frameDocuments = (doc: RemoteSnapshotDocument) => {
  return Object.values(doc.frames).flatMap((frame) => (frame.kind === 'document' ? [frame.document] : []))
}

const highlighted = (doc: RemoteSnapshotDocument): RemoteSnapshotElementState[] => {
  return [...states(doc).filter((state) => state.highlight), ...frameDocuments(doc).flatMap(highlighted)]
}

describe('experimental driver: command log snapshots', () => {
  beforeEach(() => {
    cy.visit(PAGE)
    cy.get('#cross').frame().find('#inner').frame().find('#child-text').should('exist')
  })

  it('captures form state, styles, shadow roots and cross-origin frames, and highlights the subject', () => {
    cy.get('#text').type('Ada Lovelace')
    cy.get('#check').check()
    cy.get('#sel').select('b')
    cy.get('#area').type('notes')
    cy.get('#scroller').scrollTo(0, 120)
    cy.get('#cross').frame().find('#child-check').check()
    cy.get('#cross').frame().find('#inner').frame().find('#child-check').check()
    cy.get('#text').should('have.value', 'Ada Lovelace')
    cy.get('#area').should('have.value', 'notes')

    cy.get('#check').then((subject) => takeSnapshot(subject)).then(fetchSnapshot).then((doc) => {
      expect(doc.baseUri).to.eq(`http://localhost:3500${PAGE}`)
      expect(doc.html).to.include('<template shadowrootmode="open"')
      expect(doc.html).to.include('id="in-shadow"')

      expect(states(doc)).to.deep.include({ tag: 'input', value: 'Ada Lovelace', checked: false })
      expect(states(doc)).to.deep.include({ tag: 'input', value: 'on', checked: true, highlight: true })
      expect(states(doc)).to.deep.include({ tag: 'option', selected: true })
      expect(states(doc)).to.deep.include({ tag: 'textarea', value: 'notes' })
      expect(states(doc).find((state) => state.scroll)?.scroll).to.deep.eq([0, 120])
      expect(states(doc).find((state) => state.css?.includes('rgb(255, 165, 0)')), 'a rule added with insertRule').to.exist
      expect(states(doc).find((state) => state.canvas?.startsWith('data:image/png')), 'the canvas').to.exist
      expect(doc.adoptedSheets).to.deep.include({ host: -1, css: ['#adopted { color: rgb(128, 0, 128); }'] })

      const [cross] = frameDocuments(doc)

      expect(cross.baseUri).to.eq('http://www.foobar.com:3500/fixtures/remote-snapshot-child.html?nest=1')
      expect(states(cross)).to.deep.include({ tag: 'input', value: 'on', checked: true })

      const [inner] = frameDocuments(cross)

      expect(inner.baseUri).to.eq('http://localhost:3500/fixtures/remote-snapshot-child.html')
      expect(states(inner)).to.deep.include({ tag: 'input', value: 'on', checked: true })

      expect(highlighted(doc)).to.have.length(1)
    })
  })

  it('highlights a subject in a cross-origin frame', () => {
    cy.get('#cross').frame().find('#inner').frame().find('#child-check').then((subject) => takeSnapshot(subject)).then(fetchSnapshot).then((doc) => {
      const [inner] = frameDocuments(frameDocuments(doc)[0])

      expect(states(inner).find((state) => state.highlight)).to.include({ tag: 'input' })
      expect(highlighted(doc)).to.have.length(1)
    })
  })

  it('captures the page before the next command changes it', () => {
    let id: PromiseLike<string>

    cy.then(() => {
      id = takeSnapshot()
    })

    cy.get('#text').type('typed after the snapshot')

    cy.then(() => id).then(fetchSnapshot).then((doc) => {
      expect(states(doc)).to.deep.include({ tag: 'input', value: '', checked: false })
    })
  })

  ;['http://localhost:3500', 'http://www.foobar.com:3500'].forEach((origin) => {
    it(`refuses a snapshot to a page on ${origin}`, () => {
      cy.then(() => takeSnapshot()).then((id) => {
        cy.visit(`${origin}/fixtures/remote-snapshot-reader.html?id=${id}`)
        cy.get('#status').should('have.text', '403')
      })
    })
  })
})
