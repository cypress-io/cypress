# Benchmark design contract

This folder holds a performance benchmark comparing Cypress 13.17.0, 14.5.4, 15.21.2 and 16.5.0 with each other and with Playwright 1.65.1. Every number published from it must come from a real run of these projects. This file is the contract every author works to: if code and this file disagree, fix the code or update this file in the same change.

## Toolchain (already installed in the container)

- **Chrome for Testing 157.0.8103.78:** `/home/user/bench-work/chrome/cft-157.0.8103.78/chrome`. Every tool runs on this one binary. Never use the Chrome 158 under `/opt/pw-browsers`: Cypress 13.17 and 14.5.4 break on 158 at the second spec.
- **Cypress CLIs:** `/home/user/bench-work/tools/cypress-<version>/node_modules/.bin/cypress`, for `<version>` in 13.17.0, 14.5.4, 15.21.2 and 16.5.0. The binaries are cached in `~/.cache/Cypress`.
- **Playwright 1.65.1:** `/home/user/bench-work/tools/playwright-1.65.1`.
- **Playwright CT 1.62.1:** `/home/user/bench-work/tools/playwright-ct-1.62.1`. This is the last published `@playwright/experimental-ct-react`; there is no 1.65 release of it.
- **Node:** 22.23.5, the only Node line all four Cypress versions accept.
- **Environment:** always unset `ELECTRON_RUN_AS_NODE` (`env -u ELECTRON_RUN_AS_NODE …`). `DISPLAY` is unset; `cypress run` starts its own Xvfb. When several agents run Cypress at once, wrap each run in `xvfb-run -a` so they don't fight over a display number.

## Layout

```
perf-benchmarks/
  DESIGN.md                 this file
  app/                      Fernhill Outfitters: SPA source, API + SSO server, build script
  app/CONTRACT.md           routes, data-test ids, API, seed facts (written by the app author)
  e2e/                      the E2E project template, shared by every tool and version
    package.json            devDependencies: cypress (rewritten per version), typescript 5.6.3, @playwright/test 1.65.1, @types/node
    tsconfig.json
    cypress.config.ts       plain object export, no import from 'cypress'
    cypress/bench/events.ts            FIXED: benchmark event logger (do not edit)
    cypress/support/bench-open-mode.ts FIXED: open-mode marker (do not edit)
    cypress/support/e2e.ts, commands.ts, urls.ts, index.d.ts
    cypress/fixtures/       shared by Cypress and Playwright
    cypress/e2e/<area>/<name>.cy.ts
    playwright.config.ts
    playwright/bench-reporter.ts       FIXED: benchmark reporter (do not edit)
    playwright/fixtures.ts
    playwright/tests/<area>/<name>.spec.ts
    shared/node-helpers.ts  Node helpers used by both cy.task and Playwright tests
  ct/                       component-testing generator, templates and materializer
  harness/                  measurement harness
  analysis/                 turns raw results into tables
  results/                  compact raw results
```

`node_modules` is gitignored everywhere. Heavy, regenerable material lives in `/home/user/bench-work/`, outside git.

## The app: Fernhill Outfitters

An outdoor-gear storefront with an admin back office. It should look and behave like a small production SaaS app, not a demo.

### Tech

- **SPA:** React 18.3.1 + react-router-dom 6, built once with Vite into `app/dist`. The built bundle is served unchanged to every tool.
- **Server:** one Node 22 process (`app/server/index.mjs`, plain ESM, no build step) starts two listeners:
  - The app on `--port` (default 4400), reached as `http://localhost:<port>`. It serves `app/dist`, the `/api` routes, generated images and `/payment-frame.html`, and falls back to `index.html` for client routes.
  - The SSO identity provider "FernID" on `--sso-port` (default `port + 1`), reached as `http://127.0.0.1:<sso-port>`. That is a different origin from the app, so Cypress needs `cy.origin` for it in every version.
- **Server config:** the server injects `window.__FH_CONFIG__ = { ssoOrigin }` into `index.html` when serving it.
- **`--dist <dir>`** overrides the folder the SPA is served from (default `app/dist`). Authors who change SPA source build into a private folder (`npx vite build --outDir /home/user/bench-work/scratch/<name>/dist`) and serve that, so a rebuild never pulls files out from under someone else's running tests.
- **Several instances can run side by side on different ports.** Playwright with 2 workers gets one backend per worker. There is no shared state between instances.
- **Dependencies:** keep them small and common (`express`, `react`, `react-dom`, `react-router-dom`, `vite`, `@vitejs/plugin-react`). No UI kit and no chart library; the chart is drawn on a `<canvas>` by hand.

