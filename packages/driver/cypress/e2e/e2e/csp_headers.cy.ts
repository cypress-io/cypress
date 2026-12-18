import { byDriver } from '../../support/driver'

describe('csp-headers', () => {
  it('content-security-policy headers are always stripped', () => {
    const route = '/fixtures/empty.html'

    cy.intercept(route, (req) => {
      req.continue((res) => {
        res.headers['content-security-policy'] = `script-src http://not-here.net;`
      })
    })

    cy.visit(route)

    // Next verify that inline scripts are allowed, because if they aren't, the CSP header is not getting stripped
    const inlineId = `__${Math.random()}`

    byDriver({
      legacy: () => {
        cy.window().then((win) => {
          expect(() => {
            return win.eval(`
                  var script = document.createElement('script');
                  script.textContent = "window['${inlineId}'] = '${inlineId}'";
                  document.head.appendChild(script);
              `)
          }).not.to.throw() // CSP should be stripped, so this should not throw

          // Inline script should have created the var
          expect(win[`${inlineId}`]).to.equal(`${inlineId}`, 'CSP Headers are being stripped')
        })
      },
      experimental: () => {
        // cy.evaluate() isn't subject to the page's CSP, so it only adds the inline script,
        // which the CSP would block if it weren't stripped
        cy.evaluate({ args: { inlineId } }, ({ inlineId }) => {
          const script = document.createElement('script')

          script.textContent = `window['${inlineId}'] = '${inlineId}'`
          document.head.appendChild(script)

          return Reflect.get(window, inlineId)
        }).should('equal', inlineId, 'CSP Headers are being stripped')
      },
    })
  })
})
