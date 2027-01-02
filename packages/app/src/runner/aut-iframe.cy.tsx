import { AutIframe } from './aut-iframe'
import { createEventManager } from '../../cypress/component/support/ctSupport'
import { getElementDimensions } from './dimensions'
import { logger } from './logger'
import { LIVE_AUT_SNAPSHOT } from './remote-snapshot'
import type { RemoteSnapshotDocument } from '@packages/types'

describe('AutIframe', () => {
  let autIframe: AutIframe

  beforeEach(() => {
    const eventManager = createEventManager()

    autIframe = new AutIframe('Test Project', eventManager, Cypress.$)
  })

  context('._addElementBoxModelLayers', () => {
    let originalGetComputedStyle: typeof getComputedStyle
    let getComputedStyleCallCount: number

    beforeEach(() => {
      getComputedStyleCallCount = 0

      originalGetComputedStyle = window.getComputedStyle
      window.getComputedStyle = (element: Element, pseudoElement?: string | null) => {
        getComputedStyleCallCount++

        return originalGetComputedStyle.call(window, element, pseudoElement)
      }
    })

    afterEach(() => {
      window.getComputedStyle = originalGetComputedStyle
    })

    it('should not call getComputedStyle when dimensions are provided', () => {
      const testElement = document.createElement('div')

      testElement.style.width = '100px'
      testElement.style.height = '50px'
      testElement.style.padding = '10px'
      testElement.style.border = '5px solid black'
      testElement.style.margin = '15px'
      testElement.style.position = 'absolute'
      testElement.style.top = '20px'
      testElement.style.left = '30px'
      testElement.style.display = 'block'
      testElement.style.transform = 'translateX(10px)'
      testElement.style.zIndex = '100'
      document.body.appendChild(testElement)

      // Get dimensions first (this will call getComputedStyle once)
      const dimensions = getElementDimensions(testElement)

      // Verify dimensions include transform and zIndex
      expect(dimensions.transform).to.exist
      expect(dimensions.zIndex).to.exist

      // Reset the counter since getElementDimensions also calls getComputedStyle
      getComputedStyleCallCount = 0

      const $el = Cypress.$(testElement)

      // When dimensions are provided, _addElementBoxModelLayers should NOT call getComputedStyle
      const container = (autIframe as any)._addElementBoxModelLayers($el, dimensions)

      // Verify getComputedStyle was NOT called in _addElementBoxModelLayers
      // (it should use transform and zIndex from the provided dimensions)
      expect(getComputedStyleCallCount).to.equal(0, 'getComputedStyle should not be called when dimensions are provided')

      expect(container).to.not.be.undefined
      expect(container).to.not.be.null
      expect(container).to.be.instanceof(HTMLElement)
      expect(container.classList.contains('__cypress-highlight')).to.be.true
      expect(container.children.length).to.be.greaterThan(0, 'Should create at least one layer')

      const layers = Array.from(container.children) as HTMLElement[]

      layers.forEach((layer) => {
        expect(layer.style.position).to.equal('absolute')
        // Verify positions are stored in data attributes (not style properties)
        expect(layer.getAttribute('data-top')).to.exist
        expect(layer.getAttribute('data-left')).to.exist
        expect(parseFloat(layer.getAttribute('data-top')!)).to.be.a('number')
        expect(parseFloat(layer.getAttribute('data-left')!)).to.be.a('number')
        expect(layer.getAttribute('data-layer')).to.exist
        // Verify transform and zIndex were applied from dimensions
        // Note: getComputedStyle returns computed transform as a matrix, not the original CSS value
        // So we check that transform is set (not 'none') and matches the computed value from dimensions
        expect(layer.style.transform).to.equal(dimensions.transform)
        expect(layer.style.zIndex).to.equal('100')
      })

      document.body.removeChild(testElement)
    })

    it('should call getComputedStyle only once when dimensions are not provided', () => {
      const testElement = document.createElement('div')

      testElement.style.width = '100px'
      testElement.style.height = '50px'
      testElement.style.display = 'block'
      document.body.appendChild(testElement)

      getComputedStyleCallCount = 0

      const $el = Cypress.$(testElement)

      // Call without providing dimensions (will call getElementDimensions internally)
      const container = (autIframe as any)._addElementBoxModelLayers($el)

      // getElementDimensions will call getComputedStyle once and return transform/zIndex,
      // so _addElementBoxModelLayers won't need to call it again
      // We expect only 1 call total (from getElementDimensions)
      expect(getComputedStyleCallCount).to.equal(1, 'Should call getComputedStyle only once in getElementDimensions')

      expect(container).to.not.be.undefined
      expect(container).to.not.be.null
      expect(container).to.be.instanceof(HTMLElement)
      expect(container.children.length).to.be.greaterThan(0)

      document.body.removeChild(testElement)
    })
  })

  context('.create', () => {
    it('should create both aut iframe and snapshot iframe', () => {
      const result = autIframe.create()

      expect(result).to.have.property('autIframe')
      expect(result).to.have.property('autSnapshotIframes')
      expect(autIframe.$iframe).to.equal(result.autIframe)
      expect(autIframe.$snapshotIframes).to.equal(result.autSnapshotIframes)
      expect(result.autSnapshotIframes.length).to.equal(2)
      result.autSnapshotIframes.forEach((iframe) => {
        expect(iframe.is(':hidden')).to.be.true
        expect(iframe.hasClass('aut-snapshot-iframe')).to.be.true
        expect(iframe.attr('data-snapshot-index')).to.exist
      })
    })

    it('should create aut iframe with correct attributes', () => {
      const result = autIframe.create()
      const autIframeElement = result.autIframe[0] as HTMLIFrameElement

      expect(autIframeElement.id).to.equal('Your project: \'Test Project\'')
      expect(autIframeElement.title).to.equal('Your project: \'Test Project\'')
      expect(autIframeElement.className).to.equal('aut-iframe')
    })

    it('should create snapshot iframe with correct attributes', () => {
      const result = autIframe.create()

      result.autSnapshotIframes.forEach((iframe) => {
        expect(iframe[0].id).to.equal(`AUT Snapshot - ${iframe.data('snapshot-index')}: 'Test Project'`)
        expect(iframe[0].title).to.equal(`AUT Snapshot - ${iframe.data('snapshot-index')}: 'Test Project'`)
        expect(iframe[0].className).to.equal('aut-snapshot-iframe')
      })
    })

    it('verify the snapshot iframe is hidden', () => {
      const result = autIframe.create()

      result.autSnapshotIframes[0].appendTo(document.body)
      result.autIframe.appendTo(document.body)

      expect(result.autSnapshotIframes[0].is(':hidden')).to.be.true
      expect(result.autIframe.is(':hidden')).to.be.false
    })
  })

  context('.destroy', () => {
    it('should remove both aut iframe and snapshot iframe', () => {
      const result = autIframe.create()
      let autIframeRemoved = false
      const snapshotIframesRemoved = [false, false]

      // Mock remove methods
      result.autIframe.remove = () => {
        autIframeRemoved = true

        return result.autIframe
      }

      result.autSnapshotIframes.forEach((snapshotIframe, index) => {
        snapshotIframe.remove = () => {
          snapshotIframesRemoved[index] = true

          return result.autSnapshotIframes[index]
        }
      })

      autIframe.destroy()

      expect(autIframeRemoved).to.be.true
      expect(snapshotIframesRemoved.every((removed) => removed)).to.be.true
    })

    it('should throw error when destroy is called without create', () => {
      expect(() => autIframe.destroy()).to.throw('Cannot call #remove without first calling #create')
    })
  })

  context('.doesAUTMatchTopSuperDomainOrigin', () => {
    let iframe: HTMLIFrameElement

    const attachIframe = (src?: string) => {
      iframe = document.createElement('iframe')

      if (src) {
        iframe.src = src
      }

      document.body.appendChild(iframe)
      autIframe.$iframe = Cypress.$(iframe) as JQuery<HTMLIFrameElement>
    }

    beforeEach(() => {
      const eventManager = createEventManager()

      // Location is a driver internal, so it is absent from the public Cypress types
      eventManager._testingOnlySetCypress({ Location: (Cypress as any).Location })
      autIframe = new AutIframe('Test Project', eventManager, Cypress.$)
    })

    afterEach(() => {
      iframe?.remove()
    })

    it('is true when the AUT is on about:blank', () => {
      attachIframe()

      expect(autIframe.doesAUTMatchTopSuperDomainOrigin()).to.be.true
    })

    it('is true when the AUT shares a super domain origin with top', () => {
      attachIframe(window.location.href)

      expect(autIframe.doesAUTMatchTopSuperDomainOrigin()).to.be.true
    })
  })

  context('.restoreDom', () => {
    it('does not wait on a load event that cannot fire when the AUT has no src to remove', () => {
      const iframe = document.createElement('iframe')

      document.body.appendChild(iframe)

      autIframe.$iframe = Cypress.$(iframe) as JQuery<HTMLIFrameElement>
      autIframe.doesAUTMatchTopSuperDomainOrigin = () => false

      const logError = cy.stub(logger, 'logError')
      const one = cy.spy(autIframe.$iframe, 'one')

      autIframe.restoreDom({ body: { get: () => document.createElement('body') }, htmlAttrs: {} })

      expect(one).not.to.be.called
      expect(logError).to.be.calledOnce

      iframe.remove()
    })

    context('with an experimental driver snapshot', () => {
      let container: HTMLDivElement
      let fetchSnapshot: sinon.SinonStub

      beforeEach(() => {
        cy.window().then((win) => {
          // @ts-expect-error - the stub sets only base64Config, not the rest of the runner config
          win.__CYPRESS_CONFIG__ = {
            base64Config: Cypress.Buffer.from(JSON.stringify({ platform: Cypress.platform, experimentalDriver: true, namespace: '__cypress' })).toString('base64'),
          }
        })

        // the snapshot keeps the page's cross-origin stylesheet, whose host only the driver's specs serve
        cy.intercept('http://www.foobar.com:3500/fixtures/remote-snapshot.css', { body: '#xo-css { color: rgb(0, 0, 255); }', headers: { 'content-type': 'text/css' } })

        cy.fixture('remote-snapshot.json').then((snapshot) => {
          container = document.createElement('div')
          container.style.cssText = 'position: relative; width: 600px; height: 400px'
          document.body.appendChild(container)

          const { autIframe: $aut, remoteSnapshotIframe } = autIframe.create()

          $aut.attr('srcdoc', '<p>The live page</p>').appendTo(container)
          remoteSnapshotIframe!.appendTo(container)

          fetchSnapshot = cy.stub(autIframe.remoteSnapshotFrame!.client, 'get').resolves(snapshot)
          // drawing the subject's highlight box needs the driver
          cy.stub(autIframe, 'highlightEl')

          return new Promise((resolve) => $aut.one('load', resolve))
        })
      })

      afterEach(() => {
        container.remove()
      })

      it('shows the snapshot over the live AUT, which keeps its size', () => {
        const aut = autIframe.$iframe![0]
        const snapshotFrame = autIframe.remoteSnapshotFrame!.$iframe[0]
        const resized = cy.spy().as('resized')

        aut.contentWindow!.addEventListener('resize', resized)

        cy.then(() => autIframe.restoreDom({ remote: { id: Promise.resolve('3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85') } }))
        cy.wrap(snapshotFrame).should('be.visible')
        cy.wrap(aut).should('be.visible')
        cy.then(() => {
          expect(snapshotFrame.contentDocument!.querySelector('#text')).to.exist
          expect(aut.contentDocument!.body.textContent).to.eq('The live page')
        })

        cy.then(() => autIframe.restoreDom(LIVE_AUT_SNAPSHOT))
        cy.wrap(snapshotFrame).should('not.be.visible')
        cy.wrap(aut).should('be.visible')
        cy.get('@resized').should('not.have.been.called')
      })

      it('shows the snapshot once its canvas images have loaded', () => {
        const snapshotFrame = autIframe.remoteSnapshotFrame!.$iframe[0]

        cy.intercept('/__cypress/remote-snapshots/images/*', { fixture: 'remote-snapshot-canvas.png,null', headers: { 'content-type': 'image/png', 'cache-control': 'no-store' }, delay: 500 }).as('image')

        cy.then(() => autIframe.restoreDom({ remote: { id: Promise.resolve('3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85') } }))
        cy.get('@image.all').should('have.length', 1)
        cy.then(() => {
          expect(getComputedStyle(snapshotFrame).visibility, 'hidden while the image loads').to.eq('hidden')
        })

        cy.wrap(snapshotFrame).should('be.visible')
        cy.then(() => {
          const img = snapshotFrame.contentDocument!.querySelector<HTMLImageElement>('#canvas')!

          expect(img.complete).to.be.true
          expect(img.naturalWidth).to.eq(40)
          // the route's CORP header blocks an <img> loading it wherever the browser sees that as cross-origin
          expect(img.src).to.match(/^blob:/)
        })
      })

      it('frees the blob URLs of a snapshot once another replaces it', () => {
        const snapshotFrame = autIframe.remoteSnapshotFrame!.$iframe[0]
        const NEXT_IMAGE = '6d0a4f2e-8b3c-4e1d-9f7a-2c5b8e1d4a3f'
        const srcOf = () => snapshotFrame.contentDocument!.querySelector<HTMLImageElement>('#canvas')!.src
        let first = ''

        cy.intercept('/__cypress/remote-snapshots/images/*', { fixture: 'remote-snapshot-canvas.png,null', headers: { 'content-type': 'image/png' } })
        cy.spy(URL, 'revokeObjectURL').as('revoke')

        cy.then(() => autIframe.restoreDom({ remote: { id: Promise.resolve('3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85') } }))
        cy.wrap(snapshotFrame).should('be.visible')
        cy.wrap(null).should(() => {
          expect(srcOf()).to.match(/^blob:/)
        }).then(() => {
          first = srcOf()
        })

        cy.fixture('remote-snapshot.json').then((snapshot) => {
          fetchSnapshot.resolves(JSON.parse(JSON.stringify(snapshot).replace('9b2e6c1a-4f3d-4e8b-a5c7-1d0f2b3e4a56', NEXT_IMAGE)))
          autIframe.restoreDom({ remote: { id: Promise.resolve('8c4e1b7a-2d5f-4a9e-b3c6-7f0d1e9a5b2c') } })
        })

        cy.wrap(null).should(() => {
          expect(srcOf()).to.match(/^blob:/).and.not.eq(first)
        })

        cy.get('@revoke').should((revoke) => {
          expect(revoke).to.have.been.calledWith(first)
          expect(revoke).not.to.have.been.calledWith(srcOf())
        })
      })

      it('frees the blob URLs of a snapshot still loading when the frame is destroyed', () => {
        const created: string[] = []

        cy.intercept('/__cypress/remote-snapshots/images/*', { fixture: 'remote-snapshot-canvas.png,null', headers: { 'content-type': 'image/png' }, delay: 600 }).as('image')
        cy.spy(URL, 'revokeObjectURL').as('revoke')
        cy.stub(URL, 'createObjectURL').callsFake((blob: Blob) => {
          const url = (URL.createObjectURL as sinon.SinonStub).wrappedMethod(blob)

          created.push(url)

          return url
        })

        // the image arrives within the wait, so the load writes the snapshot after the frame is gone
        cy.then(() => autIframe.restoreDom({ remote: { id: Promise.resolve('3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85') } }))
        cy.get('@image.all').should('have.length', 1)
        cy.then(() => autIframe.remoteSnapshotFrame!.destroy())
        cy.wait('@image')

        cy.get('@revoke').should((revoke) => {
          expect(created).not.to.be.empty
          created.forEach((url) => expect(revoke).to.have.been.calledWith(url))
        })
      })

      it('shows a canvas image the server refuses as broken', () => {
        const snapshotFrame = autIframe.remoteSnapshotFrame!.$iframe[0]

        cy.intercept('/__cypress/remote-snapshots/images/*', { statusCode: 403 })

        cy.then(() => autIframe.restoreDom({ remote: { id: Promise.resolve('3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85') } }))
        cy.wrap(snapshotFrame).should('be.visible')
        cy.wrap(null).should(() => {
          const img = snapshotFrame.contentDocument!.querySelector<HTMLImageElement>('#canvas')!

          expect(img.complete).to.be.true
          expect(img.naturalWidth).to.eq(0)
        })
      })

      it('keeps showing the current snapshot until the next one\'s canvas images have loaded', () => {
        const snapshotFrame = autIframe.remoteSnapshotFrame!.$iframe[0]
        const NEXT_IMAGE = '6d0a4f2e-8b3c-4e1d-9f7a-2c5b8e1d4a3f'
        const blankCanvases: string[] = []
        let watching = true

        let firstImage = ''

        cy.intercept(`/__cypress/remote-snapshots/images/${NEXT_IMAGE}`, { fixture: 'remote-snapshot-canvas.png,null', headers: { 'content-type': 'image/png', 'cache-control': 'no-store' }, delay: 800 }).as('nextImage')
        cy.then(() => autIframe.restoreDom({ remote: { id: Promise.resolve('3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85') } }))
        cy.wrap(snapshotFrame).should('be.visible')

        cy.fixture('remote-snapshot.json').then((snapshot) => {
          firstImage = snapshotFrame.contentDocument!.querySelector<HTMLImageElement>('#canvas')!.src

          fetchSnapshot.resolves(JSON.parse(JSON.stringify(snapshot).replace('9b2e6c1a-4f3d-4e8b-a5c7-1d0f2b3e4a56', NEXT_IMAGE)))

          // every frame while switching, since a blank canvas would only show for the image's load time
          const watch = () => {
            const img = snapshotFrame.contentDocument?.querySelector<HTMLImageElement>('#canvas')

            // an <img> with no src yet is complete, so a missing src counts as blank too
            if (img && img.src !== firstImage && (!img.getAttribute('src') || !img.complete) && getComputedStyle(snapshotFrame).visibility === 'visible') {
              blankCanvases.push(img.src)
            }

            if (watching) {
              requestAnimationFrame(watch)
            }
          }

          watch()
          autIframe.restoreDom({ remote: { id: Promise.resolve('8c4e1b7a-2d5f-4a9e-b3c6-7f0d1e9a5b2c') } })
        })

        cy.wrap(null).should(() => {
          const img = snapshotFrame.contentDocument!.querySelector<HTMLImageElement>('#canvas')!

          expect(img.src).not.to.eq(firstImage)
          expect(img.complete).to.be.true
          expect(img.naturalWidth).to.eq(40)
        })

        cy.then(() => {
          watching = false
          expect(blankCanvases, 'frames that showed the next snapshot with its canvas still loading').to.be.empty
        })

        cy.get('@nextImage.all').should('have.length', 1)
      })

      it('keeps showing snapshots after a link in one is clicked', () => {
        const snapshotFrame = autIframe.remoteSnapshotFrame!.$iframe[0]

        cy.fixture('remote-snapshot.json').then((snapshot) => {
          const linked = { ...snapshot, html: snapshot.html.replace('<p id="static">static style</p>', '<a id="static" href="http://localhost:1/elsewhere">static style</a>') }

          fetchSnapshot.resolves(linked)
        })

        cy.then(() => autIframe.restoreDom({ remote: { id: Promise.resolve('3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85') } }))
        cy.wrap(snapshotFrame).should('be.visible')
        cy.then(() => {
          const link = snapshotFrame.contentDocument!.querySelector<HTMLAnchorElement>('#static')!
          const followed = link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

          expect(followed, 'the link is followed').to.be.false
        })

        cy.then(() => autIframe.restoreDom(LIVE_AUT_SNAPSHOT))
        cy.then(() => autIframe.restoreDom({ remote: { id: Promise.resolve('3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85') } }))
        cy.wrap(snapshotFrame).should('be.visible')
        cy.then(() => {
          expect(snapshotFrame.contentDocument?.querySelector('#text'), 'the snapshot shown again').to.exist
        })
      })

      it('shows snapshots again after the frame is navigated to a page the runner can\'t write to', () => {
        const snapshotFrame = autIframe.remoteSnapshotFrame!.$iframe[0]

        cy.then(() => {
          snapshotFrame.src = 'http://localhost:1/elsewhere'
        })

        cy.wrap(null).should(() => {
          expect(snapshotFrame.contentDocument, 'the navigated frame').to.be.null
        })

        cy.then(() => autIframe.restoreDom({ remote: { id: Promise.resolve('3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85') } }))
        cy.wrap(snapshotFrame).should('be.visible')
        cy.then(() => {
          expect(snapshotFrame.contentDocument?.querySelector('#text'), 'the snapshot').to.exist
        })
      })

      it('highlights a subject inside a shadow root', () => {
        const snapshotFrame = autIframe.remoteSnapshotFrame!.$iframe[0]

        ;(autIframe.highlightEl as unknown as sinon.SinonStub).restore()

        cy.fixture('remote-snapshot.json').then((snapshot: RemoteSnapshotDocument) => {
          // position 18 is #in-shadow, inside #open-host's shadow root
          fetchSnapshot.resolves({ ...snapshot, elements: { ...snapshot.elements, 11: Cypress._.omit(snapshot.elements[11], 'highlight'), 18: { highlight: true } } })
        })

        cy.then(() => autIframe.restoreDom({ remote: { id: Promise.resolve('3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85') } }))
        cy.wrap(snapshotFrame).should('be.visible')
        cy.wrap(snapshotFrame).should(() => {
          const doc = snapshotFrame.contentDocument!
          const content = doc.querySelector('[data-highlight-el] [data-layer="Content"]')

          expect(content, 'the highlight box').to.exist

          const subject = doc.querySelector('#open-host')!.shadowRoot!.querySelector('#in-shadow')!.getBoundingClientRect()
          const box = content!.getBoundingClientRect()

          expect(box.top).to.be.closeTo(subject.top, 1)
          expect(box.left).to.be.closeTo(subject.left, 1)
          expect(box.width).to.be.closeTo(subject.width, 1)
        })
      })

      it('highlights a subject inside a frame in that frame', () => {
        const snapshotFrame = autIframe.remoteSnapshotFrame!.$iframe[0]

        ;(autIframe.highlightEl as unknown as sinon.SinonStub).restore()

        cy.fixture('remote-snapshot.json').then((snapshot: RemoteSnapshotDocument) => {
          const cross = snapshot.frames[22]

          if (cross.kind !== 'document') {
            throw new Error(`expected #cross to be captured, got ${cross.kind}`)
          }

          // position 22 is #cross, and position 5 of its document is #child-check
          const elements = { ...cross.document.elements, 5: { ...cross.document.elements[5], highlight: true } }

          fetchSnapshot.resolves({
            ...snapshot,
            elements: { ...snapshot.elements, 11: Cypress._.omit(snapshot.elements[11], 'highlight') },
            frames: { ...snapshot.frames, 22: { ...cross, document: { ...cross.document, elements } } },
          })
        })

        cy.then(() => autIframe.restoreDom({ remote: { id: Promise.resolve('3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85') } }))
        cy.wrap(snapshotFrame).should('be.visible')
        cy.wrap(snapshotFrame).should(() => {
          const crossDoc = snapshotFrame.contentDocument!.querySelector<HTMLIFrameElement>('#cross')!.contentDocument!
          const content = crossDoc.querySelector('[data-highlight-el] [data-layer="Content"]')

          expect(content, 'the highlight box').to.exist

          const subject = crossDoc.querySelector('#child-check')!.getBoundingClientRect()
          const box = content!.getBoundingClientRect()

          expect(box.top).to.be.closeTo(subject.top, 1)
          expect(box.left).to.be.closeTo(subject.left, 1)
          expect(box.width).to.be.closeTo(subject.width, 1)
        })
      })

      it('writes the snapshot into a frame that keeps its layout while hidden', () => {
        const snapshotFrame = autIframe.remoteSnapshotFrame!.$iframe[0]

        expect(getComputedStyle(snapshotFrame).visibility).to.eq('hidden')
        expect(snapshotFrame.getBoundingClientRect().height).to.be.greaterThan(0)

        cy.then(() => autIframe.restoreDom({ remote: { id: Promise.resolve('3f9c2a7e-5b1d-4c8e-9a6f-0e2d7b4c1a85') } }))
        cy.wrap(snapshotFrame).should('be.visible')
        cy.then(() => {
          expect(snapshotFrame.contentDocument!.querySelector('#scroller')!.scrollTop, 'the snapshot\'s scroll position').to.eq(120)
        })
      })
    })

    // https://github.com/cypress-io/cypress/issues/34982
    it('restores the media of stylesheets', () => {
      const iframe = document.createElement('iframe')

      document.body.appendChild(iframe)

      const eventManager = createEventManager()

      eventManager._testingOnlySetCypress({
        cy: {
          getStyles: () => {
            return {
              headStyles: [
                { css: '.nav { display: flex; }', media: '(min-width: 735px)' },
                { href: 'http://localhost:3501/fixtures/generic_styles.css', media: '(min-width: 735px)' },
              ],
              bodyStyles: [
                { css: '.footer { display: grid; }', media: '(min-width: 735px)' },
              ],
            }
          },
        },
      })

      autIframe = new AutIframe('Test Project', eventManager, Cypress.$)
      autIframe.$iframe = Cypress.$(iframe) as JQuery<HTMLIFrameElement>
      autIframe.doesAUTMatchTopSuperDomainOrigin = () => true

      // the AUT still has the same <link> without media from another snapshot
      iframe.contentDocument!.head.innerHTML = '<style></style><link rel="stylesheet" href="http://localhost:3501/fixtures/generic_styles.css">'

      const $body = Cypress.$('<body />')

      autIframe.restoreDom({ body: { get: () => $body }, htmlAttrs: {} })

      const { head, body } = iframe.contentDocument!

      expect(head.querySelector('style')!.getAttribute('media')).to.equal('(min-width: 735px)')
      expect(head.querySelector('link')!.getAttribute('media')).to.equal('(min-width: 735px)')
      expect(body.querySelector('style')!.getAttribute('media')).to.equal('(min-width: 735px)')

      iframe.remove()
    })
  })
})
