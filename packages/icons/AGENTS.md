# @packages/icons

Cypress icon and image assets — application icons, favicons, and the Cypress logo — along with build scripts that produce browser-consumable and OS-native image files (PNG, ICO, and on macOS ICNS).

## Key Commands

```bash
# Build all icon assets (runs build-assets, cjs, and esm targets)
yarn workspace @packages/icons build

# Run a specific test file
yarn workspace @packages/icons test -- test/icons.spec.ts

# Run tests matching a glob pattern
yarn workspace @packages/icons test -- "test/**/*.spec.ts"
```

## Architecture

```
assets/
  cypress.iconset/   macOS iconset (multiple resolutions) for the Dock icon
  favicon/           Web favicon assets
  icons/             PNG app icons, one file per size
  logo/              Cypress logo
scripts/
  build.ts           Copies assets/ into dist/ and, on macOS, builds cypress.icns (run with tsx)
  ico.ts             Combines the PNG icons into dist/icons/cypress.ico (uses to-ico)
dist/               Build output that the path getters point into
index.ts            CommonJS entry: getPathToIcon / getPathToFavicon / getPathToLogo
index.mts           ESM twin of index.ts
```

## Gotchas / Notes

- The path getters only join paths into `dist/`, so they compile without it, but the paths they return point at nothing until `build-assets` has run.
- There is no `README.md` in this package — the `readme.md` file visible at the package root is the icons package's own readme (lowercase filename).
- Icons are published as resolved file paths (not inlined data URIs), so consumers receive the path and must serve or bundle the files themselves.

## Integration Points

For what this package depends on, read `dependencies`, `devDependencies` and `nx.implicitDependencies` in its `package.json`; for what imports it, search the repo for `'@packages/icons'` outside this package.
