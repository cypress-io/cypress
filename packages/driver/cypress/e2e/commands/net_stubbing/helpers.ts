export const testFail = (cb, expectedDocsUrl = 'https://on.cypress.io/intercept') => {
  cy.on('fail', (err) => {
    const docsUrl = Array.isArray(err.docsUrl) ? err.docsUrl[0] : err.docsUrl

    expect(docsUrl).to.eq(expectedDocsUrl)
    cb(err)
  })
}

// Due to an issue with requests leaking between tests, we need to ensure that routes are unique from test to test
// See https://github.com/cypress-io/cypress/issues/20397
let routeCount = 0

export const uniqueRoute = (route) => {
  routeCount += 1

  return `${route}-${routeCount}`
}

// The default network path intercepts in the browser through CDP, which only
// Chromium-family browsers support; Firefox, Electron, and WebKit stay on the
// HTTP/1 proxy either way.
export const usesBrowserNetworkPath = !Cypress.config('forceHttp1') && Cypress.isBrowser([{ name: '!electron', family: 'chromium' }])

export interface AutResponse {
  status: number
  statusText: string
  headers: Record<string, string>
  body: string
}

export interface AutRequest {
  method?: string
  url: string
  body?: string
  headers?: Record<string, string>
}

// Under the experimental driver the spec runs on the runner's origin, so a request it sends itself to a
// relative URL reaches the runner's server rather than the app's. These send it from the AUT instead, as an
// XMLHttpRequest like jQuery's, which is how the legacy spec frame, on the AUT's origin, sends `$.get`.
//
// A command chained after an .evaluate() runs it again, so the request is sent by an .evaluate() with
// nothing chained after it, and xhrFromAut yields the response from a separate one that only reads it.
const RESPONSE = '__cypressSpecAutResponse'

// Yields once the request is sent, for a response the test never gets or waits for with cy.wait()
export const sendXhrFromAut = (request: AutRequest): void => {
  cy.evaluate({ args: { request, responseKey: RESPONSE } }, ({ request, responseKey }: { request: AutRequest, responseKey: string }) => {
    const { method = 'GET', url, body, headers = {} } = request
    const xhr = new XMLHttpRequest()

    xhr.open(method, url)
    Object.keys(headers).forEach((name) => xhr.setRequestHeader(name, headers[name]))

    Reflect.set(window, responseKey, new Promise<AutResponse>((resolve) => {
      xhr.onloadend = () => {
        const responseHeaders: Record<string, string> = {}

        xhr.getAllResponseHeaders().split('\r\n').filter(Boolean).forEach((line) => {
          const colon = line.indexOf(':')

          responseHeaders[line.slice(0, colon).toLowerCase()] = line.slice(colon + 1).trim()
        })

        resolve({ status: xhr.status, statusText: xhr.statusText, headers: responseHeaders, body: xhr.responseText })
      }
    }))

    xhr.send(body)
  })
}

// Yields the response to the request most recently sent from the AUT
const autResponse = (): Cypress.Chainable<AutResponse> => {
  return cy.evaluate({ args: RESPONSE }, (responseKey: string): Promise<AutResponse> => Reflect.get(window, responseKey))
}

export const xhrFromAut = (request: AutRequest): Cypress.Chainable<AutResponse> => {
  sendXhrFromAut(request)

  return autResponse()
}

// As sendXhrFromAut, for a test whose request the legacy spec sends with `fetch`
export const sendFetchFromAut = (url: string): void => {
  cy.evaluate({ args: url }, (url: string) => {
    fetch(url).catch(() => {})
  })
}
