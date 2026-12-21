This package contains the server-side code and shared type definitions for Cypress's network stubbing feature (`cy.intercept()`). The corresponding driver-side (browser) code lives in `@packages/driver`.

**Key Commands**

```bash
# Build TypeScript to JS
yarn workspace @packages/net-stubbing build-prod

# Run a specific test file
yarn workspace @packages/net-stubbing test -- <path-to-spec>

# Run tests matching a glob pattern
yarn workspace @packages/net-stubbing test -- "<glob-pattern>"

# Type-check
yarn workspace @packages/net-stubbing check-ts
```

**Architecture**

- `lib/server/` — Server-side interception logic
  - `index.ts` — Entry point; re-exports the middleware, the driver-event handler and `netStubbingState`
  - `middleware/` — The `request`/`response`/`error` middleware the proxy mounts
  - `handle-intercept-request.ts`, `handle-intercept-response.ts` — Request/response orchestration
  - `intercepted-request.ts` — Represents a request currently being intercepted
  - `driver-events.ts` — Handles events from the driver (browser) to the server
  - `state.ts` — Manages the server-side route and handler state
  - `util.ts`, `types.ts` — Server-specific utilities and types
- `lib/adapters/` — Implementations of `@packages/network-interception` ports; see [`lib/adapters/README.md`](./lib/adapters/README.md)
- Route matching, subscription planning, and handler-result merging live in `@packages/network-interception` (`lib/core/`), as do the shared protocol and public API types (public API types are copied to `cypress/types/net-stubbing` at CLI build time)

**Gotchas / Notes**

- Do not build `.js` files manually during development; `@packages/ts` provides require-time transpilation.
- End-to-end behavioral tests live in `@packages/driver` (`cypress/e2e/commands/net_stubbing/`), not in this package's `test/` directory.
- The `lib/server/` entry point is what gets imported by `@packages/server`; the browser side is in `@packages/driver`.

**Integration Points**

For what this package depends on, read `dependencies`, `devDependencies` and `nx.implicitDependencies` in its `package.json`; for what imports it, search the repo for `'@packages/net-stubbing'` outside this package.

- `@packages/proxy` runs the steps in `lib/server/middleware/` inside its own request, response and error middleware chains.
- Route registrations and stub responses from `@packages/driver` arrive over the server's socket and reach `lib/server/driver-events.ts` through `DriverInterceptRegistrationAdapter`. `@packages/server` creates the `netStubbingState` that this handler and the proxy middleware share.
