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
  // The emitter outlives each page load and each test, so a subscription from an earlier
  // page can still be registered: record the listeners before loading a page, and wait
  // for one that wasn't there.
  const recordAuthChangeSubscriptions = () => {
    cy.withCtx((ctx, o) => {
      o.testState.authChangeSubscriptionsBefore = ctx.emitter['pub'].listeners('authChange').filter((listener) => listener.name === 'subscribed')
    })
  }

  const waitForAuthChangeSubscription = () => {
    cy.withRetryableCtx((ctx, o) => {
      const newSubscriptions = ctx.emitter['pub'].listeners('authChange').filter((listener) => {
        return listener.name === 'subscribed' && !o.testState.authChangeSubscriptionsBefore.includes(listener)
      })

      expect(newSubscriptions).to.have.length.greaterThan(0)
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
      recordAuthChangeSubscriptions()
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
      recordAuthChangeSubscriptions()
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
      recordAuthChangeSubscriptions()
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
      recordAuthChangeSubscriptions()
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
      recordAuthChangeSubscriptions()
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
      recordAuthChangeSubscriptions()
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
