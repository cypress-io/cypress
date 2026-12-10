describe('synchronous XHR', () => {
  it('is not held up on a page', () => {
    cy.visit('http://localhost:3232/sync-xhr.html')

    cy.window().its('syncXhrDuration').should('be.lessThan', 1000)
  })

  it('is not held up when it is redirected', () => {
    cy.visit('http://localhost:3232/sync-xhr-redirect.html')

    cy.window().its('syncXhrDuration').should('be.lessThan', 1000)
  })

  it('is not held up on a page a service worker controls', () => {
    cy.visit('http://localhost:3232/sync-xhr-service-worker.html')

    cy.window().its('syncXhrDuration', { timeout: 10000 }).should('be.lessThan', 1000)
  })
})