### Data

- **Deterministic seed:** a seeded PRNG (for example mulberry32 with a fixed seed). The fixed "now" for seeded dates is `2026-11-01T12:00:00Z`.
- **In-memory store.** `POST /api/test/reset` restores the exact seed. Sessions are stateless signed cookies (`fh_session`, an HMAC over user id and role), so a reset never logs anyone out.
- **Users:**
  - Ava Thompson, `ava.thompson@example.com` / `Fernhill!2024`, customer. She has 7 notifications, 3 unread, and 2 saved addresses.
  - Liam Okafor, `liam.okafor@example.com` / `Fernhill!2024`, customer.
  - Morgan Reyes, `morgan.reyes@example.com` / `AdminPass!2024`, admin.
  - **Lockout:** 5 failed logins for one email lock that account until reset (`423`).
- **Catalog:**
  - 1,000 products with ids 1–1000, names from outdoor word lists, and 8 categories: Jackets, Footwear, Packs, Tents, Sleeping, Climbing, Accessories, Kitchen.
  - Prices from 9.99 to 499.99, ratings from 1.0 to 5.0, some products out of stock.
  - Product 1 is "Summit Ridge Shell Jacket":
    - 4 images.
    - Sizes S, M and L, where L is out of stock.
    - Colors Slate and Moss.
    - Exactly 37 reviews.
  - Document any other "special" products in CONTRACT.md.
- **Orders:** 500 seeded orders across users. Statuses are pending, processing, shipped, delivered and cancelled.
- **Content:** 95 journal posts. 8 featured product ids in a fixed order.
- **Promo codes:**

  | Code | Result |
  | --- | --- |
  | `SAVE10` | 10% off |
  | `FREESHIP` | free shipping |
  | `EXPIRED20` | 400, "This code has expired" |
  | anything else | 404, "Code not found" |

- **Shipping:**

  | Method | Price |
  | --- | --- |
  | standard | 5.99, free over 100 |
  | express | 14.99 |
  | overnight | 29.99 |

- **Payment cards:**
  - `4242424242424242` gives token `tok_visa`.
  - `4000000000000002` gives token `tok_decline`, and order creation then returns `402 { error: 'Card declined' }`.

### Routes and features

Every interactive or asserted element carries a `data-test="<area>-<thing>"` attribute (kebab-case). Repeated items also carry `data-id`.

- **Header:**
  - Logo, nav, and a search box that goes to `/products?q=`.
  - A cart icon whose badge shows the total quantity.
  - When logged in:
    - A notifications bell with an unread badge and a dropdown. It polls `GET /api/notifications` every 10 000 ms with `setInterval`, and stops polling on logout.
    - A user menu (account, admin for admins, log out).
  - Below 768 px wide, a hamburger (`nav-toggle`) opens a drawer.
- **Command palette:**
  - Ctrl+K opens it. It searches a static page list plus `GET /api/products?q=&pageSize=5`.
  - ArrowUp/ArrowDown move the selection, Enter navigates and Escape closes.
  - Recent queries are kept in `localStorage.fh_palette_recent`.
- **Toasts:** a global container. Each toast auto-dismisses after 4 000 ms (`setTimeout`) and has a close button.
- **`/` home:** a hero, featured products (`GET /api/featured`) and category tiles.
- **`/login`:**
  - Email, password, "remember me", and a show/hide password toggle.
  - Errors appear inline; the lockout message comes from the `423` response.
  - After login, the user goes back to the `?next=` route.
  - A "Sign in with FernID" button starts SSO.
- **SSO flow:**
  1. The app stores a random `state` in `sessionStorage` and navigates to `http://127.0.0.1:<sso>/authorize?client_id=fernhill&redirect_uri=http://localhost:<port>/sso/callback&state=…`.
  2. FernID shows a server-rendered login form: `sso-email`, `sso-password`, `sso-submit`, `sso-cancel`, and `sso-error` for bad credentials.
  3. Submitting it redirects to `/sso/callback?code&state`. The callback checks `state` and calls `POST /api/auth/sso`.
  4. Cancelling redirects back with `error=access_denied`. A `state` mismatch shows an error.
