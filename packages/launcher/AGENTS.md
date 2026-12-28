# @packages/launcher

Finds and launches browsers for each operating system. It detects installed browsers (Chrome, Firefox, Edge, Webkit, Electron, and others) on macOS, Linux, and Windows, and launches them with the correct flags and profile directories for Cypress test runs.

## Key Commands

```bash
# Run a specific test file
yarn workspace @packages/launcher test -- test/unit/detect.spec.ts

# Run tests matching a glob pattern
yarn workspace @packages/launcher test -- "test/unit/**/*.spec.ts"

# Build production JavaScript (tsc)
yarn workspace @packages/launcher build-prod

# Type-check
yarn workspace @packages/launcher check-ts
```

## Architecture

```
lib/
  browsers.ts        `launch()`: spawns a detected browser with the given URL and arguments
  detect.ts          Platform-aware browser detection (delegates to darwin/linux/windows)
  errors.ts          Launcher-specific error definitions
  known-browsers.ts  Static registry of all browsers Cypress knows about
  types.ts           TypeScript types: FoundBrowser, Browser, LaunchOptions, etc.
  utils.ts           Shared helper functions
  darwin/            macOS detection: reads the version from each app bundle's Info.plist
  linux/             Linux detection: looks up browser binaries on PATH
  windows/           Windows detection: checks known install locations and reads `.exe` version info
```

## Gotchas / Notes

- This package does **not** have a pre-built output in the repo; `build-prod` is run by the binary build pipeline. During development, its TypeScript is transpiled at require time by whatever loads it (the server through `tsx`).
- `mock-fs` is used in unit tests to simulate filesystem layouts for each OS without needing real browser installs.
- `win-version-info` reads Windows PE (Portable Executable) file headers to extract browser version strings from `.exe` files.
- `lib/detect.ts` imports `removeDuplicateBrowsers` from data-context's `BrowserDataSource`, which is why `nx.implicitDependencies` lists `@packages/data-context` and changes there trigger launcher rebuilds in CI.

## Integration Points

For what this package depends on, read `dependencies`, `devDependencies` and `nx.implicitDependencies` in its `package.json`; for what imports it, search the repo for `'@packages/launcher'` outside this package.
