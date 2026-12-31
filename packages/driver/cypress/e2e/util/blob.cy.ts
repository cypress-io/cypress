describe('Cypress.Blob with Bluebird', () => {
  const { Blob, Promise } = Cypress

  // https://github.com/cypress-io/cypress/issues/8365
  ;[
    ['arrayBufferToBlob', '1234'],
    ['base64StringToBlob', '1234'],
    ['binaryStringToBlob', '0100101'],
    ['dataURLToBlob', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg=='],
  ].forEach(([method, value]) => {
    it(`Cypress.Blob.${method} does not error when wrapped by Promise methods`, () => {
      return Promise.all([
        Promise.resolve(Blob[method](value)),
        Promise.try(() => Blob[method](value)),
      ])
    })

    it(`Cypress.Blob.${method} does not error with 5.0.0 workaround`, () => {
      // this is the 5.0.0 workaround that the cypress-file-upload plugin uses
      const wrapBlob = (blob) => {
        delete blob.then

        return Cypress.Promise.resolve(blob)
      }

      return Promise.all([
        Promise.resolve(wrapBlob(Blob[method](value))),
        Promise.try(() => wrapBlob(Blob[method](value))),
      ])
    })
  })
})

describe('Cypress.Blob conversions', () => {
  // 5x5 PNG, as produced by canvas.toDataURL()
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg=='

  const bytesOf = (blob: Blob) => blob.arrayBuffer().then((buffer) => Array.from(new Uint8Array(buffer)))

  it('createBlob accepts a content type string or a property bag', () => {
    const fromString = Cypress.Blob.createBlob(['Jane Doe <jane.doe@example.com>'], 'text/plain')
    const fromBag = Cypress.Blob.createBlob(['name,email'], { type: 'text/csv' })

    expect(fromString.type).to.eq('text/plain')
    expect(fromBag.type).to.eq('text/csv')
    expect(Cypress.Blob.createBlob().size).to.eq(0)

    return fromString.text().then((text) => {
      expect(text).to.eq('Jane Doe <jane.doe@example.com>')
    })
  })

  it('converts between base64 strings and Blobs', () => {
    const blob = Cypress.Blob.base64StringToBlob('aGVsbG8gd29ybGQ=', 'text/plain')

    expect(blob.type).to.eq('text/plain')

    return Promise.all([blob.text(), Cypress.Blob.blobToBase64String(blob)]).then(([text, base64]) => {
      expect(text).to.eq('hello world')
      expect(base64).to.eq('aGVsbG8gd29ybGQ=')
    })
  })

  it('converts between binary strings and Blobs', () => {
    const blob = Cypress.Blob.binaryStringToBlob('\x00\x80\xff', 'application/octet-stream')

    return Promise.all([bytesOf(blob), Cypress.Blob.blobToBinaryString(blob)]).then(([bytes, binary]) => {
      expect(bytes).to.deep.eq([0, 128, 255])
      expect(binary).to.eq('\x00\x80\xff')
    })
  })

  it('binaryStringToBlob throws on a character outside one byte', () => {
    expect(() => Cypress.Blob.binaryStringToBlob('\u2603')).to.throw().with.property('name', 'InvalidCharacterError')
  })

  it('converts between data URLs and Blobs', () => {
    const blob = Cypress.Blob.dataURLToBlob(png)

    expect(blob.type).to.eq('image/png')
    expect(blob.size).to.eq(85)

    return Cypress.Blob.blobToDataURL(blob).then((dataURL) => {
      expect(dataURL).to.eq(png)
    })
  })

  it('dataURLToBlob throws a TypeError on a string that is not a data URL', () => {
    // The driver runs in another frame, so its TypeError isn't this frame's
    expect(() => Cypress.Blob.dataURLToBlob('report.pdf')).to.throw('expected a data URL').with.property('name', 'TypeError')
  })

  it('round-trips a buffer too large to convert in a single call', () => {
    const bytes = new Uint8Array(100000).map((_, i) => (i * 31) % 256)
    // A boolean, because the command log serializes a deep.eq on 100000 items
    const matchesBytes = (actual: number[]) => actual.length === bytes.length && actual.every((byte, i) => byte === bytes[i])

    const blob = Cypress.Blob.arrayBufferToBlob(bytes.buffer, 'audio/mpeg')

    expect(blob.type).to.eq('audio/mpeg')

    return Promise.all([
      Cypress.Blob.blobToBase64String(blob).then((base64) => bytesOf(Cypress.Blob.base64StringToBlob(base64))),
      Cypress.Blob.blobToArrayBuffer(blob).then((buffer) => {
        const binary = Cypress.Blob.arrayBufferToBinaryString(buffer)

        return Array.from(new Uint8Array(Cypress.Blob.binaryStringToArrayBuffer(binary)))
      }),
    ]).then(([viaBase64, viaBinary]) => {
      expect(matchesBytes(viaBase64), 'bytes via base64').to.be.true
      expect(matchesBytes(viaBinary), 'bytes via binary string').to.be.true
    })
  })

  it('creates and revokes object URLs', () => {
    const url = Cypress.Blob.createObjectURL(Cypress.Blob.createBlob(['x']))

    expect(url).to.match(/^blob:/)
    Cypress.Blob.revokeObjectURL(url)
  })

  it('paints an image to a Blob or data URL in the requested type', () => {
    return Cypress.Blob.imgSrcToBlob(png)
    .then((blob) => {
      expect(blob.type).to.eq('image/png')

      return createImageBitmap(blob)
    })
    .then((bitmap) => {
      expect([bitmap.width, bitmap.height]).to.deep.eq([5, 5])

      return Cypress.Blob.imgSrcToDataURL(png, 'image/jpeg', 'anonymous', 0.9)
    })
    .then((dataURL) => {
      expect(dataURL).to.match(/^data:image\/jpeg;base64,/)
    })
  })

  it('rejects when the image cannot be loaded', () => {
    return Cypress.Blob.imgSrcToBlob('data:image/png;base64,AAAA').then(
      () => {
        throw new Error('expected imgSrcToBlob to reject')
      },
      () => {},
    )
  })

  it('canvasToBlob resolves with null for a canvas with no pixels', () => {
    const canvas = document.createElement('canvas')

    canvas.width = 0

    return Cypress.Blob.canvasToBlob(canvas).then((blob) => {
      expect(blob).to.be.null
    })
  })
})