- **Password reset:**
  - `/forgot-password` calls `POST /api/auth/forgot`, which always returns `202` and puts an email with a `/reset-password?token=…` link in the outbox.
  - `/reset-password` has two password fields that must match. It calls `POST /api/auth/reset`, which returns `400` for a bad or used token.
- **`/products` catalog:**
  - Search is debounced by 300 ms. Filters: category checkboxes (several allowed), min/max price, sort (relevance, price-asc, price-desc, rating, newest), page and page size (24/48/96).
  - Every filter is reflected in the URL query.
  - States: a skeleton while loading, an error state with Retry on failure, an empty state, and a product grid of cards (image, name, price, stars, add to cart).
- **`/products/:id` detail:**
  - A gallery whose thumbnails switch the main image.
  - Variant selects. The SKU and price follow the selected variant, and out-of-stock variants are disabled.
  - A quantity stepper (1–10), and add to cart, which shows a toast.
  - Breadcrumbs.
  - Recently viewed products, kept in `localStorage.fh_recent` (8 at most).
  - Paginated reviews (10 per page) with sort and a rating histogram, and a "write a review" form (rating, title, body) that needs login.
- **`/cart`:**
  - Lines are kept in `localStorage.fh_cart` as `[{ productId, variantId, qty }]`.
  - Totals come from `POST /api/cart/quote`, sent again on every change.
  - Lines have a quantity +/- and remove. There is an empty state.
  - A promo code input with its error messages, and a shipping estimate.
- **`/checkout`** (needs login):
  1. **Shipping:** name, email, phone, address1, address2, city, state (select), zip and country, plus address autocomplete (`GET /api/address/suggest?q=`, debounced 250 ms, at most 5 suggestions).
  2. **Delivery:** radio buttons from `GET /api/shipping/rates`.
  3. **Payment:** a same-origin `<iframe src="/payment-frame.html">` built with vanilla JS:
     - Fields for card number (Luhn check), expiry MM/YY (must be in the future), CVC and name.
     - A Pay button that `postMessage`s `{ type: 'payment:tokenized', token }` to the parent.
  4. **Review:** "Place order" calls `POST /api/orders` and goes to `/orders/:id/confirmation`.
  - Field errors appear as `checkout-error-<field>`. Back navigation keeps what was entered.
- **`/account`:**
  - **Profile** (name, phone, bio, newsletter) saves with `PUT /api/me`.
  - **Avatar:**
    - A file input and a drop zone. Both send the raw body to `POST /api/me/avatar`.
    - A file over 2 MB gets `413`, and a non-image gets `415`. A preview appears on success.
  - **`/account/addresses`:**
    - A list, delete and set-default.
    - CSV import from a file input, posted as `text/csv` to `/api/me/addresses/import`. The response reports `{ imported, errors: [{ line, message }] }`.
  - **`/account/orders`:** order history.
  - **`/account/preferences`:**
    - Theme (light/dark/system) goes on `html[data-theme]`.
    - Currency (USD/EUR/GBP, at fixed rates of 0.92 and 0.79) reformats every price.
    - Compact mode adds `body.compact`.
    - All of it is stored in `localStorage.fh_prefs`.
  - **`/account/data`:** "Export my data" downloads `GET /api/me/export.json` (`Content-Disposition: attachment; filename="fernhill-export-<userId>.json"`). "Download order history" downloads `/api/me/orders.csv`.
- **`/admin`** (admin only; other users see a 403 page):
  - **Dashboard:** KPI cards from `GET /api/admin/stats?range=7d|30d|90d`, and a hand-drawn canvas sales chart.
  - **`/admin/orders`:**
    - All 500 orders rendered at once, with no virtualisation (deliberately DOM-heavy).
    - Sortable headers, a status filter and a text search.
    - A checkbox per row with select-all and bulk "Mark as shipped" (`PATCH /api/admin/orders/bulk`).
    - An inline status select per row (`PATCH /api/admin/orders/:id`).
    - "Export CSV" downloads the current filter.
  - **`/admin/products`:** a table (50 per page), plus a create form, edit price and delete.
  - **`/admin/featured`:**
    - An HTML5 drag-and-drop (`draggable`, `dataTransfer`) reorderable list of the 8 featured products.
    - Alt+ArrowUp/Down also reorders; "Save order" sends `PUT /api/admin/featured`.
