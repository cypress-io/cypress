// bench-tags: dom
import { Feature05 } from '../../src/features/Feature05'

describe('Feature05 · Notification preferences', () => {
  it('starts from the saved defaults', () => {
    cy.mount(<Feature05 />)
    cy.get('[data-test=prefs-channel-email]').should('be.checked')
    cy.get('[data-test=prefs-channel-sms]').should('not.be.checked')
    cy.get('[data-test=prefs-channel-push]').should('be.checked')
    cy.get('[data-test=prefs-frequency]').should('have.value', 'daily')
    cy.get('[data-test=prefs-summary]').should('have.text', 'Email, Push · Daily digest')
    cy.get('[data-test=prefs-save]').should('be.disabled')
  })

  it('enables Save once something changes', () => {
    cy.mount(<Feature05 />)
    cy.get('[data-test=prefs-channel-sms]').check()
    cy.get('[data-test=prefs-save]').should('be.enabled')
  })

  it('reveals quiet hours when they are switched on', () => {
    cy.mount(<Feature05 />)
    cy.get('[data-test=prefs-quiet-from]').should('not.exist')
    cy.get('[data-test=prefs-quiet-toggle]').check()
    cy.get('[data-test=prefs-quiet-from]').should('have.value', '22:00')
    cy.get('[data-test=prefs-quiet-to]').select('06:00')
    cy.get('[data-test=prefs-save]').click()
    cy.get('[data-test=prefs-summary]').should('have.text', 'Email, Push · Daily digest · Quiet 22:00–06:00')
  })

  it('saves the new preferences', () => {
    cy.mount(<Feature05 onSave={cy.stub().as('onSave')} />)
    cy.get('[data-test=prefs-channel-sms]').check()
    cy.get('[data-test=prefs-frequency]').select('Weekly digest')
    cy.get('[data-test=prefs-save]').click()
    cy.get('@onSave').should('have.been.calledOnceWith', {
      channels: { email: true, sms: true, push: true },
      frequency: 'weekly',
      quietHours: null,
    })
    cy.get('[data-test=prefs-summary]').should('have.text', 'Email, SMS, Push · Weekly digest')
    cy.get('[data-test=prefs-status]').should('have.text', 'Preferences saved')
    cy.get('[data-test=prefs-save]').should('be.disabled')
  })

  it('warns when every channel is off and can reset', () => {
    cy.mount(<Feature05 />)
    cy.get('[data-test=prefs-channel-email]').uncheck()
    cy.get('[data-test=prefs-channel-push]').uncheck()
    cy.get('[data-test=prefs-warning]').should('have.text', 'Turn on at least one channel')
    cy.get('[data-test=prefs-save]').should('be.disabled')
    cy.get('[data-test=prefs-reset]').click()
    cy.get('[data-test=prefs-channel-email]').should('be.checked')
    cy.get('[data-test=prefs-warning]').should('not.exist')
  })
})
