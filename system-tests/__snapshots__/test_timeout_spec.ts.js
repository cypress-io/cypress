exports['e2e testTimeout / fails each hook or test that runs past its budget'] = `

====================================================================================================

  (Run Starting)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Cypress:    1.2.3                                                                              │
  │ Browser:    FooBrowser 88                                                                      │
  │ Specs:      1 found (test_timeout.cy.ts)                                                       │
  │ Searched:   cypress/e2e/test_timeout.cy.ts                                                     │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


────────────────────────────────────────────────────────────────────────────────────────────────────
                                                                                                    
  Running:  test_timeout.cy.ts                                                              (1 of 1)


  beforeEach hooks and the test
    1) fails when they run past the limit together
    ✓ passes when they finish inside the limit together

  afterEach hooks
    2) fails when the test runs past the limit
    ✓ still ran with their own limit after the test above failed

  afterEach hooks that run past their own limit
    3) "after each" hook for "fails in the afterEach hook"

  a before hook in a describe block with a limit
    4) "before all" hook for "fails in the before hook"

  a before hook in a describe block without a limit
    ✓ passes when only the test sets a limit

  retries
    (Attempt 1 of 2) passes on the retry with a fresh budget
    ✓ passes on the retry with a fresh budget

  fail handlers
    ✓ passes when a fail handler swallows the time limit error
    5) fails with the time limit error a fail handler rethrows

  a test waiting on done() with no command running
    6) fails at the limit

  an async test with no commands
    7) fails at the limit

  an async test with no commands after a beforeEach hook that ran commands
    8) fails at the limit


  5 passing
  8 failing

  1) beforeEach hooks and the test
       fails when they run past the limit together:
     CypressError: The test was stopped because it and its \`beforeEach\` hooks ran longer than \`testTimeout\` (\`1000ms\`) together. Time ran out in the test.

https://on.cypress.io/configuration#Timeouts
      [stack trace lines]

  2) afterEach hooks
       fails when the test runs past the limit:
     CypressError: The test was stopped because it ran longer than \`testTimeout\` (\`1000ms\`).

https://on.cypress.io/configuration#Timeouts
      [stack trace lines]

  3) afterEach hooks that run past their own limit
       "after each" hook for "fails in the afterEach hook":
     CypressError: The test's \`afterEach\` hooks were stopped because they ran longer than \`testTimeout\` (\`500ms\`) together. Time ran out in the \`after each\` hook.

https://on.cypress.io/configuration#Timeouts

Because this error occurred during a \`after each\` hook we are skipping the remaining tests in the current suite: \`afterEach hooks that run pa...\`
      [stack trace lines]

  4) a before hook in a describe block with a limit
       "before all" hook for "fails in the before hook":
     CypressError: The \`before all\` hook was stopped because it ran longer than \`testTimeout\` (\`500ms\`).

https://on.cypress.io/configuration#Timeouts

Because this error occurred during a \`before all\` hook we are skipping the remaining tests in the current suite: \`a before hook in a describe...\`
      [stack trace lines]

  5) fail handlers
       fails with the time limit error a fail handler rethrows:
     CypressError: The test was stopped because it ran longer than \`testTimeout\` (\`500ms\`).

https://on.cypress.io/configuration#Timeouts
      [stack trace lines]

  6) a test waiting on done() with no command running
       fails at the limit:
     CypressError: The test was stopped because it ran longer than \`testTimeout\` (\`500ms\`).

https://on.cypress.io/configuration#Timeouts
      [stack trace lines]

  7) an async test with no commands
       fails at the limit:
     CypressError: The test was stopped because it ran longer than \`testTimeout\` (\`500ms\`).

https://on.cypress.io/configuration#Timeouts
      [stack trace lines]

  8) an async test with no commands after a beforeEach hook that ran commands
       fails at the limit:
     CypressError: The test was stopped because it and its \`beforeEach\` hooks ran longer than \`testTimeout\` (\`500ms\`) together. Time ran out in the test.

https://on.cypress.io/configuration#Timeouts
      [stack trace lines]




  (Results)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Tests:        13                                                                               │
  │ Passing:      5                                                                                │
  │ Failing:      8                                                                                │
  │ Pending:      0                                                                                │
  │ Skipped:      0                                                                                │
  │ Screenshots:  9                                                                                │
  │ Video:        false                                                                            │
  │ Duration:     X seconds                                                                        │
  │ Spec Ran:     test_timeout.cy.ts                                                               │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


  (Screenshots)

  -  /XXX/XXX/XXX/cypress/screenshots/test_timeout.cy.ts/beforeEach hooks and the tes     (1280x720)
     t -- fails when they run past the limit together (failed).png                                  
  -  /XXX/XXX/XXX/cypress/screenshots/test_timeout.cy.ts/afterEach hooks -- fails whe     (1280x720)
     n the test runs past the limit (failed).png                                                    
  -  /XXX/XXX/XXX/cypress/screenshots/test_timeout.cy.ts/afterEach hooks that run pas     (1280x720)
     t their own limit -- fails in the afterEach hook -- after each hook (failed).png               
  -  /XXX/XXX/XXX/cypress/screenshots/test_timeout.cy.ts/a before hook in a describe      (1280x720)
     block with a limit -- fails in the before hook -- before all hook (failed).png                 
  -  /XXX/XXX/XXX/cypress/screenshots/test_timeout.cy.ts/retries -- passes on the ret     (1280x720)
     ry with a fresh budget (failed).png                                                            
  -  /XXX/XXX/XXX/cypress/screenshots/test_timeout.cy.ts/fail handlers -- fails with      (1280x720)
     the time limit error a fail handler rethrows (failed).png                                      
  -  /XXX/XXX/XXX/cypress/screenshots/test_timeout.cy.ts/a test waiting on done() wit     (1280x720)
     h no command running -- fails at the limit (failed).png                                        
  -  /XXX/XXX/XXX/cypress/screenshots/test_timeout.cy.ts/an async test with no comman     (1280x720)
     ds -- fails at the limit (failed).png                                                          
  -  /XXX/XXX/XXX/cypress/screenshots/test_timeout.cy.ts/an async test with no comman     (1280x720)
     ds after a beforeEach hook that ran commands -- fails at the limit (failed).png                


====================================================================================================

  (Run Finished)


       Spec                                              Tests  Passing  Failing  Pending  Skipped  
  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ ✖  test_timeout.cy.ts                       XX:XX       13        5        8        -        - │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘
    ✖  1 of 1 failed (100%)                     XX:XX       13        5        8        -        -  


`

