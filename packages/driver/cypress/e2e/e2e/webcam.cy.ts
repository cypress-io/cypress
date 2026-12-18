import { byDriver } from '../../support/driver'

// https://github.com/cypress-io/cypress/issues/2704

// TODO: (firefox) allow auto-bypass webcam prompt
// NOTE: playwright-webkit does not support fake webcam: https://github.com/microsoft/playwright/issues/2973
describe('webcam support', { browser: { family: 'chromium' } }, () => {
  it('navigator.mediaDevices.getUserMedia resolves with fake media stream', () => {
    cy.visit('/fixtures/webcam.html')
    byDriver({
      legacy: () => {
        cy.window().then((win) => {
          return win.navigator.mediaDevices.getUserMedia({ video: true })
          .then((stream) => {
            const el = win.document.querySelector('video')!

            el.srcObject = stream
            expect(stream.getVideoTracks()[0]).to.have.property('label', 'fake_device_0')
          })
        })
      },
      experimental: () => {
        cy.evaluate(() => {
          return navigator.mediaDevices.getUserMedia({ video: true })
          .then((stream) => {
            const el = document.querySelector('video')!

            el.srcObject = stream

            return stream.getVideoTracks()[0].label
          })
        }).should('eq', 'fake_device_0')
      },
    })
  })
})
