// additional tests that confirm types are done correctly
// these tests are in addition to type checking cypress-example-kitchensink
// (https://github.com/cypress-io/cypress-example-kitchensink)
// and should not repeat them

// extra code that is not in the kitchensink that type checks edge cases
cy.wrap('foo').then((subject) => {
  subject // $ExpectType string

  return cy.wrap(subject)
}).then((subject) => {
  subject // $ExpectType string
})

const result = Cypress.minimatch('/users/1/comments', '/users/*/comments', {
  matchBase: true,
})

result // $ExpectType boolean

Cypress.minimatch('/users/1/comments', '/users/*/comments') // $ExpectType boolean

cy.visit('https://www.acme.com/', {
  auth: {
    username: 'wile',
    password: 'coyote',
  },
})

Cypress.spec.name // $ExpectType string
Cypress.spec.relative // $ExpectType string
Cypress.spec.absolute // $ExpectType string
Cypress.spec.fileName // $ExpectType string | undefined
Cypress.spec.specFileExtension // $ExpectType string | undefined
Cypress.spec.relativeToCommonRoot // $ExpectType string | undefined
Cypress.spec.id // $ExpectType string | undefined

Cypress.browser // $ExpectType Browser

// stubbing window.alert type on "Cypress" should
// work with plain function or with a Sinon stub
Cypress.on('window:alert', () => { })
Cypress.on('window:alert', cy.spy())
Cypress.on('window:alert', cy.stub())
// same for a single test
cy.on('window:alert', () => { })
cy.on('window:alert', cy.spy())
cy.on('window:alert', cy.stub())

// sinon-chai example
const stub = cy.stub()

expect(stub).to.not.have.been.called
stub()
expect(stub).to.have.been.calledOnce
cy.wrap(stub).should('have.been.calledOnce')
cy.wrap(stub).should('be.calledOnce')

// EventInterfaceTests
{
  // window:confirm stubbing
  Cypress.on('window:confirm', () => { })
  Cypress.on('window:confirm', cy.spy())
  Cypress.on('window:confirm', cy.stub())
  cy.on('window:confirm', () => { })
  cy.on('window:confirm', cy.spy())
  cy.on('window:confirm', cy.stub())

  Cypress.removeListener('fail', () => {})
  Cypress.removeAllListeners('fail')
  cy.removeListener('fail', () => {})
  cy.removeAllListeners('fail')
}

// specifying HTTP method directly in the options object
cy.request({
  url: 'http://localhost:3000/myressource',
  method: 'POST',
  body: {},
}).then((resp) => {
  resp // $ExpectType Response<any>
  resp.redirectedToUrl // $ExpectType string | undefined
  resp.redirects // $ExpectType string[] | undefined
  resp.headers // $ExpectType { [key: string]: string | string[]; }
})

// specify query parameters
// https://github.com/cypress-io/cypress/issues/2305
cy.request({
  url: 'http://localhost:3000/myressource',
  qs: {
    param: 'someValue',
  },
})

// Users can specify body type.
// https://github.com/cypress-io/cypress/issues/9109
interface ResBody {
  x: number
  y: string
}

cy.request<ResBody>('http://goooooogle.com', {})
.then((resp) => {
  resp // $ExpectType Response<ResBody>
})

cy.request<ResBody>('post', 'http://goooooogle.com', {})
.then((resp) => {
  resp // $ExpectType Response<ResBody>
})

cy.request<ResBody>({
  url: 'http://goooooogle.com',
  body: {},
}).then((resp) => {
  resp // $ExpectType Response<ResBody>
})

// if you want a separate variable, you need specify its type
// otherwise TSC does not cast string "POST" as HttpMethod
// https://github.com/cypress-io/cypress/issues/2093
const opts: Partial<Cypress.RequestOptions> = {
  url: 'http://localhost:3000/myressource',
  method: 'POST',
  body: {},
}

cy.request(opts)

// you can cast just the "method" property
const opts2 = {
  url: 'http://localhost:3000/myressource',
  method: 'POST' as Cypress.HttpMethod,
  body: {},
}

cy.request(opts2)

const obj = {
  foo: () => { },
}

cy.spy(obj, 'foo').as('my-spy')

// use path-based access for nested structures
cy.wrap({
  foo: {
    bar: 1,
  },
}).its('foo.bar')

cy.wrap({
  foo: {
    quux: () => 2,
  },
}).invoke('foo.quux')

