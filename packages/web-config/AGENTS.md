This package centralizes web-related build configuration for the Cypress monorepo, providing a shared base webpack config and utilities so that webpack settings stay consistent and DRY across browser-targeting packages.

**Architecture**

- `webpack.config.base.ts` — Shared base webpack configuration (loaders, plugins, polyfills) used as a starting point by packages like `@packages/reporter` and `@packages/runner`
- `ascii-only.ts` — `toAscii`, which escapes every character above U+007F in a script. The runner's webpack config runs it on every bundle in every build, and the app's Vite config on every chunk of `vite build`. Chromium keeps a script with any character above U+00FF in memory as UTF-16, the proxy re-encodes the injection bundles it inlines into a page in that page's charset, and the browser protocols register the remote agent slowly when it has non-ASCII characters. Its tests are in `@packages/runner`'s `test/unit/ascii-only.spec.ts`
- `tsconfig.json` — TypeScript config for the package; `scripts/type_check` runs `tsc --noEmit` against it

**Gotchas / Notes**

- This package has no scripts besides `lint` and no tests of its own; it is a pure configuration utility.
- It is installed implicitly via the top-level `yarn install`; there is no separate install step.
- All significant Babel presets and webpack loaders are declared here as `devDependencies` so they are available to any package that extends the base config.

**Integration Points**

For what this package depends on, read `dependencies`, `devDependencies` and `nx.implicitDependencies` in its `package.json`; for what imports it, search the repo for `'@packages/web-config'` outside this package.
