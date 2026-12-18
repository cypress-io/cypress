import type { RemoteSnapshotDocument, RemoteSnapshotElementState } from '@packages/types'
import { REMOTE_SNAPSHOT_ID_ATTR, applyRemoteSnapshotChanges, resolveRemoteSnapshotPath } from '@packages/types/src/remote-snapshot-key'

const PAGE = '/fixtures/remote-snapshot.html'

// The AUT is cross-origin, so code reaches it as an inline handler rather than through cy.window()
const runInAut = (code: string) => {
  cy.get('body').invoke('setAttribute', 'onclick', `document.body.removeAttribute('onclick'); ${code}`)
  cy.get('body').trigger('click', { force: true })
}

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

const fetchJson = async (url: string) => {
  const res = await fetch(url)

  expect(res.status, `runner reads ${url}`).to.eq(200)

  return res.json()
}

// a snapshot with each document's markup filled in, as the runner reads it; `markup` stays to compare
const fetchSnapshot = async (id: string): Promise<RemoteSnapshotDocument> => {
  const snapshot: RemoteSnapshotDocument = await fetchJson(`/__cypress/remote-snapshots/${id}`)
  const documents = (doc: RemoteSnapshotDocument): RemoteSnapshotDocument[] => [doc, ...Object.values(doc.frames).flatMap((frame) => (frame.kind === 'document' ? documents(frame.document) : []))]

  await Promise.all(documents(snapshot).map(async (doc) => {
    if (doc.markup) {
      doc.html = (await fetchJson(`/__cypress/remote-snapshots/markups/${doc.markup}`)).html
    }
  }))

  return snapshot
}

const shadowRootsIn = (root: ParentNode): ShadowRoot[] => {
  return Array.from(root.querySelectorAll('*')).flatMap((el) => (el.shadowRoot ? [el.shadowRoot, ...shadowRootsIn(el.shadowRoot)] : []))
}

// the snapshot's markup with what changed since it applied, as the runner rebuilds it
const rebuilt = (doc: RemoteSnapshotDocument) => {
  const parseHTMLUnsafe: (html: string) => Document = Reflect.get(Document, 'parseHTMLUnsafe')
  const parsed = parseHTMLUnsafe(doc.html)

  expect(applyRemoteSnapshotChanges(parsed, doc.changes ?? []), 'the changes fit the markup').to.be.true

  return parsed
}

const markupOf = (doc: RemoteSnapshotDocument): string => {
  if (!doc.changes) {
    return doc.html
  }

  const parsed = rebuilt(doc)

  return Reflect.get(parsed.documentElement, 'getHTML').call(parsed.documentElement, { shadowRoots: shadowRootsIn(parsed) })
}

// each element the snapshot names, by its number, in the runner's rebuild of it
const markedElements = (doc: RemoteSnapshotDocument) => {
  const elements: Record<number, Element | undefined> = {}

  if (doc.locate) {
    const parsed = rebuilt(doc)

    doc.locate.forEach((path, number) => {
      const found = resolveRemoteSnapshotPath(parsed, path)

      elements[number] = found && 'localName' in found ? found : undefined
    })

    return elements
  }

  const find = (root: ParentNode) => {
    root.querySelectorAll('*').forEach((el) => {
      const id = el.getAttribute(REMOTE_SNAPSHOT_ID_ATTR)

      if (id !== null) {
        elements[Number(id)] = el
      }

      if (el.shadowRoot) {
        find(el.shadowRoot)
      }
    })
  }

  find(Reflect.get(Document, 'parseHTMLUnsafe')(doc.html))

  return elements
}

const markedTags = (doc: RemoteSnapshotDocument) => Cypress._.mapValues(markedElements(doc), (el) => el?.localName ?? 'not found')

// the `id` of each element the snapshot highlights, in this document
const highlightedIds = (doc: RemoteSnapshotDocument) => {
  const elements = markedElements(doc)

  return Object.entries(doc.elements).filter(([, { highlight }]) => highlight).map(([number]) => elements[Number(number)]?.id)
}

// the state the snapshot records for the element with this `id`, in this document
const stateOfId = (doc: RemoteSnapshotDocument, id: string) => {
  const elements = markedElements(doc)
  const found = Object.entries(doc.elements).find(([number]) => elements[Number(number)]?.id === id)

  return found?.[1]
}

