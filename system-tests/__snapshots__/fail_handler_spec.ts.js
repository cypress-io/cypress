exports['e2e fail handlers / passes or fails each test according to its fail handler'] = `

====================================================================================================

  (Run Starting)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Cypress:    1.2.3                                                                              │
  │ Browser:    FooBrowser 88                                                                      │
  │ Specs:      1 found (fail_handler.cy.ts)                                                       │
  │ Searched:   cypress/e2e/fail_handler.cy.ts                                                     │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


────────────────────────────────────────────────────────────────────────────────────────────────────
                                                                                                    
  Running:  fail_handler.cy.ts                                                              (1 of 1)


  fail handlers
    ✓ passes when a cy.on handler returns without throwing
    ✓ skips the commands after a failure a handler swallowed
    1) fails when a cy.on handler rethrows the error
    2) fails when a test with a done callback never calls it
    with an error raised outside the command queue
      3) fails with the error a cy.on handler throws in its place
      4) fails with the error a cy.on handler rethrows from a route handler assertion
      with a Cypress.on handler
        5) fails with the error the handler rethrows
        6) fails with the error the handler rethrows in a test with a done callback
    with a Cypress.on handler
      ✓ passes when the handler returns without throwing


  3 passing
  6 failing

  1) fail handlers
       fails when a cy.on handler rethrows the error:
     AssertionError: Timed out retrying after 100ms: Expected to find element: \`#does-not-exist\`, but never found it.
      [stack trace lines]

  2) fail handlers
       fails when a test with a done callback never calls it:
     CypressError: Timed out after \`100ms\`. The \`done()\` callback was never invoked!
      [stack trace lines]

  3) fail handlers
       with an error raised outside the command queue
         fails with the error a cy.on handler throws in its place:
     Error: Reported by the fail handler: An error was thrown while processing a network event: A fixture file could not be found at any of the following paths:

    > cypress/fixtures/does-not-exist.json
    > cypress/fixtures/does-not-exist.json.[ext]

Cypress looked for these file extensions at the provided path:

    > .json, .js, .html, .txt, .csv, .png, .jpg, .jpeg, .gif, .tif, .tiff, .zip

Provide a path to an existing fixture file.
      [stack trace lines]

  4) fail handlers
       with an error raised outside the command queue
         fails with the error a cy.on handler rethrows from a route handler assertion:

      AssertionError: expected 'GET' to equal 'POST'
      + expected - actual

      -'GET'
      +'POST'
      
      [stack trace lines]

  5) fail handlers
       with an error raised outside the command queue
         with a Cypress.on handler
           fails with the error the handler rethrows:
     Error: An error was thrown while processing a network event: A fixture file could not be found at any of the following paths:

    > cypress/fixtures/does-not-exist.json
    > cypress/fixtures/does-not-exist.json.[ext]

Cypress looked for these file extensions at the provided path:

    > .json, .js, .html, .txt, .csv, .png, .jpg, .jpeg, .gif, .tif, .tiff, .zip

Provide a path to an existing fixture file.
      [stack trace lines]

  6) fail handlers
       with an error raised outside the command queue
         with a Cypress.on handler
           fails with the error the handler rethrows in a test with a done callback:
     Error: An error was thrown while processing a network event: A fixture file could not be found at any of the following paths:

    > cypress/fixtures/does-not-exist.json
    > cypress/fixtures/does-not-exist.json.[ext]

Cypress looked for these file extensions at the provided path:

    > .json, .js, .html, .txt, .csv, .png, .jpg, .jpeg, .gif, .tif, .tiff, .zip

Provide a path to an existing fixture file.
      [stack trace lines]




  (Results)

  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ Tests:        9                                                                                │
  │ Passing:      3                                                                                │
  │ Failing:      6                                                                                │
  │ Pending:      0                                                                                │
  │ Skipped:      0                                                                                │
  │ Screenshots:  0                                                                                │
  │ Video:        false                                                                            │
  │ Duration:     X seconds                                                                        │
  │ Spec Ran:     fail_handler.cy.ts                                                               │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘


====================================================================================================

  (Run Finished)


       Spec                                              Tests  Passing  Failing  Pending  Skipped  
  ┌────────────────────────────────────────────────────────────────────────────────────────────────┐
  │ ✖  fail_handler.cy.ts                       XX:XX        9        3        6        -        - │
  └────────────────────────────────────────────────────────────────────────────────────────────────┘
    ✖  1 of 1 failed (100%)                     XX:XX        9        3        6        -        -  


`
