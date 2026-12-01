// FernID, the SSO identity provider, listens on the app port + 1 and is always
// reached as 127.0.0.1, a different origin from the app on localhost.
export function ssoOrigin (): string {
  const base = new URL(Cypress.config('baseUrl') ?? 'http://localhost:4400')
  const port = Number(base.port || (base.protocol === 'https:' ? 443 : 80))

  return `http://127.0.0.1:${port + 1}`
}