// each element's state, with its tag
const states = (doc: RemoteSnapshotDocument) => {
  const tags = markedTags(doc)

  return Object.entries(doc.elements).map(([id, state]) => ({ tag: tags[Number(id)], ...state }))
}

const frameDocuments = (doc: RemoteSnapshotDocument) => {
  return Object.values(doc.frames).flatMap((frame) => (frame.kind === 'document' ? [frame.document] : []))
}

const highlighted = (doc: RemoteSnapshotDocument): (RemoteSnapshotElementState & { tag: string })[] => {
  return [...states(doc).filter((state) => state.highlight), ...frameDocuments(doc).flatMap(highlighted)]
}

describe('experimental driver: command log snapshots', () => {
  beforeEach(() => {
    cy.visit(PAGE)
    cy.get('#cross').frame().find('#inner').frame().find('#child-text').should('exist')
    cy.get('#same').frame().find('#inner').frame().find('#child-text').should('exist')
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
      expect(markupOf(doc)).to.include('<template shadowrootmode="open"')
      expect(markupOf(doc)).to.include('id="in-shadow"')

      expect(states(doc)).to.deep.include({ tag: 'input', value: 'Ada Lovelace', checked: false })
      expect(states(doc)).to.deep.include({ tag: 'input', value: 'on', checked: true, highlight: true })
      expect(states(doc)).to.deep.include({ tag: 'option', selected: true })
      expect(states(doc)).to.deep.include({ tag: 'textarea', value: 'notes' })
      expect(states(doc).find((state) => state.scroll)?.scroll).to.deep.eq([0, 120])
      expect(states(doc).find((state) => state.css?.includes('rgb(255, 165, 0)')), 'a rule added with insertRule').to.exist
      expect(doc.adoptedSheets).to.deep.include({ host: -1, css: ['#adopted { color: rgb(128, 0, 128); }'] })

      const [cross] = frameDocuments(doc)

      expect(cross.baseUri).to.eq('http://www.foobar.com:3500/fixtures/remote-snapshot-child.html?nest=1')
      expect(states(cross)).to.deep.include({ tag: 'input', value: 'on', checked: true })

      const [inner] = frameDocuments(cross)

      expect(inner.baseUri).to.eq('http://localhost:3500/fixtures/remote-snapshot-child.html')
      expect(states(inner)).to.deep.include({ tag: 'input', value: 'on', checked: true })

      expect(highlighted(doc)).to.have.length(1)

      const canvas = states(doc).find((state) => state.tag === 'canvas')

      expect(canvas?.canvasEncoding, 'the snapshot holds no encoding index').to.be.undefined

      // loaded the way the runner's snapshot frame loads it
      const frame = document.createElement('iframe')

      frame.setAttribute('sandbox', 'allow-same-origin')
      document.body.appendChild(frame)

      const img = frame.contentDocument!.createElement('img')

      img.src = new URL(`/__cypress/remote-snapshots/images/${canvas?.canvasImage}`, window.location.origin).href
      frame.contentDocument!.body.appendChild(img)

      // WebKit fires no load event in a frame without scripts
      return img.decode().then(() => [img.naturalWidth, img.naturalHeight], () => {
        throw new Error('the canvas image did not load')
      }).finally(() => frame.remove())
    }).then((size) => {
      expect(size, 'the canvas image').to.deep.eq([40, 20])
    })
  })

  it('keeps a snapshot a spec bridge already took', () => {
    const preprocessed = {
      name: 'from the spec bridge',
      body: { get: () => Cypress.$(document.createElement('body')).append('<p id="from-bridge">Hello, Ada Lovelace</p>') },
      htmlAttrs: {},
      styles: { headStyles: [], bodyStyles: [] },
    }

    cy.then(() => {
      const snapshot = cy.createSnapshot(preprocessed.name, null, preprocessed)

      expect(snapshot).not.to.have.property('remote')
      expect(snapshot.body.get().find('#from-bridge').text()).to.eq('Hello, Ada Lovelace')
    })
  })

  it('highlights a subject in a cross-origin frame', () => {
    cy.get('#cross').frame().find('#inner').frame().find('#child-check').then((subject) => takeSnapshot(subject)).then(fetchSnapshot).then((doc) => {
      const [inner] = frameDocuments(frameDocuments(doc)[0])

      expect(states(inner).find((state) => state.highlight)).to.include({ tag: 'input' })
      expect(highlighted(doc)).to.have.length(1)
    })
  })

  it('captures a cross-origin frame inside a same-origin frame', () => {
    cy.get('#same').frame().find('#inner').frame().find('#child-check').check()

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      const same = frameDocuments(doc).find((frame) => frame.baseUri.endsWith('?nest=foobar'))
      const inner = Object.values(same!.frames)[0]

      expect(inner.kind).to.eq('document')
      expect(inner.kind === 'document' && inner.document.baseUri).to.eq('http://www.foobar.com:3500/fixtures/remote-snapshot-child.html')
      expect(inner.kind === 'document' && states(inner.document)).to.deep.include({ tag: 'input', value: 'on', checked: true })
    })
  })

  it('highlights a subject in a same-origin frame', () => {
    cy.get('#same').frame().find('#child-check').then((subject) => takeSnapshot(subject)).then(fetchSnapshot).then((doc) => {
      const same = frameDocuments(doc).find((frame) => frame.baseUri.endsWith('?nest=foobar'))

      expect(states(same!).find((state) => state.highlight)).to.include({ tag: 'input' })
      expect(highlighted(doc)).to.have.length(1)
    })
  })

  it('highlights a subject in a shadow root', () => {
    cy.get('#in-shadow', { includeShadowDom: true }).then((subject) => takeSnapshot(subject)).then(fetchSnapshot).then((doc) => {
      expect(highlighted(doc)).to.deep.eq([{ tag: 'span', highlight: true }])
    })
  })

  it('highlights the subject a traversal query and its assertion logged', () => {
    const logs: Record<string, Cypress.Log> = {}

    cy.on('log:added', (attrs, log) => {
      logs[attrs.name] = log
    })

    cy.get('#open-host').shadow().find('#in-shadow').should('have.text', 'open shadow').then(() => {
      return Promise.all([logs.find, logs.assert].map((log) => idOf(cy.createSnapshot('snapshot', undefined, undefined, log))))
    }).then((ids) => Promise.all(ids.map(fetchSnapshot))).then((docs) => {
      docs.forEach((doc) => expect(highlighted(doc)).to.deep.eq([{ tag: 'span', highlight: true }]))
    })
  })

  it('highlights the subject of an assertion that retried', () => {
    let assertLog: Cypress.Log | undefined

    cy.on('log:added', (attrs, log) => {
      if (attrs.name === 'assert') {
        assertLog = log
      }
    })

    cy.get('body').invoke('setAttribute', 'onclick', `document.body.removeAttribute('onclick'); setTimeout(() => document.getElementById('open-host').shadowRoot.getElementById('in-shadow').classList.add('later'), 300)`)
    cy.get('body').trigger('click', { force: true })
    cy.get('#open-host').shadow().find('#in-shadow').should('have.class', 'later').then(() => {
      return idOf(cy.createSnapshot('snapshot', undefined, undefined, assertLog))
    }).then(fetchSnapshot).then((doc) => {
      expect(highlighted(doc)).to.deep.eq([{ tag: 'span', highlight: true }])
    })
  })

  it('highlights an action\'s subject in its snapshots before and after it acts', () => {
    const logs: Record<string, Cypress.Log> = {}

    cy.on('log:added', (attrs, log) => {
      logs[attrs.name] = log
    })

    cy.get('#text').type('Grace Hopper')
    cy.get('#check').click()
    cy.get('#cross').frame().find('#child-check').check()
    cy.then(() => {
      return Promise.all(['type', 'click', 'check'].map((name) => {
        const snapshots = logs[name].get('snapshots') ?? []

        return Promise.all(snapshots.map((snapshot) => idOf(snapshot).then(fetchSnapshot).then((doc) => `${name} ${snapshot.name}: ${highlighted(doc).map((state) => state.tag)}`)))
      }))
    }).then((highlights) => {
      expect(highlights).to.deep.eq([
        ['type before: input', 'type after: input'],
        ['click before: input', 'click after: input'],
        ['check before: input', 'check after: input'],
      ])
    })
  })

  it('highlights the subject of each of two snapshots taken at once', () => {
    cy.get('#cross').frame().find('#child-check').then((subject) => {
      return Promise.all([takeSnapshot(subject), takeSnapshot(subject)])
    }).then((ids) => Promise.all(ids.map(fetchSnapshot))).then((docs) => {
      expect(docs.map((doc) => highlighted(doc).length)).to.deep.eq([1, 1])
    })
  })

  it('leaves out a file input\'s value, which the runner can\'t restore', () => {
    cy.get('#file').selectFile({ contents: Cypress.Buffer.from('Ada Lovelace'), fileName: 'notes.txt' })

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      const fileInput = states(doc).find((state) => state.tag === 'input' && state.checked === false && state.value === undefined)

      expect(fileInput, 'the file input').to.exist
      expect(states(doc).map((state) => state.value)).not.to.include('C:\\fakepath\\notes.txt')
    })
  })

  it('captures the page before the next command changes it', () => {
    let id: PromiseLike<string>

    cy.then(() => {
      id = takeSnapshot()
    })

    cy.get('#text').type('typed after the snapshot')

    cy.then(() => id).then(fetchSnapshot).then((doc) => {
      expect(states(doc).filter((state) => state.value === 'typed after the snapshot')).to.be.empty
    })

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(stateOfId(doc, 'text')?.value).to.eq('typed after the snapshot')
    })
  })

  it('gives an unchanged page the same snapshot each time', () => {
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((first) => {
      cy.then(() => takeSnapshot()).then(fetchSnapshot).then((second) => {
        expect(second.markup, 'the markup the first snapshot sent').to.eq(first.markup)
        expect(second.changes).to.be.empty
      })
    })
  })

  it('sends what changed since the markup instead of the markup again', () => {
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((first) => {
      runInAut(`document.getElementById('static').setAttribute('data-state', 'changed')`)

      cy.then(() => takeSnapshot()).then(fetchSnapshot).then((second) => {
        expect(second.markup).to.eq(first.markup)
        expect(second.changes?.map(({ html }) => html), 'only attributes changed').to.deep.eq([undefined, undefined])
        expect(markupOf(second)).to.include('data-state="changed"')
      })
    })
  })

  it('sends only changes after an element is added to the page and removed again', () => {
    cy.then(() => takeSnapshot())
    runInAut(`const probe = document.documentElement.appendChild(document.createElement('fieldset')); probe.remove(); document.getElementById('static').setAttribute('data-state', 'changed')`)

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(doc.changes?.map(({ html }) => html), 'only attributes changed').to.deep.eq([undefined, undefined])
      expect(markupOf(doc)).not.to.include('fieldset')
    })
  })

  it('sends the markup again once what changed passes a tenth of it', () => {
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((first) => {
      runInAut(`document.getElementById('static').textContent = 'Ada Lovelace '.repeat(2000)`)

      cy.then(() => takeSnapshot()).then(fetchSnapshot).then((second) => {
        expect(second.markup).not.to.eq(first.markup)
        expect(second.changes).to.be.empty
        expect(second.html).to.include('Ada Lovelace Ada Lovelace')
      })
    })
  })

  it('sends what changed in a same-origin frame since its markup', () => {
    cy.then(() => takeSnapshot())
    runInAut(`document.getElementById('same').contentDocument.body.setAttribute('data-state', 'saved')`)

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      const frame = frameDocuments(doc).find((frameDoc) => frameDoc.baseUri.includes('nest=foobar'))!

      expect(frame.changes, 'what changed in the frame').not.to.be.empty
      expect(markupOf(frame)).to.include('data-state="saved"')
    })
  })

  // the page's MutationObserver doesn't see a subtree while it's out of the page
  it('restores state to the right elements after a subtree is reordered while out of the page', () => {
    runInAut(`document.body.insertAdjacentHTML('beforeend', '<div id="rows"><input id="first-row"><input id="second-row"></div>')`)
    cy.get('#first-row').type('Ada')
    cy.get('#second-row').type('Grace')
    cy.then(() => takeSnapshot())
    runInAut(`const rows = document.getElementById('rows'); rows.remove(); setTimeout(() => { rows.prepend(rows.querySelector('#second-row')); document.body.append(rows) }, 50)`)
    cy.get('#rows input').first().should('have.id', 'second-row')

    cy.get('#first-row').then((subject) => takeSnapshot(subject)).then(fetchSnapshot).then((doc) => {
      expect(stateOfId(doc, 'first-row')?.value).to.eq('Ada')
      expect(stateOfId(doc, 'second-row')?.value).to.eq('Grace')
      expect(highlightedIds(doc)).to.deep.eq(['first-row'])
    })
  })

  it('captures a field in a shadow root that is typed in or set by the app', () => {
    runInAut(`document.getElementById('open-host').shadowRoot.innerHTML += '<input id="shadow-given"><input id="shadow-family">'`)
    cy.then(() => takeSnapshot())
    cy.get('#open-host').shadow().find('#shadow-given').type('Ada')
    runInAut(`document.getElementById('open-host').shadowRoot.getElementById('shadow-family').value = 'Lovelace'`)

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(doc.changes, 'what changed, rather than a copy').to.exist
      expect(stateOfId(doc, 'shadow-given')?.value).to.eq('Ada')
      expect(stateOfId(doc, 'shadow-family')?.value).to.eq('Lovelace')
    })
  })

  it('captures fields a method the test invokes changes', () => {
    runInAut(`document.body.insertAdjacentHTML('beforeend', '<form id="profile"><input id="age" type="number" value="36"><textarea id="bio">Lovelace</textarea><input id="nickname" value="Ada"></form>')`)
    cy.then(() => takeSnapshot())
    cy.get('#age').invoke('stepUp', 2)
    cy.get('#bio').invoke('setRangeText', 'Ada ', 0, 0)

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(stateOfId(doc, 'age')?.value).to.eq('38')
      expect(stateOfId(doc, 'bio')?.value).to.eq('Ada Lovelace')
    })

    cy.get('#nickname').clear()
    cy.get('#nickname').type('Countess')
    cy.get('#profile').invoke('reset')

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(stateOfId(doc, 'nickname'), 'back to its markup').to.be.undefined
      expect(stateOfId(doc, 'age')).to.be.undefined
    })
  })

  it('captures a field typed in after the page rewrites itself with document.write', () => {
    cy.then(() => takeSnapshot())
    runInAut(`setTimeout(() => { document.open(); document.write('<!DOCTYPE html><html><body><input id="rewritten"></body></html>'); document.close() })`)
    cy.get('#rewritten')
    cy.then(() => takeSnapshot())
    cy.get('#rewritten').type('Grace Hopper')

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(stateOfId(doc, 'rewritten')?.value).to.eq('Grace Hopper')
    })
  })

  it('keeps a password out of the snapshot when the app sets it as an attribute later', () => {
    runInAut(`document.body.insertAdjacentHTML('beforeend', '<input type="password" id="later-password">')`)
    cy.then(() => takeSnapshot())
    runInAut(`document.getElementById('later-password').setAttribute('value', 'Babbage-Engine-1837')`)

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(JSON.stringify(doc)).not.to.include('Babbage-Engine')
      expect(doc.changes, 'what changed, rather than a copy').to.exist
      expect(markupOf(doc)).to.include('id="later-password"')
      expect(stateOfId(doc, 'later-password')?.value, 'as many characters as the attribute set').to.eq('*'.repeat('Babbage-Engine-1837'.length))
    })
  })

  it('keeps a password out of the snapshot when the app adds it to a template\'s content later', () => {
    runInAut(`document.body.insertAdjacentHTML('beforeend', '<template id="sign-in"><p>Sign in</p></template>')`)
    cy.then(() => takeSnapshot())
    // built in the page, so the handler's own markup doesn't carry it
    runInAut(`document.getElementById('sign-in').content.append(Object.assign(document.createElement('input'), { type: 'password', id: 'template-password' })); document.getElementById('sign-in').content.lastChild.setAttribute('value', ['Jacquard', 'Loom', '1804'].join('-'))`)

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(doc.changes, 'what changed, rather than a copy').to.exist
      expect(markupOf(doc)).to.include('id="template-password"')
      expect(JSON.stringify(doc)).not.to.include('Jacquard-Loom')
    })
  })

  it('captures a value the app sets without an input event', () => {
    cy.then(() => takeSnapshot())
    runInAut(`document.getElementById('text').value = 'set by the app'`)

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(states(doc)).to.deep.include({ tag: 'input', value: 'set by the app', checked: false })
    })
  })

  it('captures values the app sets as numbers or dates, by stepping or replacing a range, or through the options collection', () => {
    runInAut(`document.body.insertAdjacentHTML('beforeend', '<input id="quantity" type="number" value="1"><input id="due" type="date"><textarea id="notes">Lovelace</textarea><select id="plan"><option>Starter</option><option>Team</option></select>')`)
    cy.then(() => takeSnapshot())
    runInAut(`document.getElementById('quantity').valueAsNumber = 40; document.getElementById('quantity').stepUp(2); document.getElementById('due').valueAsDate = new Date(Date.UTC(2026, 0, 2)); document.getElementById('notes').setRangeText('Ada ', 0, 0); document.getElementById('plan').options.selectedIndex = 1`)
    cy.get('#plan').should('have.value', 'Team')

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(states(doc).map(({ value }) => value)).to.include.members(['42', '2026-01-02', 'Ada Lovelace'])

      const parsed = rebuilt(doc)
      const selectedInPlan = Object.entries(doc.elements).filter(([, { selected }]) => selected).map(([number]) => resolveRemoteSnapshotPath(parsed, doc.locate![Number(number)])).filter((el) => el?.parentNode === parsed.getElementById('plan'))

      expect(selectedInPlan.map((el) => el?.textContent)).to.deep.eq(['Team'])
    })
  })

  it('captures a radio that checking another in its group unchecked', () => {
    runInAut(`document.body.insertAdjacentHTML('beforeend', '<input type="radio" name="pet" value="cat" id="cat" checked><input type="radio" name="pet" value="dog" id="dog">')`)
    cy.then(() => takeSnapshot())
    cy.get('#dog').check()

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(states(doc)).to.deep.include({ tag: 'input', value: 'cat', checked: false })
      expect(states(doc)).to.deep.include({ tag: 'input', value: 'dog', checked: true })
    })
  })

  it('copies a page whose markup the parser would rearrange, and still highlights in it', () => {
    cy.then(() => takeSnapshot())
    runInAut(`const table = document.createElement('table'); table.id = 'built'; table.appendChild(document.createElement('tr')).appendChild(document.createElement('td')).textContent = 'Customer 42'; document.body.appendChild(table)`)

    cy.get('#built td').then((subject) => takeSnapshot(subject)).then(fetchSnapshot).then((doc) => {
      expect(doc.changes, 'a copy, not changes').to.be.undefined
      expect(markupOf(doc)).to.include('Customer 42')
      expect(highlighted(doc).map(({ tag }) => tag)).to.deep.eq(['td'])
    })
  })

  it('captures an attribute changed since the last snapshot', () => {
    cy.then(() => takeSnapshot())
    runInAut(`document.getElementById('text').setAttribute('data-state', 'changed')`)

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(markupOf(doc)).to.include('data-state="changed"')
    })
  })

  it('captures an element added with a shadow root it got before it was added', () => {
    cy.then(() => takeSnapshot())
    runInAut(`const host = document.createElement('div'); host.attachShadow({ mode: 'open' }).innerHTML = '<span>added with its shadow root</span>'; document.body.appendChild(host)`)

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(markupOf(doc)).to.include('added with its shadow root')
    })
  })

  it('captures content added to a shadow root attached since the last snapshot', () => {
    runInAut(`document.addEventListener('keydown', () => { document.getElementById('scroller').attachShadow({ mode: 'open' }).innerHTML = '<span>attached later</span>' }, { once: true })`)
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(markupOf(doc)).not.to.include('attached later')
    })

    cy.get('body').trigger('keydown')
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(markupOf(doc)).to.include('attached later')
    })
  })

  it('captures a change inside a template since the last snapshot', () => {
    runInAut(`document.body.insertAdjacentHTML('beforeend', '<template id="tpl"><span>before</span></template>'); document.addEventListener('keydown', () => { document.getElementById('tpl').content.firstChild.textContent = 'after' }, { once: true })`)
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(markupOf(doc)).to.include('<span>before</span>')
    })

    cy.get('body').trigger('keydown')
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(markupOf(doc)).to.include('<span>after</span>')
    })
  })

  it('captures a change inside a template nested in a template since the last snapshot', () => {
    runInAut(`document.body.insertAdjacentHTML('beforeend', '<template id="outer"><template id="inner"><span>before</span></template></template>'); document.addEventListener('keydown', () => { document.getElementById('outer').content.querySelector('template').content.firstChild.textContent = 'after' }, { once: true })`)
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(markupOf(doc)).to.include('<span>before</span>')
    })

    cy.get('body').trigger('keydown')
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(markupOf(doc)).to.include('<span>after</span>')
    })
  })

  it('captures a change inside a template in a page it copies', () => {
    // the page changes the template on a timer, so nothing else changes between the snapshots
    runInAut(`const table = document.createElement('table'); table.appendChild(document.createElement('tr')); document.body.appendChild(table); document.body.insertAdjacentHTML('beforeend', '<template id="copied-tpl"><span>before</span></template>'); setTimeout(() => { document.getElementById('copied-tpl').content.firstChild.textContent = 'after' }, 1000)`)
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(doc.changes, 'a copy').to.be.undefined
      expect(markupOf(doc)).to.include('<span>before</span>')
    })

    // a signal on the page to wait for would itself be a change, which refreshes the copy
    // eslint-disable-next-line cypress/no-unnecessary-waiting
    cy.wait(1500)
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(markupOf(doc)).to.include('<span>after</span>')
    })
  })

  it('leaves out a closed shadow root, even one marked serializable', () => {
    runInAut(`document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'closed', serializable: true }).innerHTML = '<span>closed content</span>'`)

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(markupOf(doc)).not.to.include('closed content')
    })
  })

  it('captures an element in a shadow root the page scrolled since the last snapshot', () => {
    runInAut(`const box = document.createElement('div'); box.id = 'shadow-scroller'; box.style.cssText = 'height: 50px; overflow: auto'; box.innerHTML = '<div style="height: 500px">tall</div>'; document.getElementById('open-host').shadowRoot.appendChild(box)`)
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(states(doc).find((state) => state.scroll)).to.be.undefined
    })

    runInAut(`const box = document.getElementById('open-host').shadowRoot.getElementById('shadow-scroller'); box.addEventListener('scroll', () => document.body.setAttribute('data-scrolled', box.scrollTop), { once: true }); box.scrollTop = 120`)
    cy.get('body').should('have.attr', 'data-scrolled', '120')

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(states(doc).find((state) => state.scroll)?.scroll).to.deep.eq([0, 120])
    })
  })

  it('captures an element scrolled since the last snapshot, and scrolled back', () => {
    cy.get('#scroller').scrollTo(0, 120)
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(states(doc).find((state) => state.scroll)?.scroll).to.deep.eq([0, 120])
    })

    cy.get('#scroller').scrollTo(0, 0)
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      expect(states(doc).find((state) => state.scroll)).to.be.undefined
    })
  })

  it('captures the containers an action scrolled its subject into view in', () => {
    runInAut(`document.getElementById('scroller').insertAdjacentHTML('beforeend', '<button id="deep">deep</button>')`)
    cy.then(() => takeSnapshot())
    cy.get('#deep').click()

    cy.get('#deep').then((subject) => takeSnapshot(subject)).then(fetchSnapshot).then((doc) => {
      expect(states(doc).find((state) => state.scroll)?.scroll?.[1]).to.be.greaterThan(0)
    })
  })

  it('captures the page before test isolation blanks it', () => {
    cy.get('#text').then((subject) => {
      const id = takeSnapshot(subject)

      // what test isolation does between tests, right after a failing command's snapshots
      const loaded = new Cypress.Promise((resolve) => {
        window.top!.document.querySelector('.aut-iframe')!.addEventListener('load', resolve, { once: true })
      })

      Cypress.action('cy:url:changed', '')

      return Cypress.Promise.all([loaded, Cypress.action('cy:visit:blank', { testIsolation: true })]).then(() => id)
    }).then(fetchSnapshot).then((doc) => {
      expect(doc.baseUri).to.eq(`http://localhost:3500${PAGE}`)
      expect(highlightedIds(doc)).to.deep.eq(['text'])
      expect(states(doc).find((state) => state.tag === 'canvas')?.canvasImage, 'the canvas, collected before the page was blanked').to.be.a('string')
    })
  })

  it('keeps a snapshot\'s canvas when the next command reloads the page', () => {
    cy.then(() => {
      const id = takeSnapshot()

      cy.reload()

      return id
    }).then(fetchSnapshot).then((doc) => {
      expect(states(doc).find((state) => state.tag === 'canvas')?.canvasImage).to.be.a('string')
    })
  })

  it('keeps a snapshot\'s canvas when the next command visits another page', () => {
    cy.visit('/fixtures/generic.html', {
      onLoad (win) {
        const canvas = win.document.createElement('canvas')

        canvas.width = 1200
        canvas.height = 1200
        win.document.body.appendChild(canvas)
        const ctx = canvas.getContext('2d')!
        const image = ctx.createImageData(1200, 1200)
        const pixels = new Uint32Array(image.data.buffer)

        // noise, so encoding the canvas takes longer than starting the visit
        for (let i = 0; i < pixels.length; i++) {
          pixels[i] = (Math.random() * 0xffffffff) | 0xff000000
        }

        ctx.putImageData(image, 0, 0)
      },
    })

    cy.then(() => {
      const id = takeSnapshot()

      cy.visit(PAGE)

      return id
    }).then(fetchSnapshot).then((doc) => {
      expect(states(doc).find((state) => state.tag === 'canvas')?.canvasImage).to.be.a('string')
    })
  })

  ;['http://localhost:3500', 'http://www.foobar.com:3500'].forEach((origin) => {
    it(`refuses a snapshot and its canvas image to a page on ${origin}`, () => {
      cy.then(() => takeSnapshot()).then(async (id) => {
        const doc = await fetchSnapshot(id)
        const image = states(doc).find((state) => state.tag === 'canvas')?.canvasImage

        // puts the image in the browser's cache, which Chrome reaches from the AUT's origin too
        const res = await fetch(`/__cypress/remote-snapshots/images/${image}`)

        expect(res.status, 'runner reads the canvas image').to.eq(200)

        return [`remote-snapshots/${id}`, `remote-snapshots/images/${image}`]
      }).each((route: string) => {
        cy.visit(`${origin}/fixtures/remote-snapshot-reader.html?route=${encodeURIComponent(route)}`)
        cy.get('#status').should('have.text', '403')
      })
    })
  })
})