exports['e2e testTimeout / gives before and after hooks a limit set with Cypress.config() while the spec loads'] = `

====================================================================================================

  (Run Starting)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Cypress:    1.2.3                                                                              │
  │ Browser:    FooBrowser 88                                                                      │
  │ Specs:      1 found (test_timeout_runtime_global.cy.ts)                                        │
  │ Searched:   cypress/e2e/test_timeout_runtime_global.cy.ts                                      │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


────────────────────────────────────────────────────────────────────────────────────────────────────
                                                                                                    
  Running:  test_timeout_runtime_global.cy.ts                                               (1 of 1)


  a before hook next to a test with its own limit
    1) "before all" hook for "fails in the before hook at the global limit"

  an after hook next to a test with its own limit
    2) "after all" hook for "passes before the after hook fails at the global limit"

  a before hook in a describe block with a limit
    ✓ passes when the describe limit is longer than the global and test limits


  1 passing
  2 failing

  1) a before hook next to a test with its own limit
       "before all" hook for "fails in the before hook at the global limit":
     CypressError: The \`before all\` hook was stopped because it ran longer than \`testTimeout\` (\`500ms\`).

https://on.cypress.io/configuration#Timeouts

Because this error occurred during a \`before all\` hook we are skipping the remaining tests in the current suite: \`a before hook next to a tes...\`
      [stack trace lines]

  2) an after hook next to a test with its own limit
       "after all" hook for "passes before the after hook fails at the global limit":
     CypressError: The \`after all\` hook was stopped because it ran longer than \`testTimeout\` (\`500ms\`).

https://on.cypress.io/configuration#Timeouts

Because this error occurred during a \`after all\` hook we are skipping the remaining tests in the current suite: \`an after hook next to a tes...\`
      [stack trace lines]




  (Results)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Tests:        3                                                                                │
  │ Passing:      1                                                                                │
  │ Failing:      2                                                                                │
  │ Pending:      0                                                                                │
  │ Skipped:      0                                                                                │
  │ Screenshots:  2                                                                                │
  │ Video:        false                                                                            │
  │ Duration:     X seconds                                                                        │
  │ Spec Ran:     test_timeout_runtime_global.cy.ts                                                │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


  (Screenshots)

  -  /XXX/XXX/XXX/cypress/screenshots/test_timeout_runtime_global.cy.ts/a before hook     (1280x720)
      next to a test with its own limit -- fails in the before hook at the global lim               
     it -- before all hook (failed).png                                                             
  -  /XXX/XXX/XXX/cypress/screenshots/test_timeout_runtime_global.cy.ts/an after hook     (1280x720)
      next to a test with its own limit -- passes before the after hook fails at the                
     global limit -- after all hook (failed).png                                                    


====================================================================================================

  (Run Finished)


       Spec                                              Tests  Passing  Failing  Pending  Skipped  
  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ ✖  test_timeout_runtime_global.cy.ts        XX:XX        3        1        2        -        - │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘
    ✖  1 of 1 failed (100%)                     XX:XX        3        1        2        -        -  


`

