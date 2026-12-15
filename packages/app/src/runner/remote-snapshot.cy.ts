import type { RemoteSnapshotDocument } from '@packages/types'
import { findHighlighted, findHighlightedDocument, renderRemoteSnapshot } from './remote-snapshot'

const HIGHLIGHT_ATTR = 'data-cypress-el'

// what the experimental driver captured from packages/driver/cypress/fixtures/remote-snapshot.html
// after typing, checking, selecting and scrolling, with #check as the subject, as the runner reads it
const loadSnapshot = (): Cypress.Chainable<RemoteSnapshotDocument> => cy.fixture('remote-snapshot.json')

// the PNG of the fixture's canvas, which the page fills red
const CANVAS_IMAGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAYAAAD/Rn+7AAAAPklEQVR4AezSsQkAAAgDweD+O8chvknxgmVAzlyTLu9lfDyQPkhBBakAzdtBBakAzdtBBakAzdtBBakAzT8AAAD//xZPgoAAAAAGSURBVAMAkO5P2SCwTtoAAAAASUVORK5CYII='

const drawImage = (img: HTMLImageElement, id: string) => {
  img.src = id === '9b2e6c1a-4f3d-4e8b-a5c7-1d0f2b3e4a56' ? CANVAS_IMAGE : 'about:blank'
}

const render = (snapshot: RemoteSnapshotDocument) => {
  const frame = document.createElement('iframe')

  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.style.cssText = 'width: 800px; height: 600px'
  document.body.appendChild(frame)
  renderRemoteSnapshot(frame.contentDocument!, snapshot, HIGHLIGHT_ATTR, drawImage)

  return frame.contentDocument!
}

const colorOf = (el: Element | null | undefined) => (el ? el.ownerDocument.defaultView!.getComputedStyle(el).color : 'missing')

const frameDocument = (doc: Document | null | undefined, selector: string) => doc?.querySelector<HTMLIFrameElement>(selector)?.contentDocument

// moves the highlight from #check to the element at `position` in #cross, frame 22
const highlightInCrossFrame = (snapshot: RemoteSnapshotDocument, position: number): RemoteSnapshotDocument => {
  const frame = snapshot.frames[22]

  if (frame.kind !== 'document') {
    throw new Error(`expected #cross to be captured, got ${frame.kind}`)
  }

  const { elements } = frame.document

  return {
    ...snapshot,
    elements: { ...snapshot.elements, 11: Cypress._.omit(snapshot.elements[11], 'highlight') },
    frames: { ...snapshot.frames, 22: { ...frame, document: { ...frame.document, elements: { ...elements, [position]: { ...elements[position], highlight: true } } } } },
  }
}