describe('experimental driver: command log snapshots of a form', () => {
  beforeEach(() => {
    cy.visit('/fixtures/remote-snapshot-form.html')
  })

  it('keeps a password\'s characters out of the snapshot', () => {
    cy.get('#password').type('correct horse battery staple')
    cy.get('#password').should('have.value', 'correct horse battery staple')

    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      // #password and #remembered, in document order
      const [typed, remembered] = states(doc).filter((state) => state.tag === 'input' && state.value?.startsWith('*'))

      expect(typed.value, 'the typed password').to.eq('****************************')
      expect(remembered.value, 'the password set by its value attribute').to.eq('**********************')
      expect(JSON.stringify(doc)).not.to.include('correct horse')
      expect(JSON.stringify(doc)).not.to.include('Analytical-Engine')
      expect(JSON.stringify(doc), 'a password in a template').not.to.include('Difference-Engine')
    })
  })

  it('resolves a linked stylesheet\'s URLs against the stylesheet', () => {
    cy.then(() => takeSnapshot()).then(fetchSnapshot).then((doc) => {
      const css = states(doc).find((state) => state.tag === 'link')?.css

      expect(css).to.include('@import url("http://localhost:3500/fixtures/nested/remote-snapshot-print.css") print;')
      expect(css).to.include('url("http://localhost:3500/fixtures/nested/images/banner.png")')
      expect(css, 'a fragment names an element of the page').to.include('url("#blur")')
    })
  })
})