exports['e2e testTimeout / fails with the validation error for a limit that isn\'t a number [chrome,electron]'] = `

====================================================================================================

  (Run Starting)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Cypress:    1.2.3                                                                              │
  │ Browser:    FooBrowser 88                                                                      │
  │ Specs:      1 found (test_timeout_invalid.cy.ts)                                               │
  │ Searched:   cypress/e2e/test_timeout_invalid.cy.ts                                             │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


────────────────────────────────────────────────────────────────────────────────────────────────────
                                                                                                    
  Running:  test_timeout_invalid.cy.ts                                                      (1 of 1)


  a limit that fails config validation
    1) fails with the validation error

  a limit that fails config validation in a describe block with a before hook
    2) "before all" hook for "fails in the before hook with the validation error"


  0 passing
  2 failing

  1) a limit that fails config validation
       fails with the validation error:
     CypressError: The config passed to your suite-level overrides has the following validation error:

Expected \`testTimeout\` to be a number.

Instead the value was: \`"500"\`

https://on.cypress.io/config
  Error
      [stack trace lines]

  2) a limit that fails config validation in a describe block with a before hook
       "before all" hook for "fails in the before hook with the validation error":
     CypressError: The config passed to your suite-level overrides has the following validation error:

Expected \`testTimeout\` to be a number.

Instead the value was: \`"500"\`

https://on.cypress.io/config

Because this error occurred during a \`before all\` hook we are skipping the remaining tests in the current suite: \`a limit that fails config v...\`
  Error
      [stack trace lines]




  (Results)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Tests:        2                                                                                │
  │ Passing:      0                                                                                │
  │ Failing:      2                                                                                │
  │ Pending:      0                                                                                │
  │ Skipped:      0                                                                                │
  │ Screenshots:  0                                                                                │
  │ Video:        false                                                                            │
  │ Duration:     X seconds                                                                        │
  │ Spec Ran:     test_timeout_invalid.cy.ts                                                       │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


====================================================================================================

  (Run Finished)


       Spec                                              Tests  Passing  Failing  Pending  Skipped  
  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ ✖  test_timeout_invalid.cy.ts               XX:XX        2        -        2        -        - │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘
    ✖  1 of 1 failed (100%)                     XX:XX        2        -        2        -        -  


`

exports['e2e testTimeout / fails with the validation error for a limit that isn\'t a number [firefox,webkit]'] = `

====================================================================================================

  (Run Starting)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Cypress:    1.2.3                                                                              │
  │ Browser:    FooBrowser 88                                                                      │
  │ Specs:      1 found (test_timeout_invalid.cy.ts)                                               │
  │ Searched:   cypress/e2e/test_timeout_invalid.cy.ts                                             │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


────────────────────────────────────────────────────────────────────────────────────────────────────
                                                                                                    
  Running:  test_timeout_invalid.cy.ts                                                      (1 of 1)


  a limit that fails config validation
    1) fails with the validation error

  a limit that fails config validation in a describe block with a before hook
    2) "before all" hook for "fails in the before hook with the validation error"


  0 passing
  2 failing

  1) a limit that fails config validation
       fails with the validation error:
     CypressError: The config passed to your suite-level overrides has the following validation error:

Expected \`testTimeout\` to be a number.

Instead the value was: \`"500"\`

https://on.cypress.io/config
      [stack trace lines]

  2) a limit that fails config validation in a describe block with a before hook
       "before all" hook for "fails in the before hook with the validation error":
     CypressError: The config passed to your suite-level overrides has the following validation error:

Expected \`testTimeout\` to be a number.

Instead the value was: \`"500"\`

https://on.cypress.io/config

Because this error occurred during a \`before all\` hook we are skipping the remaining tests in the current suite: \`a limit that fails config v...\`
      [stack trace lines]




  (Results)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Tests:        2                                                                                │
  │ Passing:      0                                                                                │
  │ Failing:      2                                                                                │
  │ Pending:      0                                                                                │
  │ Skipped:      0                                                                                │
  │ Screenshots:  0                                                                                │
  │ Video:        false                                                                            │
  │ Duration:     X seconds                                                                        │
  │ Spec Ran:     test_timeout_invalid.cy.ts                                                       │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


====================================================================================================

  (Run Finished)


       Spec                                              Tests  Passing  Failing  Pending  Skipped  
  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ ✖  test_timeout_invalid.cy.ts               XX:XX        2        -        2        -        - │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘
    ✖  1 of 1 failed (100%)                     XX:XX        2        -        2        -        -  


`
