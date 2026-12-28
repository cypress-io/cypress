it('runs without the extension', () => {
  expect(Cypress.browser.name).to.equal('electron')
})
