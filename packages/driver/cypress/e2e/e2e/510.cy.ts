describe('XHR after visiting in a before hook', () => {
  before(() => {
    cy.visit('http://localhost:3500/fixtures/jquery.html')
  })

  it('XHR should be available', () => {})

  it('XHR should be available2', () => {})
})
