it('freezes the page', () => {
  cy.window().then(() => {
    while (true) {
      // blocks the main thread, so neither this test nor its command timeout can ever finish
    }
  })
})