// different clearLocalStorage signatures
cy.clearLocalStorage()
cy.clearLocalStorage('todos')
cy.clearLocalStorage('todos', { log: false })
cy.clearLocalStorage({ log: false })
cy.clearLocalStorage(/app-/)
cy.clearLocalStorage(/app-/, { log: false }) // $ExpectType Chainable<Storage>
// $ExpectError
cy.clearLocalStorage(42)
// $ExpectError
cy.clearLocalStorage(42, { log: false })

// BlobTests
{
  Cypress.Blob.imgSrcToDataURL('/some/path', undefined, 'anonymous')
    .then((dateUrl) => {
      dateUrl // $ExpectType string
  })

  const blob = Cypress.Blob.createBlob(['Jane Doe'], 'text/plain') // $ExpectType Blob
  const buffer = new ArrayBuffer(8)
  const canvas = document.createElement('canvas')

  Cypress.Blob.createBlob() // $ExpectType Blob
  Cypress.Blob.createBlob(null, { type: 'text/csv' }) // $ExpectType Blob
  Cypress.Blob.createObjectURL(blob) // $ExpectType string
  Cypress.Blob.revokeObjectURL('blob:http://localhost:3500/9e8a2f4c') // $ExpectType void
  Cypress.Blob.blobToBinaryString(blob) // $ExpectType Promise<string>
  Cypress.Blob.base64StringToBlob('aGVsbG8=', 'text/plain') // $ExpectType Blob
  Cypress.Blob.binaryStringToBlob('\x00\xff') // $ExpectType Blob
  Cypress.Blob.blobToBase64String(blob) // $ExpectType Promise<string>
  Cypress.Blob.dataURLToBlob('data:text/plain;base64,aGVsbG8=') // $ExpectType Blob
  Cypress.Blob.blobToDataURL(blob) // $ExpectType Promise<string>
  Cypress.Blob.imgSrcToDataURL('/images/avatar.png', 'image/jpeg', 'anonymous', 0.9) // $ExpectType Promise<string>
  Cypress.Blob.canvasToBlob(canvas, 'image/webp', 0.8) // $ExpectType Promise<Blob>
  Cypress.Blob.imgSrcToBlob('/images/avatar.png') // $ExpectType Promise<Blob>
  Cypress.Blob.arrayBufferToBlob(buffer, 'audio/mpeg') // $ExpectType Blob
  Cypress.Blob.blobToArrayBuffer(blob) // $ExpectType Promise<ArrayBuffer>
  Cypress.Blob.arrayBufferToBinaryString(buffer) // $ExpectType string
  Cypress.Blob.binaryStringToArrayBuffer('\x00\xff') // $ExpectType ArrayBuffer

  // $ExpectError
  Cypress.Blob.base64StringToBlob(blob)
  // $ExpectError
  Cypress.Blob.dataURLToBlob()
}

// BufferTests
{
  const buffer = Cypress.Buffer.from('sometext')

  buffer // $ExpectType Buffer
  Cypress.Buffer.isBuffer(buffer) // $ExpectType boolean
  buffer.length // $ExpectType number

  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])

  Cypress.Buffer.from(bytes) // $ExpectType Buffer
  Cypress.Buffer.concat([buffer, bytes]) // $ExpectType Buffer
  Cypress.Buffer.compare(buffer, bytes) // $ExpectType number
  buffer.compare(bytes) // $ExpectType number

  buffer.readBigUInt64LE() // $ExpectType bigint
  buffer.readBigUInt64LE(0) // $ExpectType bigint
  buffer.readBigUInt64BE(0) // $ExpectType bigint
  buffer.readBigInt64LE(0) // $ExpectType bigint
  buffer.readBigInt64BE(0) // $ExpectType bigint

  const recordId: bigint = buffer.readBigUInt64LE(0)

  recordId + buffer.readBigInt64BE(0) // $ExpectType bigint

  buffer.writeBigUInt64LE(recordId) // $ExpectType number
  buffer.writeBigUInt64LE(recordId, 8) // $ExpectType number
  buffer.writeBigUInt64BE(recordId, 8) // $ExpectType number
  buffer.writeBigInt64LE(recordId, 8) // $ExpectType number
  buffer.writeBigInt64BE(recordId, 8) // $ExpectType number

  // $ExpectError
  Cypress.Buffer.from(42)
}

cy.window().then((window) => {
  window // $ExpectType AUTWindow

  window.eval('1')
})

const a = 1

// $ExpectError
a.should('be.visible')