- **`/journal`:**
  - Infinite scroll with an `IntersectionObserver` sentinel, 20 posts per page via `GET /api/posts?cursor=`.
  - "Back to top" appears after scrolling 800 px. The end message is "You're all caught up".
- **Other pages:**
  - `/about`.
  - `/faq`: a 10-item accordion.
  - `/contact`: a validated form posting to `POST /api/contact`.
  - A footer newsletter form (`POST /api/newsletter`).
  - A 404 page for unknown routes.

### Test-only API

- `POST /api/test/reset` restores the seed.
- `POST /api/test/seed` accepts `{ orders?: n, products?: n }` and adds that many deterministic records.
- `GET /api/test/outbox?to=` returns the emails sent to that address, newest first.
- `GET /api/test/state` returns counts.

## The shared test layer (written by the app author)

**Cypress:**

- **`cypress.config.ts`** exports a plain object.
  - `e2e.baseUrl` is `http://localhost:4400`, overridable with `--config baseUrl=…`.
  - `specPattern` is `cypress/e2e/**/*.cy.ts`.
  - `setupNodeEvents` must call `registerBenchEvents(on)` from `cypress/bench/events.ts` and register the tasks:
    - `db:reset` and `db:seed`.
    - `outbox:latest`.
    - `csv:parse`.
    - Small file helpers, if they're needed.
  - Every task returns a value or `null`, never `undefined`.
  - Nothing else is changed from the defaults: no `video`, `retries`, `keystrokeDelay`, viewport or experimental flags. Defaults are part of what is measured.
- **`cypress/support/e2e.ts`** imports `./commands` and `./bench-open-mode`.
- **`commands.ts`** adds:
  - `cy.login(role)`: `cy.session` + `cy.request` login, with a `validate` that calls `/api/auth/me`.
  - `cy.resetDb()` and `cy.seedCart(lines)`.
  - `cy.getByTest(id)`.
- **`urls.ts`** exports `ssoOrigin()`, which derives `http://127.0.0.1:<port + 1>` from `Cypress.config('baseUrl')`.

**Playwright:**

- **`playwright.config.ts`:**
  - `testDir: 'playwright/tests'`.
  - Reporters: `./playwright/bench-reporter.ts` and `list`.
  - `retries` 0, `fullyParallel` false; `workers` comes from the CLI.
  - `use`:
    - `testIdAttribute: 'data-test'`.
    - `viewport { width: 1000, height: 660 }`, the same as Cypress's default.
    - `launchOptions.executablePath` = `BENCH_CHROME` or the Chrome for Testing 157 path.
    - `trace` from `PW_TRACE` (default `off`) and `video` from `PW_VIDEO` (default `off`).
    - `screenshot: 'only-on-failure'`, `acceptDownloads: true`.
- **`playwright/fixtures.ts`** extends `test` with:
  - A test-scoped `baseURL` of `http://localhost:${FH_APP_PORT ?? 4400} + 2 * testInfo.parallelIndex`, so each worker has its own backend.
  - `loginAs(role)`: the twin of `cy.login(role)`, and it must do the same HTTP work. `cy.login` uses `cy.session` with `cacheAcrossSpecs: true`, which caches for the whole run and calls its `validate` (`GET /api/auth/me`) after creating the session and on every restore. So `loginAs` caches cookies per worker and role (one worker runs the whole suite in the like-for-like comparison), validates after the first login, and on every later use adds the cached cookies and validates again, logging in afresh if that fails.
  - `resetDb()`, `seedCart(lines)` and `ssoOrigin`.
- **`shared/node-helpers.ts`** holds the HTTP and CSV helpers that both the Cypress tasks and Playwright tests call, so both tools do the same Node-side work.
- **The example pair:** `cypress/e2e/smoke/home.cy.ts` and `playwright/tests/smoke/home.spec.ts`, 3 tests each, set the pattern for everyone else.

## Authoring rules

### Cypress specs must run unchanged on 13.17.0, 14.5.4, 15.21.2 and 16.5.0

