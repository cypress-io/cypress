exports['idle backstop / when the page freezes in electron / fails the test and skips the remaining specs'] = `

====================================================================================================

  (Run Starting)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Cypress:    1.2.3                                                                              │
  │ Browser:    FooBrowser 88                                                                      │
  │ Specs:      2 found (idle_backstop_frozen_page.cy.ts, simple.cy.js)                            │
  │ Searched:   cypress/e2e/idle_backstop_frozen_page.cy.ts, cypress/e2e/simple.cy.js              │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


────────────────────────────────────────────────────────────────────────────────────────────────────
                                                                                                    
  Running:  idle_backstop_frozen_page.cy.ts                                                 (1 of 2)



Cypress made no progress for X second(s), so it is ending the run.

No test or hook started or finished in Electron during that time. This usually means the page stopped responding, for example because the application blocked its main thread or the browser tab crashed. It can also mean Cypress was waiting on something that never replied.

We have failed the current test and will skip the remaining specs.

To change the limit, set CYPRESS_IDLE_TIMEOUT to a number of milliseconds. Set it to 0 to turn this check off.

  (Results)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Tests:        1                                                                                │
  │ Passing:      0                                                                                │
  │ Failing:      1                                                                                │
  │ Pending:      0                                                                                │
  │ Skipped:      0                                                                                │
  │ Screenshots:  0                                                                                │
  │ Video:        false                                                                            │
  │ Duration:     X seconds                                                                        │
  │ Spec Ran:     idle_backstop_frozen_page.cy.ts                                                  │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


====================================================================================================

  (Run Finished)


       Spec                                              Tests  Passing  Failing  Pending  Skipped  
  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ ✖  idle_backstop_frozen_page.cy.ts          XX:XX        1        -        1        -        - │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘
    ✖  1 of 1 failed (100%)                     XX:XX        1        -        1        -        -  


`

exports['idle backstop / when the page freezes in chrome / fails the test and skips the remaining specs'] = `

====================================================================================================

  (Run Starting)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Cypress:    1.2.3                                                                              │
  │ Browser:    FooBrowser 88                                                                      │
  │ Specs:      2 found (idle_backstop_frozen_page.cy.ts, simple.cy.js)                            │
  │ Searched:   cypress/e2e/idle_backstop_frozen_page.cy.ts, cypress/e2e/simple.cy.js              │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


────────────────────────────────────────────────────────────────────────────────────────────────────
                                                                                                    
  Running:  idle_backstop_frozen_page.cy.ts                                                 (1 of 2)



Cypress made no progress for X second(s), so it is ending the run.

No test or hook started or finished in Chrome during that time. This usually means the page stopped responding, for example because the application blocked its main thread or the browser tab crashed. It can also mean Cypress was waiting on something that never replied.

We have failed the current test and will skip the remaining specs.

To change the limit, set CYPRESS_IDLE_TIMEOUT to a number of milliseconds. Set it to 0 to turn this check off.

  (Results)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Tests:        1                                                                                │
  │ Passing:      0                                                                                │
  │ Failing:      1                                                                                │
  │ Pending:      0                                                                                │
  │ Skipped:      0                                                                                │
  │ Screenshots:  0                                                                                │
  │ Video:        false                                                                            │
  │ Duration:     X seconds                                                                        │
  │ Spec Ran:     idle_backstop_frozen_page.cy.ts                                                  │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


====================================================================================================

  (Run Finished)


       Spec                                              Tests  Passing  Failing  Pending  Skipped  
  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ ✖  idle_backstop_frozen_page.cy.ts          XX:XX        1        -        1        -        - │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘
    ✖  1 of 1 failed (100%)                     XX:XX        1        -        1        -        -  


`

exports['idle backstop / when the page freezes in firefox / fails the test and skips the remaining specs'] = `

====================================================================================================

  (Run Starting)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Cypress:    1.2.3                                                                              │
  │ Browser:    FooBrowser 88                                                                      │
  │ Specs:      2 found (idle_backstop_frozen_page.cy.ts, simple.cy.js)                            │
  │ Searched:   cypress/e2e/idle_backstop_frozen_page.cy.ts, cypress/e2e/simple.cy.js              │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


────────────────────────────────────────────────────────────────────────────────────────────────────
                                                                                                    
  Running:  idle_backstop_frozen_page.cy.ts                                                 (1 of 2)



Cypress made no progress for X second(s), so it is ending the run.

No test or hook started or finished in Firefox during that time. This usually means the page stopped responding, for example because the application blocked its main thread or the browser tab crashed. It can also mean Cypress was waiting on something that never replied.

We have failed the current test and will skip the remaining specs.

To change the limit, set CYPRESS_IDLE_TIMEOUT to a number of milliseconds. Set it to 0 to turn this check off.

  (Results)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Tests:        1                                                                                │
  │ Passing:      0                                                                                │
  │ Failing:      1                                                                                │
  │ Pending:      0                                                                                │
  │ Skipped:      0                                                                                │
  │ Screenshots:  0                                                                                │
  │ Video:        false                                                                            │
  │ Duration:     X seconds                                                                        │
  │ Spec Ran:     idle_backstop_frozen_page.cy.ts                                                  │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


====================================================================================================

  (Run Finished)


       Spec                                              Tests  Passing  Failing  Pending  Skipped  
  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ ✖  idle_backstop_frozen_page.cy.ts          XX:XX        1        -        1        -        - │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘
    ✖  1 of 1 failed (100%)                     XX:XX        1        -        1        -        -  

The automation client disconnected. Cannot continue running tests.

`

exports['idle backstop / when the page freezes in webkit / fails the test and skips the remaining specs'] = `

====================================================================================================

  (Run Starting)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Cypress:    1.2.3                                                                              │
  │ Browser:    FooBrowser 88                                                                      │
  │ Specs:      2 found (idle_backstop_frozen_page.cy.ts, simple.cy.js)                            │
  │ Searched:   cypress/e2e/idle_backstop_frozen_page.cy.ts, cypress/e2e/simple.cy.js              │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


────────────────────────────────────────────────────────────────────────────────────────────────────
                                                                                                    
  Running:  idle_backstop_frozen_page.cy.ts                                                 (1 of 2)



Cypress made no progress for X second(s), so it is ending the run.

No test or hook started or finished in WebKit during that time. This usually means the page stopped responding, for example because the application blocked its main thread or the browser tab crashed. It can also mean Cypress was waiting on something that never replied.

We have failed the current test and will skip the remaining specs.

To change the limit, set CYPRESS_IDLE_TIMEOUT to a number of milliseconds. Set it to 0 to turn this check off.

  (Results)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Tests:        1                                                                                │
  │ Passing:      0                                                                                │
  │ Failing:      1                                                                                │
  │ Pending:      0                                                                                │
  │ Skipped:      0                                                                                │
  │ Screenshots:  0                                                                                │
  │ Video:        false                                                                            │
  │ Duration:     X seconds                                                                        │
  │ Spec Ran:     idle_backstop_frozen_page.cy.ts                                                  │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


====================================================================================================

  (Run Finished)


       Spec                                              Tests  Passing  Failing  Pending  Skipped  
  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ ✖  idle_backstop_frozen_page.cy.ts          XX:XX        1        -        1        -        - │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘
    ✖  1 of 1 failed (100%)                     XX:XX        1        -        1        -        -  


`
