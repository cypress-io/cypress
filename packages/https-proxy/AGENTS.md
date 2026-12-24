# @packages/https-proxy

Acts as a dynamic TLS certificate authority so Cypress can intercept and inspect HTTPS traffic. It generates per-hostname certificates on the fly using `node-forge`, enabling the proxy to decrypt, modify, and re-encrypt bytes flowing between the browser and any HTTPS origin.

## Key Commands

```bash
# Run a specific test file (single-file parallelism disabled — see Gotchas)
yarn workspace @packages/https-proxy test -- test/unit/ca.spec.ts

# Run tests matching a glob pattern
yarn workspace @packages/https-proxy test -- "test/unit/**/*.spec.ts"

# Build CJS and ESM outputs
yarn workspace @packages/https-proxy build

# Regenerate test CA certificates
yarn workspace @packages/https-proxy regenerate:certs

# Type-check
yarn workspace @packages/https-proxy check-ts
```

## Architecture

```
lib/
  ca.ts       Certificate Authority: generates and caches per-hostname TLS certificates
  index.ts    Public entry point: exports `createProxy`, `resetProxy` and `CA`
  proxy.ts    `create()`: loads the CA from a directory and starts a `Server` with it
  server.ts   CONNECT-tunnel handler: intercepts TLS handshakes and serves per-host certificates
  util/
    parse.ts  Parses CONNECT request hostnames and ports
```

## Gotchas / Notes

- `proxy.spec.ts` and `server.spec.ts` cannot run in parallel because both bind to overlapping ports. `fileParallelism: false` in `vitest.config.ts` runs spec files one at a time.
- Test helper certificates live in `test/helpers/certs/`. Regenerate them with `regenerate:certs` (requires OpenSSL in `$PATH`) when they expire or when the CA key needs to rotate.
- `esm/` is real ESM: `build:esm` writes `esm/package.json` with `"type": "module"`, so relative imports in `lib/` need a `.js` extension (`n/file-extension-in-import` enforces this). Use a default import for a CommonJS dependency whose named exports Node can't read, such as `node-forge`. Named imports from tsc-compiled CommonJS like `@packages/network` work; check an unfamiliar one with `node --input-type=module`.
- The `semaphore` package throttles concurrent certificate generation to avoid race conditions under high load.

## Integration Points

For what this package depends on, read `dependencies`, `devDependencies` and `nx.implicitDependencies` in its `package.json`; for what imports it, search the repo for `'@packages/https-proxy'` outside this package.

- `@packages/server` starts the HTTPS proxy with `createProxy` in `lib/server-base.ts`.
