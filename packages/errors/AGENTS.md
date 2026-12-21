# @packages/errors

Centralised error definitions and formatting utilities for the entire Cypress codebase. Provides the `errTemplate` tagged-template system for authoring structured, ANSI-colored error messages, and exports all named Cypress error types.

## Key Commands

```bash
# Run a specific test file
yarn workspace @packages/errors test -- test/errors.spec.ts

# Run tests matching a glob pattern
yarn workspace @packages/errors test -- "test/**/*.spec.ts"

# Build CJS and ESM outputs
yarn workspace @packages/errors build

# Type-check
yarn workspace @packages/errors check-ts
```

## Architecture

```
src/
  errors.ts                    All named Cypress error definitions (one export per error type)
  errorTypes.ts                Shared error interfaces (`CypressError`, `ErrorLike`, `SerializedError`, …); the error-name union is `AllCypressErrorNames` in errors.ts
  errorUtils.ts                Utilities: stack trace manipulation, error wrapping helpers
  errTemplate.ts               Tagged template literal system for constructing formatted errors
  normalizeNetworkErrorMessage.ts  Maps network error codes to human-readable messages
  stackUtils.ts                Stack frame filtering and formatting
  stripIndent.ts               Template literal helper to remove leading indentation
  index.ts                     Public entry point re-exporting everything
```

## Gotchas / Notes

- **Adding or removing keys in `src/errors.ts`** changes the GraphQL schema — run `yarn workspace @packages/data-context build` and commit both files it regenerates in the same PR (`packages/data-context/schemas/schema.graphql` and `packages/cypress-sessions/lib/generated/graphql.ts`), or downstream type-checking breaks. Mechanism: [`packages/data-context/AGENTS.md`](../data-context/AGENTS.md).
- Builds to both `cjs/` and `esm/` directories. The `browser` field in `package.json` points to the ESM build, making it safe to import in browser bundles.
- See `guides/error-handling.md` at the repo root for the full authoring guide on how to add new errors.
- `errTemplate` uses `chalk` for ANSI coloring, and `cloneErr` in `errors.ts` converts that ANSI to HTML with `ansi_up` when asked for `html` — do not import Node.js-only APIs inside error definitions.

## Integration Points

For what this package depends on, read `dependencies`, `devDependencies` and `nx.implicitDependencies` in its `package.json`; for what imports it, search the repo for `'@packages/errors'` outside this package.
