// Takes percy snapshot with navigation/AUT/reporter hidden
export const snapshotReporter = () => {
  let sidebarWidth = 0

  cy.get('[data-cy=sidebar]')
  .invoke('width')
  .then((w) => {
    if (w) {
      sidebarWidth = w
    }
  }).then(() => {
    cy.get('[data-cy=reporter-panel]')
  })
  .invoke('width')
  .then((w) => {
    cy.percySnapshot({
      width: w + sidebarWidth,
      elementOverrides: {
        '.cy-tooltip': true,
        '[data-cy=sidebar]': ($el) => {
          $el.attr('style', 'display: none !important')
        },
        '[data-cy=aut-panel]': ($el) => {
          $el.attr('style', 'display: none !important')
        },
        '[data-cy=reporter-running-icon]': ($el) => {
          // clear the icon's classes so its spin animation doesn't play
          $el.attr('class', '')
        },
        '.command-progress': ($el) => {
          // don't display command progress bar in snapshot
          $el.attr('style', 'display: none !important')
        },
        '.runnable-active .runnable-state-icon animate': ($el) => {
          // don't animate the test title spinner icon for an active test
          $el.attr('repeatCount', '0')
        },
      },
    })
  })
}
