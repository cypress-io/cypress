// Cypress adds chai expect and assert to global

// Only `var` lands on `typeof globalThis` in an ambient global declaration,
// which is what keeps `expect` and `assert` reachable on `window` and `globalThis`.
/* eslint-disable no-var -- see above */
declare var expect: Chai.ExpectStatic
declare var assert: Chai.AssertStatic
