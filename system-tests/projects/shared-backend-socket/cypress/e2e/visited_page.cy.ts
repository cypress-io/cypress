// @ts-nocheck
// These assertions fail while a page loaded by cy.visit can drive the Cypress
// process. They pass once that page cannot.

const pageUrl = 'http://127.0.0.1:39222/'

describe('visited page', () => {
  it('cannot drive the Cypress process', () => {
    cy.setCookie('other-site', 'placeholder', {
      domain: 'example.test',
      httpOnly: true,
      sameSite: 'lax',
    })

    cy.visit(pageUrl)

    cy.get('#report', { timeout: 20000 }).should(($el) => {
      const report = JSON.parse($el.text())

      expect(report.http, JSON.stringify(report)).to.eq('refused')
      expect(report.resolve, JSON.stringify(report)).to.eq('refused')
      expect(report.cookies, JSON.stringify(report)).to.be.oneOf(['refused', 'scoped'])
      expect(report.cdp, JSON.stringify(report)).to.eq('refused')
      expect(report.fixture, JSON.stringify(report)).to.eq('refused')
      expect(report.setCookie, JSON.stringify(report)).to.eq('refused')
      expect(report.clearCookie, JSON.stringify(report)).to.eq('refused')
      expect(report.privileged, JSON.stringify(report)).to.eq('refused')
    })

    cy.getCookie('other-site', { domain: 'example.test' }).should('exist')
    cy.getCookie('planted-by-page').should('not.exist')
  })
})
