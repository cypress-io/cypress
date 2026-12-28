# tap — the `cypress tap` binding

The runner-side implementation of the tap binding: the surface the CLI drives over
CDP to inspect and control a live Cypress run. `TapManager` (`tap-manager.ts`) is
mounted at `window.__CYPRESS_TAP_BINDING__` on the runner top window and exposes two
async, JSON-only methods — `getSchema()` and `exec(command, args?, options?)`.

## Layout

- `tap-manager.ts` — the binding surface; validates the wire payload and dispatches to a command.
- `tap-manager-data-source.ts` — the single seam onto runner-window globals: the event manager (`getEventManager` → `getCypress().runner`, `runComplete`), `__RUN_MODE_SPECS__`, the AUT iframe, and the snapshot-pin machinery (`pinSnapshot`/`changeSnapshotState`/`unpinSnapshot`/`getPinnedSnapshot`/`waitForSnapshotShown`). Under the experimental driver the app fetches a snapshot before drawing it, in a frame of its own over the AUT, so `pin` waits on `waitForSnapshotShown` before it answers, and fails with `SNAPSHOT_UNAVAILABLE`, releasing the pin, when the snapshot isn't drawn; otherwise the CLI's next read could see whatever the AUT area showed before the pin, or the app's error page. `unpinSnapshot` waits too, since the app puts the live page back on its next task. `getPinnedSnapshot` reads the app's own snapshot store, which is where every pin lands — tap's and a click on a command in the reporter alike — so the pin `pin` and `status` report is the one the AUT frame is actually showing, whoever made it. The pin is derived from that store on every read and never tracked here; the app owns the pinned DOM, including putting the live page back on release. Commands reach globals only through it — never `window.getEventManager` or the runner stores directly — and component tests stub its methods instead of the real globals. `getRunner` serves only a run that has **started** (the driver's `getStartTime` is non-null): a runner exists from the moment its spec is installed, but until mocha starts it its state is empty while `runComplete` still describes the previous run, so an ungated read reports one run's verdict under another's name.
- `contract.ts` — the frozen cross-process contract. The shared half lives in `@packages/cypress-sessions`; the CLI reads the same contract from that package's compiled build. Do not fork it here.
- `exec-args.ts` — app-side coercion of raw wire strings into typed params/options.
- `commands/index.ts` — `tapCommands`, the command registry and the single source of truth for available subcommands.
- `commands/definition.ts` — `defineCommand` authoring helper and `TapCommandError` (domain failures).
- `commands/*.ts` — one module per subcommand, named after it, alongside `index.ts` and the shared `definition.ts`.
- `test-state.ts` — serialization of runner test state, shared by the commands that report on tests (search `commands/` for `test-state` to see which).

## Contracts MUST be validated in the e2e tests, without mocking

The e2e spec `packages/app/cypress/e2e/tap-binding.cy.ts` is the authoritative test
of this package. It drives the **real** `window.__CYPRESS_TAP_BINDING__` against a
**real** runner (scaffold → open → run a spec → `exec(...)`).

Rules:

- **Every command contract — its result shape, its exact field set, and every
  failure code — MUST be asserted in `tap-binding.cy.ts` against the real binding,
  with no stubbing or mocking of the runner seam.** This is the only layer that
  proves the coupling to Cypress internals (`getEventManager`, `getCypress().runner`,
  `getAllTestStates`, `getAllTestsSummary`, `eventManager.runComplete`, and the
  runtime `SerializedTest` shape) still holds. Those internals are not ours; only an
  unmocked end-to-end run catches them drifting.
- The runner seam deliberately withholds the driver's `getAllTestsState`: it
  serializes every command log of every test, which costs tens of seconds on a real
  spec and blocks the renderer for all of it. Read states through
  `getAllTestStates` and per-test properties through `getAllTestsSummary`; only a
  single-test view (`getTestState`) may pay for logs, because it renders them.
- Adding or changing a subcommand is not done until its happy path **and** its
  domain-failure codes are covered by real `exec(...)` calls in that spec.
- Assert the **exact** key set of every result (e.g. `expect(Object.keys(entry)).to.deep.eq([...])`),
  not just presence — the contract is that nothing internal leaks onto the wire.

The co-located `*.cy.ts` component tests (e.g. `commands/command.cy.ts`) stub the seam
(`tapManagerDataSource.getRunner`) to exercise serialization branches and edge cases
cheaply. They are a supplement, never a substitute: because they replace the seam,
they cannot catch a Cypress-internals change. Never treat green component tests as
proof a contract holds.

To try a change in a real session, outside the test suites, follow [Trying a change against a live session](../../../../cli/lib/tap/AGENTS.md#trying-a-change-against-a-live-session).

## Adding a subcommand

1. Add the command's metadata to `TAP_COMMANDS` in `@packages/cypress-sessions`'s `lib/tap-contract.ts`; `TapCommandName` comes from it, so the registry won't compile without it.
2. Add a `commands/<name>.ts` module built with `defineCommand`.
3. Register it in `commands/index.ts`.
4. Add real `exec('<name>', ...)` coverage to `tap-binding.cy.ts` — happy path and
   every failure code — with no mocking (see above).
5. Component tests for branch coverage are optional and stub-based; the e2e coverage is not.