describe('renderRemoteSnapshot', () => {
  afterEach(() => {
    document.querySelectorAll('iframe').forEach((frame) => frame.remove())
  })

  it('restores form state, styles, shadow roots and the highlighted subject', () => {
    loadSnapshot().then((snapshot) => {
      const doc = render(snapshot)

      expect(doc.compatMode).to.eq('CSS1Compat')
      expect(doc.querySelector<HTMLInputElement>('#text')!.value).to.eq('Ada Lovelace')
      expect(doc.querySelector<HTMLInputElement>('#check')!.checked).to.be.true
      expect(doc.querySelector<HTMLSelectElement>('#sel')!.value).to.eq('b')
      expect(doc.querySelector<HTMLTextAreaElement>('#area')!.value).to.eq('notes')
      expect(doc.querySelector('#scroller')!.scrollTop).to.eq(120)

      expect(colorOf(doc.querySelector('#static'))).to.eq('rgb(255, 0, 0)')
      expect(colorOf(doc.querySelector('#cssom')), 'a rule added with insertRule').to.eq('rgb(255, 165, 0)')
      expect(colorOf(doc.querySelector('#adopted')), 'an adopted sheet').to.eq('rgb(128, 0, 128)')
      expect(colorOf(doc.querySelector('#open-host')?.shadowRoot?.querySelector('#in-shadow')), 'a shadow root').to.eq('rgb(0, 128, 128)')

      expect(Array.from(doc.querySelectorAll(`[${HIGHLIGHT_ATTR}]`), (el) => el.id)).to.deep.eq(['check'])
      expect(doc.querySelector('base')!.href).to.eq('http://localhost:3500/fixtures/remote-snapshot.html')
    })
  })

  it('finds a highlighted subject inside a shadow root', () => {
    loadSnapshot().then((snapshot) => {
      // position 18 is #in-shadow, inside #open-host's shadow root
      const doc = render({ ...snapshot, elements: { ...snapshot.elements, 11: Cypress._.omit(snapshot.elements[11], 'highlight'), 18: { highlight: true } } })

      expect(doc.querySelector(`[${HIGHLIGHT_ATTR}]`)).to.be.null
      expect(findHighlighted(doc, HIGHLIGHT_ATTR).map((el) => el.id)).to.deep.eq(['in-shadow'])
    })
  })

  it('finds the frame document that holds the highlighted subject', () => {
    loadSnapshot().then((snapshot) => {
      // position 5 of #cross is #child-check
      const doc = render(highlightInCrossFrame(snapshot, 5))
      const crossDoc = frameDocument(doc, '#cross')

      expect(findHighlightedDocument(doc, HIGHLIGHT_ATTR)).to.eq(crossDoc)
      expect(findHighlighted(crossDoc!, HIGHLIGHT_ATTR).map((el) => el.id)).to.deep.eq(['child-check'])
    })
  })

  it('finds a highlighted body from the body itself', () => {
    loadSnapshot().then((snapshot) => {
      // position 3 of #cross is its body
      const crossDoc = frameDocument(render(highlightInCrossFrame(snapshot, 3)), '#cross')!

      expect(findHighlighted(crossDoc.body, HIGHLIGHT_ATTR)).to.deep.eq([crossDoc.body])
    })
  })

  it('shows a canvas as its stored image', () => {
    loadSnapshot().then((snapshot) => {
      const doc = render(snapshot)
      const img = doc.querySelector<HTMLImageElement>('#canvas')!

      expect(img.localName).to.eq('img')
      expect(img.src).to.eq(CANVAS_IMAGE)

      cy.wrap(null).should(() => {
        expect(img.complete).to.be.true
        expect(img.getBoundingClientRect()).to.include({ width: 40, height: 20 })

        const probe = document.createElement('canvas').getContext('2d')!

        probe.drawImage(img, 0, 0)
        // the page fills the canvas red
        expect(Array.from(probe.getImageData(5, 5, 1, 1).data)).to.deep.eq([255, 0, 0, 255])
      })
    })
  })

  it('draws cross-origin frames from the snapshot instead of loading them', () => {
    loadSnapshot().then((snapshot) => {
      const doc = render(snapshot)
      const cross = frameDocument(doc, '#cross')
      const inner = frameDocument(cross, '#inner')

      expect(doc.querySelector('#cross')!.hasAttribute('src')).to.be.false
      expect(colorOf(cross?.querySelector('#child-text'))).to.eq('rgb(0, 0, 255)')
      expect(cross?.querySelector<HTMLInputElement>('#child-check')?.checked).to.be.true
      expect(inner?.querySelector<HTMLInputElement>('#child-check')?.checked).to.be.true
    })
  })

  it('says why a frame is missing', () => {
    loadSnapshot().then((snapshot) => {
      const position = Number(Object.keys(snapshot.frames)[0])
      const doc = render({ ...snapshot, frames: { [position]: { kind: 'missing', reason: 'its document is not loaded' } } })

      expect(frameDocument(doc, '#cross')?.body.textContent).to.eq('This frame wasn\'t captured: its document is not loaded')
    })
  })

  // a table a script built without a <tbody>, which parsing its markup adds
  it('restores state to the right elements when parsing adds elements the page did not have', () => {
    const doc = render({
      html: '<!DOCTYPE html><html><head></head><body><table><tr><td><input id="first" data-cypress-snapshot-id="6"></td></tr></table><input id="second" data-cypress-snapshot-id="7"></body></html>',
      baseUri: 'http://localhost:3500/fixtures/remote-snapshot.html',
      scroll: { x: 0, y: 0 },
      elements: { 6: { value: 'Ada Lovelace' }, 7: { value: 'Grace Hopper', highlight: true } },
      adoptedSheets: [],
      frames: {},
    })

    expect(doc.querySelector('tbody'), 'the parser added a tbody').to.exist
    expect(doc.querySelector<HTMLInputElement>('#first')!.value).to.eq('Ada Lovelace')
    expect(doc.querySelector<HTMLInputElement>('#second')!.value).to.eq('Grace Hopper')
    expect(Array.from(doc.querySelectorAll(`[${HIGHLIGHT_ATTR}]`), (el) => el.id)).to.deep.eq(['second'])
  })

  it('applies what changed since the markup, and restores state by path', () => {
    const doc = render({
      html: '<!DOCTYPE html><html><head></head><body><p id="status">idle</p><div id="host"><template shadowrootmode="open"><input id="inner"></template></div><ul><li>Ada</li><li>Grace</li></ul></body></html>',
      baseUri: 'http://localhost:3500/fixtures/customers.html',
      scroll: { x: 0, y: 0 },
      changes: [
        { path: [0, 1, 0], html: 'saved Grace' },
        { path: [0, 1, 2, 1], attributes: [['class', 'done']] },
        { path: [0, 1, 1, 'shadow'], html: '<input id="inner"><span id="added">added in the shadow root</span>' },
      ],
      locate: [[0, 1, 2, 1], [0, 1, 1, 'shadow', 0]],
      elements: { 0: { highlight: true }, 1: { value: 'Grace Hopper', checked: false } },
      adoptedSheets: [],
      frames: {},
    })

    expect(doc.querySelector('#status')!.textContent).to.eq('saved Grace')
    expect(doc.querySelector('li.done')!.textContent).to.eq('Grace')
    expect(findHighlighted(doc, HIGHLIGHT_ATTR).map((el) => el.textContent)).to.deep.eq(['Grace'])

    const shadowRoot = doc.querySelector('#host')!.shadowRoot!

    expect(shadowRoot.querySelector('#added')!.textContent).to.eq('added in the shadow root')
    expect(shadowRoot.querySelector<HTMLInputElement>('#inner')!.value).to.eq('Grace Hopper')
  })

  it('removes the attributes an element no longer has, and replaces a template\'s content', () => {
    const doc = render({
      html: '<!DOCTYPE html><html><head></head><body><p id="status" class="busy" title="Saving Ada Lovelace">saving</p><template id="row"><span>Ada</span></template></body></html>',
      baseUri: 'http://localhost:3500/fixtures/customers.html',
      scroll: { x: 0, y: 0 },
      changes: [
        { path: [0, 1, 0], attributes: [['id', 'status']] },
        { path: [0, 1, 1], html: '<span>Grace</span>' },
      ],
      locate: [],
      elements: {},
      adoptedSheets: [],
      frames: {},
    })
    const template = doc.querySelector<HTMLTemplateElement>('#row')!

    expect(Array.from(doc.querySelector('#status')!.attributes, ({ name }) => name)).to.deep.eq(['id'])
    expect(template.content.textContent).to.eq('Grace')
    expect(template.childElementCount).to.eq(0)
  })

  it('applies each change to the page as the changes before it left it', () => {
    const doc = render({
      html: '<!DOCTYPE html><html><head></head><body><ul id="customers"><li>Ada</li></ul></body></html>',
      baseUri: 'http://localhost:3500/fixtures/customers.html',
      scroll: { x: 0, y: 0 },
      changes: [
        { path: [0, 1, 0], html: '<li>Ada</li><li>Grace</li>' },
        { path: [0, 1, 0, 1], attributes: [['class', 'done']] },
      ],
      locate: [[0, 1, 0, 1]],
      elements: { 0: { highlight: true } },
      adoptedSheets: [],
      frames: {},
    })

    expect(doc.querySelector('li.done')!.textContent).to.eq('Grace')
    expect(findHighlighted(doc, HIGHLIGHT_ATTR).map((el) => el.textContent)).to.deep.eq(['Grace'])
  })

  it('says so when what changed does not fit the markup', () => {
    const doc = render({
      html: '<!DOCTYPE html><html><head></head><body><p>idle</p></body></html>',
      baseUri: 'http://localhost:3500/fixtures/customers.html',
      scroll: { x: 0, y: 0 },
      changes: [{ path: [0, 1, 4], html: 'saved' }],
      locate: [],
      elements: {},
      adoptedSheets: [],
      frames: {},
    })

    expect(doc.body.textContent).to.include('couldn\'t be rebuilt')
  })

  it('stays on the snapshot of a page with a meta refresh', () => {
    const doc = render({
      html: `<!DOCTYPE html><html><head><meta http-equiv="Refresh" content="0; url=${window.location.origin}/"></head><body><p id="greeting">Hello, Ada Lovelace</p></body></html>`,
      baseUri: 'http://localhost:3500/fixtures/remote-snapshot.html',
      scroll: { x: 0, y: 0 },
      elements: {},
      adoptedSheets: [],
      frames: {},
    })
    const frame = Array.from(document.querySelectorAll('iframe')).find((iframe) => iframe.contentDocument === doc)

    // a 0-second refresh would have navigated by then
    return new Promise((resolve) => setTimeout(resolve, 500)).then(() => {
      expect(frame?.contentDocument?.querySelector('#greeting')?.textContent).to.eq('Hello, Ada Lovelace')
    })
  })

  // the page's own frame is sandboxed without allow-same-origin, which would keep the runner out of it
  it('draws a frame the page sandboxed, still without running its scripts', () => {
    const src = 'http://www.foobar.com:3500/fixtures/remote-snapshot-child.html'
    const onerror = 'document.body.dataset.ran = "true"'
    const doc = render({
      html: `<!DOCTYPE html><html><head></head><body><iframe id="sandboxed" sandbox="allow-scripts" src="${src}" data-cypress-snapshot-id="3"></iframe></body></html>`,
      baseUri: 'http://localhost:3500/fixtures/remote-snapshot.html',
      scroll: { x: 0, y: 0 },
      elements: {},
      adoptedSheets: [],
      frames: {
        3: {
          kind: 'document',
          document: {
            html: `<!DOCTYPE html><html><head></head><body><p id="inside">Hello, Ada Lovelace</p><img src="x" onerror='${onerror}'></body></html>`,
            baseUri: src,
            scroll: { x: 0, y: 0 },
            elements: {},
            adoptedSheets: [],
            frames: {},
          },
        },
      },
    })

    const child = frameDocument(doc, '#sandboxed')

    expect(child?.querySelector('#inside')?.textContent).to.eq('Hello, Ada Lovelace')

    return new Promise((resolve) => setTimeout(resolve, 100)).then(() => {
      expect(child?.body.dataset.ran).to.be.undefined
    })
  })

  // a form a script put inside another, whose tag parsing its markup drops
  it('restores state to the right elements when parsing drops an element the page had', () => {
    const doc = render({
      html: '<!DOCTYPE html><html><head></head><body><form id="outer"><form id="inner"><input id="given" data-cypress-snapshot-id="5"><input id="family" data-cypress-snapshot-id="6"></form></form><form id="second"><input id="title" data-cypress-snapshot-id="8"></form></body></html>',
      baseUri: 'http://localhost:3500/fixtures/remote-snapshot.html',
      scroll: { x: 0, y: 0 },
      elements: { 5: { value: 'Ada' }, 6: { value: 'Lovelace' }, 8: { value: 'Countess', highlight: true } },
      adoptedSheets: [],
      frames: {},
    })

    expect(doc.querySelector('#inner'), 'the parser dropped the inner form').to.be.null
    expect(doc.querySelector<HTMLInputElement>('#given')!.value).to.eq('Ada')
    expect(doc.querySelector<HTMLInputElement>('#family')!.value).to.eq('Lovelace')
    expect(doc.querySelector<HTMLInputElement>('#title')!.value).to.eq('Countess')
    expect(Array.from(doc.querySelectorAll(`[${HIGHLIGHT_ATTR}]`), (el) => el.id)).to.deep.eq(['title'])
  })

  it('runs none of the page\'s scripts', () => {
    loadSnapshot().then((snapshot) => {
      const doc = render({ ...snapshot, html: snapshot.html.replace('</body>', '<script>document.body.dataset.ran = "true"</script><img src="x" onerror="document.body.dataset.ran = \'true\'"></body>') })

      return new Promise((resolve) => setTimeout(resolve, 100)).then(() => {
        expect(doc.body.dataset.ran).to.be.undefined
      })
    })
  })
})