- **Removed in 16:** never use `Cypress.env()`, `cy.env()`, `Cypress.expose()`, `cy.exec()` or `cy.end()`. Don't set `viewportWidth`, `viewportHeight` or `blockHosts` through `Cypress.config()` during a test; use `cy.viewport()`.
- **Newer than 13.17:** never use `cy.press()`, `cy.prompt()`, or `cy.intercept` with `delayMs` or `resourceType`.
- **Node-side work** goes through `cy.task`.
- **Cookie and storage getters:** don't depend on whether they retry. Assert after the value exists.
- **No redirect chains that delete cookies.**
- **No fixed waits** (`cy.wait(<ms>)`). Wait on an alias, an assertion, or `cy.clock`/`cy.tick`.
- **Defaults only:** no `.only` and no per-test config that changes defaults.
- **Isolation:** each test is independent and passes in any order. Reset data in `beforeEach` when the spec mutates it.
- **Variety:** use a broad, realistic mix of APIs: `intercept` (spy, fixture stub, `statusCode`, `delay`, `forceNetworkError`, `req.continue(res => …)`, `times`, header and body assertions), `request`, `session`, `origin`, `fixture`, `readFile`, `writeFile`, `task`, `selectFile` (including `action: 'drag-drop'`), `clock`/`tick`, `viewport`, `screenshot`, `scrollTo`, `within`, `each`, `wrap`, `its`/`invoke`, `trigger`, `window`/`document`, `getCookie`/`setCookie`/`clearCookies`, `getAllLocalStorage`, `go`/`reload`, `location`/`url`/`hash`, `title`, and iframe access through `its('0.contentDocument.body')`.

### Playwright twins

- **The same file name** (`<name>.spec.ts` beside `<name>.cy.ts`), **the same describe and test titles**, the same number of tests, the same data setup, and the same user flow and assertions.
- **Each tool's idiomatic API for the same user action:**

  | Cypress | Playwright |
  | --- | --- |
  | `cy.type` | `locator.fill()` (`pressSequentially` or `keyboard.press` only where the test checks per-keystroke behaviour: key handlers, shortcuts, as-you-type) |
  | `cy.intercept` stubs | `page.route` |
  | alias waits | `page.waitForResponse`/`waitForRequest` |
  | `cy.request` | the `request` fixture |
  | `cy.task` | the same helper from `shared/node-helpers.ts`, called directly |
  | `cy.readFile` and downloads | `fs` and `page.waitForEvent('download')` |
  | `cy.session` | `loginAs` |
  | `cy.clock` | `page.clock` |
  | `selectFile` | `setInputFiles` (drag-drop through `dispatchEvent` with a `DataTransfer`) |
  | `cy.origin` | plain navigation |

- **No fixed waits** (`waitForTimeout`).
- **Every test must pass with `--workers=1` and `--workers=2`.**

### Both

- The first line of every spec file is a cost tag, for example `// bench-tags: typing, intercept`. The tags are typing, intercept, dom, files, navigation, request, timers and origin. Use the same tags in both twins.
- Fixture data is realistic: real-looking names, `@example.com` emails, plausible addresses. No `foo`/`bar`.
- Never edit `cypress/bench/events.ts`, `cypress/support/bench-open-mode.ts` or `playwright/bench-reporter.ts`.

## Running while authoring

Start a private backend and run against it:

```bash
node perf-benchmarks/app/server/index.mjs --port 5000 --sso-port 5001 &

cd perf-benchmarks/e2e
env -u ELECTRON_RUN_AS_NODE xvfb-run -a /home/user/bench-work/tools/cypress-16.5.0/node_modules/.bin/cypress run \
  --project . --browser /home/user/bench-work/chrome/cft-157.0.8103.78/chrome \
  --config baseUrl=http://localhost:5000 --spec 'cypress/e2e/<area>/*.cy.ts'

FH_APP_PORT=5000 npx playwright test playwright/tests/<area> --workers=1
```

With `--workers=2`, start a second backend on `port + 2`/`port + 3`.

## Component testing

See `ct/README.md`, written by the CT author:

- One deterministic generator for React 18 + TypeScript component libraries of three sizes:

  | Size | Components | Lines of code |
  | --- | --- | --- |
  | S | ≈40 | ≈4k |
  | M | ≈160 | ≈16k |
  | L | ≈480 | ≈48k |

- The same 12 specs for every size.
- Cypress CT projects for webpack 5 + webpack-dev-server 5 on all four versions, Vite 5 on 13/14/15 and Vite 8 on 15/16.
- A Playwright CT 1.62.1 twin.
