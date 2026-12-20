describe('authChange subscription', () => {
  beforeEach(() => {
  })

  const AUTHED_USER = {
    name: 'Test User',
    email: 'test@example.com',
    authToken: 'test-1234',
  }

  const setActiveUser = () => {
    cy.withCtx((ctx, o) => {
      ctx.update((d) => {
        d.user = o.AUTHED_USER
      })
    }, { AUTHED_USER })
  }

  // An authChange event sent before the browser's subscription connects is missed.
  // `subscribed` is the listener DataEmitterActions.subscribeTo registers, which tells
  // it apart from the raw listener EventCollectorSource adds while a project is open.
  const waitForAuthChangeSubscription = () => {
    cy.withRetryableCtx((ctx) => {
      const subscriptions = ctx.emitter['pub'].listeners('authChange').filter((listener) => listener.name === 'subscribed')

      expect(subscriptions).to.have.length.greaterThan(0)
    })
  }

  describe('in app', () => {
    beforeEach(() => {
      cy.scaffoldProject('cypress-in-cypress')
      cy.openProject('cypress-in-cypress')
      cy.withCtx((ctx, o) => {
        o.sinon.stub(ctx._apis.electronApi, 'isMainWindowFocused').returns(true)

        o.testState.logInStub = o.sinon.stub(ctx._apis.authApi, 'logIn').resolves(o.AUTHED_USER)
      }, { AUTHED_USER })

      cy.startAppServer()
      cy.visitApp()
      cy.specsPageIsVisible()
    })

    it('responds to authChange subscription for login', () => {
      cy.contains('Log in')
      waitForAuthChangeSubscription()
      cy.withCtx(async (ctx) => {
        await ctx.actions.auth.login('testing', 'testing')
      })

      cy.contains('Test User')
    })

    it('responds to authChange subscription for logout', () => {
      setActiveUser()
      cy.reload() // Reload to show the latest state
      cy.contains('Test User')
      waitForAuthChangeSubscription()
      cy.withCtx(async (ctx) => {
        await ctx.actions.auth.logout()
      })

      cy.contains('Log in')
    })
  })

  describe('in app (component testing)', () => {
    beforeEach(() => {
      cy.scaffoldProject('cypress-in-cypress')
      cy.openProject('cypress-in-cypress', ['--component'])
      cy.withCtx((ctx, o) => {
        o.sinon.stub(ctx._apis.electronApi, 'isMainWindowFocused').returns(true)

        o.testState.logInStub = o.sinon.stub(ctx._apis.authApi, 'logIn').resolves(o.AUTHED_USER)
      }, { AUTHED_USER })

      cy.startAppServer('component')
      cy.visitApp()
      cy.specsPageIsVisible()
    })

    it('responds to authChange subscription for login', () => {
      cy.contains('Log in')
      waitForAuthChangeSubscription()
      cy.withCtx(async (ctx) => {
        await ctx.actions.auth.login('testing', 'testing')
      })

      cy.contains('Test User')
    })

    it('responds to authChange subscription for logout', () => {
      setActiveUser()
      cy.reload() // Reload to show the latest state
      cy.contains('Test User')
      waitForAuthChangeSubscription()
      cy.withCtx(async (ctx) => {
        await ctx.actions.auth.logout()
      })

      cy.contains('Log in')
    })
  })

  describe('in launchpad', () => {
    beforeEach(() => {
      cy.visitLaunchpad()
      cy.withCtx((ctx, o) => {
        o.sinon.stub(ctx._apis.electronApi, 'isMainWindowFocused').returns(true)

        o.testState.logInStub = o.sinon.stub(ctx._apis.authApi, 'logIn').resolves(o.AUTHED_USER)
      }, { AUTHED_USER })
    })

    it('responds to authChange subscription for login', () => {
      cy.contains('Log in')
      waitForAuthChangeSubscription()
      cy.withCtx(async (ctx) => {
        await ctx.actions.auth.login('testing', 'testing')
      })

      cy.contains('Test User')
    })

    it('responds to authChange subscription for logout', () => {
      setActiveUser()
      cy.visitLaunchpad()
      cy.contains('Test User')
      waitForAuthChangeSubscription()
      cy.withCtx(async (ctx) => {
        await ctx.actions.auth.logout()
      })

      cy.contains('Log in')
    })
  })
})
