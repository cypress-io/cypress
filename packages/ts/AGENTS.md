This package standardizes the monorepo's version of `ts-node` and provides shared base `tsconfig` options so that TypeScript is transpiled consistently at require-time during development without needing a pre-build step.

**Key Commands**

```bash
# Run unit tests (single spec: test/spec.ts — no sub-targeting needed)
yarn workspace @packages/ts test
```

**Architecture**

- `register.js` — Calls `registerDir()` with no scope, so ts-node transpiles every required `.ts` file; loaded with `-r @packages/ts/register` or a plain `require`
- `registerDir.js` — Exports a function that registers ts-node, limited to `scopeDir` when one is passed
- `tsconfig.json` — Base TypeScript config shared across the monorepo
- `tslint.json` — TSLint config (legacy linting) shared across packages

**Gotchas / Notes**

- In production builds, all TypeScript is pre-compiled to JavaScript, making this package's `register` export a no-op.
- Only `register.js` and `registerDir.js` are included in the published `files`; the rest is for in-monorepo development use only.
