# Fernhill Outfitters: test contract

This is the reference that every Cypress spec and Playwright twin in `perf-benchmarks/e2e` is written against. It lists every route, every `data-test` id, every API endpoint, the seed facts a test may rely on and every timing behaviour. If the app and this file disagree, the app is wrong: report it to the app author rather than working around it.

`DESIGN.md` is the contract above this one. `node server/facts.mjs` prints the seed facts below straight from the seed, so they can be re-checked at any time.

## 1. Running it

```bash
cd perf-benchmarks/app
npm install && npm run build                                # once; builds app/dist
node server/index.mjs --port 5000 --sso-port 5001 &         # your private backend
node server/index.mjs --port 5002 --sso-port 5003 &         # second backend for Playwright --workers=2
```

- `--port` (default 4400): the app, reached as `http://localhost:<port>`. Serves `dist`, `/api`, `/images/*`, `/payment-frame.html`, and `index.html` for every other path.
- `--sso-port` (default `port + 1`): FernID, reached as `http://127.0.0.1:<sso-port>`. A different origin, so Cypress needs `cy.origin`.
- `--dist <dir>`: serve a private build instead of `app/dist` (`npx vite build --outDir /home/user/bench-work/scratch/<name>/dist`). The server reads `index.html` once at startup, so restart it after rebuilding.
- `GET /api/health` returns `{ ok: true, port, ssoPort }` and `GET /api/config` returns `{ ssoOrigin }` once the server is listening.
- The server injects `window.__FH_CONFIG__ = { ssoOrigin: "http://127.0.0.1:<sso-port>" }` into `index.html`.

**Environment quirk (Cypress 13.17.0):** this container exports `DISABLE_SNAPSHOT_REQUIRE=1`, which makes the packaged Cypress 13.17.0 binary die at startup with `Error: Cannot find module './start-cypress'`. Unset it as well as `ELECTRON_RUN_AS_NODE`:

```bash
env -u ELECTRON_RUN_AS_NODE -u DISABLE_SNAPSHOT_REQUIRE xvfb-run -a \
  /home/user/bench-work/tools/cypress-<version>/node_modules/.bin/cypress run \
  --project /home/user/cypress/perf-benchmarks/e2e \
  --browser /home/user/bench-work/chrome/cft-157.0.8103.78/chrome \
  --config baseUrl=http://localhost:5000 --spec 'cypress/e2e/<area>/*.cy.ts'

cd perf-benchmarks/e2e && FH_APP_PORT=5000 npx playwright test playwright/tests/<area> --workers=1
```

## 2. Conventions

- **Ids:** every element a test touches has `data-test="<area>-<thing>"`. Repeated items also have `data-id`. In Cypress use `cy.getByTest(id)`; in Playwright `page.getByTestId(id)` (the config sets `testIdAttribute: 'data-test'`). To pick one repeated item use the attribute: `[data-test="product-card"][data-id="1"]`.
- **Inputs carry the id themselves**, so `cy.getByTest('checkout-name').type(…)` and `.check()`/`.select()` work directly. Field errors are separate elements named `<area>-error-<field>`, present only while the error shows.
- **Prices** are formatted with `Intl.NumberFormat('en-US', { style: 'currency' })` in the chosen currency: `$189.99`, `€174.79`, `£150.09`, `$1,031.94`. Elements whose id ends in `-price`, `-total`, `-subtotal`, `-discount` contain only the formatted amount. Shipping cells (`cart-shipping`, `checkout-summary-shipping`, `checkout-shipping-price`, `confirmation-shipping`, `order-detail-shipping`) contain `Free` when the amount is 0.
- **Dates** are formatted in UTC: `Nov 1, 2026`, or `Nov 1, 2026, 12:00 PM UTC` with a time.
- **Document titles** are `<page> · Fernhill Outfitters`; the home page is `Fernhill Outfitters · Gear for every trail`. The middle dot is U+00B7.
- **The app shell renders synchronously** before the `load` event, so global keyboard shortcuts work as soon as `cy.visit`/`page.goto` resolves. Page data still loads asynchronously: assert on an element before relying on its content.
- **The header is not sticky** and toasts let clicks through (`pointer-events: none` except their close button), so neither covers the element a test clicks.
- **Storage keys** (all JSON): `localStorage.fh_cart`, `fh_promo` (a plain string), `fh_prefs`, `fh_recent`, `fh_palette_recent`; `sessionStorage.fh_checkout`, `fh_sso_state`, `fh_sso_next`.

## 3. Timing behaviours

| Behaviour | Value | Mechanism |
| --- | --- | --- |
| Catalog search box (`catalog-search`) → URL `q` | 300 ms debounce | `setTimeout` |
| Catalog min/max price → URL | 300 ms debounce (skipped while `catalog-price-error` shows) | `setTimeout` |
| Admin products search (`admin-products-search`) → URL `q` | 300 ms debounce | `setTimeout` |
| Checkout address autocomplete (`checkout-address1`) | 250 ms debounce after typing, only for 3+ characters | `setTimeout` |
| Notification poll `GET /api/notifications` | once on sign-in/page load, then every 10 000 ms; cleared on sign-out | `setInterval` |
| Toast auto-dismiss | 4 000 ms per toast, at most 4 visible | `setTimeout` |
| Command palette product search | no debounce: one request per keystroke | none |
| Admin orders search/filter/sort | immediate, client-side | none |
| Header search | on submit (Enter or the button) | none |
| SSO sign-in code | single use, valid 5 minutes | server clock |
| Password reset token | single use, valid 1 hour | server clock |

With `cy.clock()` all of these timers are frozen: a debounced field only updates the URL after `cy.tick(300)` (or 250 for the address field), the first notification poll still happens on load, the next after `cy.tick(10000)`, and a toast disappears after `cy.tick(4000)`. React itself does not use timers, so rendering is unaffected.

**Playwright twin of `cy.clock()`:** `page.clock.install()` alone lets time keep flowing in real time, so `runFor(9999)` can already fire a 10 s interval. Freeze it before the page loads (verified):

```ts
await page.clock.install({ time: new Date('2026-11-01T12:00:00Z') })
await page.clock.pauseAt(new Date('2026-11-01T12:00:01Z'))
await page.goto('/')
await page.clock.runFor(10_000)   // the twin of cy.tick(10000)
```

## 4. Routes

| Route | Title | Access | Root `data-test` |
| --- | --- | --- | --- |
| `/` | Fernhill Outfitters · Gear for every trail | all | `home-hero`, `home-featured`, `home-categories` |
| `/login?next=` | Sign in | all (signed in: redirects to `next`) | `login-page` |
| `/sso/callback?code&state` / `?error=access_denied&state` | Signing in | all | `sso-callback` |
| `/forgot-password` | Forgot password | all | `forgot-page` |
| `/reset-password?token=` | Choose a new password | all | `reset-page` |
| `/products?…` | Shop all gear | all | `catalog` |
| `/products/:id` | product name (Product not found) | all | `product-page` (`product-not-found`) |
| `/cart` | Your cart | all | `cart-page` or `cart-empty` |
| `/checkout`, `/checkout/delivery`, `/checkout/payment`, `/checkout/review` | Checkout: Shipping / Delivery / Payment / Review | signed in | `checkout-page` or `checkout-empty` |
| `/orders/:id/confirmation` | Order #<id> confirmed | signed in, own order (admin: any) | `confirmation` |
| `/account` | Profile | signed in | `account-page`, `profile-form`, `avatar` |
| `/account/addresses` | Addresses | signed in | `addresses-page` |
| `/account/orders` | Order history | signed in | `account-orders` |
| `/account/orders/:id` | Order #<id> | signed in | `order-detail` |
| `/account/preferences` | Preferences | signed in | `prefs-form` |
| `/account/data` | Your data | signed in | `data-page` |
| `/admin?range=` | Back office | admin | `admin-dashboard` |
| `/admin/orders` | Orders · Back office | admin | `admin-orders` |
| `/admin/products?page=&q=` | Products · Back office | admin | `admin-products` |
| `/admin/featured` | Featured products · Back office | admin | `admin-featured` |
| `/journal` | Journal | all | `journal` |
| `/journal/:id` | post title | all | `journal-article` |
| `/about` | About us | all | `about` |
| `/faq` | FAQ | all | `faq` |
| `/contact` | Contact us | all | `contact` |
| anything else | Page not found | all | `not-found` |

- **Signed-out access** to a "signed in" or "admin" route redirects (replace) to `/login?next=<encoded path and query>`; while the session check runs, `auth-loading` shows.
- **A signed-in non-admin** on `/admin*` sees `forbidden` (title "Access denied", heading "You don't have access to this page", link `forbidden-home`).
- `/home` redirects to `/`.

## 5. Global chrome

### Header (`header`)

- `header-logo`: link to `/`.
- `main-nav` with `nav-products` (Shop, `/products`), `nav-journal`, `nav-about`, `nav-faq`, `nav-contact`. The current one has class `active`. Hidden below 768 px.
- `header-search` (form, hidden below 768 px) with `header-search-input` and `header-search-submit`. Submitting goes to `/products?q=<trimmed text>` (or `/products` when blank) and clears the input.
- `palette-open`: opens the command palette (hidden below 768 px).
- `header-cart`: link to `/cart`, `aria-label="Cart, N items"`. `header-cart-count` shows the total quantity in the cart and is **absent when the cart is empty**.
- Signed out: `header-login`, a link to `/login?next=<current path and query>`.
- Signed in:
  - `notifications-bell` (`aria-expanded`), with `notifications-badge` showing the unread count. The badge is absent when nothing is unread.
  - `notifications-dropdown` (only while open) contains `notifications-mark-all` (disabled when nothing is unread; marks all read with `POST /api/notifications/read-all`), `notifications-list`, and one `notification-item` button per notification, newest first, with `data-id` and `data-read="true|false"`. Each has `notification-title`, `notification-body` and `notification-time`. Clicking an item marks it read (`POST /api/notifications/:id/read`), closes the dropdown and navigates to its link. When there are none: `notifications-empty` ("No notifications yet"); on a failed first load: `notifications-error`. Escape or a click outside closes it.
  - `user-menu-toggle` shows `user-menu-avatar` (a `<span>` with the initials, "AT", or an `<img>` whose `src` is the uploaded `avatarUrl`) and `user-menu-name` (first name). `user-menu` (only while open) holds `user-menu-email`, `user-menu-account` (`/account`), `user-menu-orders` (`/account/orders`), `user-menu-admin` (`/admin`, admins only) and `user-menu-logout`. Signing out calls `POST /api/auth/logout`, shows the toast "You have been signed out" (info), stops the poll and navigates to `/`, from any page, including signed-in-only ones such as `/account` (it does not end on `/login?next=`).
- **Below 768 px:** `nav-toggle` (hamburger) opens `nav-drawer` (a dialog inside `nav-drawer-backdrop`). It contains `nav-drawer-close`, a search form `nav-drawer-search` (`nav-drawer-search-input`, `nav-drawer-search-submit`) and `nav-drawer-link` items with `data-id` = `products`, `journal`, `about`, `faq`, `contact`, `cart`, and `account` (signed in) or `login` (signed out). The drawer closes on navigation, Escape or a backdrop click.

### Command palette

- **Opening:** Ctrl+K or Meta+K anywhere (a `keydown` listener on `window`), or `palette-open`. Opening always starts with an empty query, and `palette-input` is focused in the next animation frame.
- **Elements:** `palette-backdrop` (a mousedown on it closes), `palette` (dialog), `palette-input` (combobox), `palette-results` (listbox).
- **Groups:** headings `palette-group-recent`, `palette-group-page`, `palette-group-product`.
- **Items:** `palette-item` with `data-kind="recent|page|product"`, `data-id` = `recent:<query>`, `page:<path>` or `product:<id>`, and `aria-selected="true"` on the active one.
- **Empty query:** recent queries (newest first, at most 5), then every page.
- **Typed query:** pages whose label contains it (case-insensitive), then up to 5 products from `GET /api/products?q=<query>&pageSize=5`. One request per keystroke; a response for an older query is ignored. `palette-loading` shows while a product request is pending, `palette-empty` ("No results for “<query>”") when nothing matches, `palette-error` when the request fails.
- **Keys:** ArrowDown/ArrowUp move the selection and wrap around. Every input change resets the selection to the first item. Enter opens the selected item: a page or product navigates and closes the palette, a recent query fills the input. Escape closes.
- **Recent queries:** navigating from a non-empty query saves it to `localStorage.fh_palette_recent` (a JSON array, newest first, at most 5, de-duplicated case-insensitively).
- **Pages**, by label (path): Home (`/`), All products (`/products`), Cart (`/cart`), Checkout (`/checkout`), Account profile (`/account`), Order history (`/account/orders`), Saved addresses (`/account/addresses`), Preferences (`/account/preferences`), Your data (`/account/data`), Journal (`/journal`), About Fernhill (`/about`), FAQ (`/faq`), Contact us (`/contact`). Admins also see Admin dashboard (`/admin`), Admin orders (`/admin/orders`), Admin products (`/admin/products`) and Featured products (`/admin/featured`).

### Toasts

- **Elements:** `toasts` (container, `aria-live`), then per toast `toast` with `data-id` (1, 2, 3… per page load), `data-variant="success|info|error"` and `role` status (or alert for errors), `toast-message` and `toast-close`.
- **Lifetime:** each toast disappears 4 000 ms after it appears, or when `toast-close` is clicked. At most 4 are shown; a fifth drops the oldest.
- **Messages:**

  | Trigger | Message | Variant |
  | --- | --- | --- |
  | Add to cart (card or product page) | `<product name> added to your cart` | success |
  | Add that would pass 10 in one line | `You can buy up to 10 of <product name>` | info |
  | Remove a cart line | `Removed <product name> from your cart` | info |
  | Password sign-in | `Welcome back, <first name>!` | success |
  | FernID sign-in | `Signed in with FernID as <full name>` | success |
  | Sign out | `You have been signed out` | info |
  | Review published | `Thanks! Your review has been published.` | success |
  | Profile saved | `Profile saved` | success |
  | Avatar uploaded | `Profile photo updated` | success |
  | Address deleted | `Deleted “<label>”` | info |
  | Address set as default | `“<label>” is now your default address` | success |
  | Admin bulk ship | `Marked <n> orders as shipped` (`1 order` when n = 1) | success |
  | Admin inline status | `Order #<id> marked as <status>` | success |
  | Admin product created | `Created “<name>”` | success |
  | Admin price saved | `Updated the price of <name>` | success |
  | Admin product deleted | `Deleted “<name>”` | info |
  | Featured order saved | `Featured order saved` | success |
  | API failures in admin and account actions | the API's `error` message | error |

### Footer (`footer`)

- **Links:** `footer-products`, `footer-journal`, `footer-about`, `footer-faq`, `footer-contact`.
- **Newsletter:** `newsletter-form` with `newsletter-email` and `newsletter-submit`.
  - An invalid email shows `newsletter-error` "Enter a valid email address" without a request.
  - Otherwise `POST /api/newsletter`. Success shows `newsletter-success` "Thanks! Check your inbox for a welcome email." and clears the input.
  - An address that is already subscribed shows `newsletter-error` "You're already subscribed." (`ava.thompson@example.com` is subscribed in the seed).

## 6. Pages

### Home `/`

- **Hero:** `home-hero`, `home-hero-title` ("Gear for every trail"), `home-hero-cta` (Shop all gear, `/products`), `home-hero-journal` (`/journal`).
- **Featured:** `home-featured`.
  - While loading: `home-featured-loading` (8 skeleton cards).
  - On error: `home-featured-error` with `home-featured-retry`.
  - Loaded: `home-featured-grid` with 8 `product-card` elements in the featured order (§8). `home-featured-all` links to `/products`.
- **Categories:** `home-categories` with 8 `home-category` links, `data-id` = category name in the order Jackets, Footwear, Packs, Tents, Sleeping, Climbing, Accessories, Kitchen, `href="/products?category=<name>"`, each with `home-category-count` ("114 products").

### Product card (`product-card`, `data-id` = product id; used on the home page and in the catalog)

- `product-card-link` (the image link) and `product-card-image` (`loading="lazy"`).
- `product-card-category` and `product-card-name` (a link to `/products/:id`).
- `product-card-rating`: has `data-rating` (empty when there are no reviews) and reads "4.2 (37)", or "No reviews yet".
- `product-card-price`: the lowest variant price. When variants differ, the visible text is "From " followed by the price; the `product-card-price` element itself holds only the amount.
- `product-card-add`: "Add to cart", adding the default variant (the first in-stock one, `defaultVariantId` in the API) with quantity 1. On a product with no stock it is disabled and reads "Out of stock".

### Sign in `/login`

- **Fields:** `login-form`, `login-email`, `login-password`, `login-toggle-password` (a button: `aria-pressed`, text Show or Hide, switches the password input between `type="password"` and `type="text"`), `login-remember` (checkbox: on gives a 30-day cookie, off a session cookie), `login-forgot` (`/forgot-password`), `login-submit` (reads "Signing in…" and is disabled while pending), `login-sso` (Sign in with FernID).
- **Client-side errors** (no request is sent):
  - `login-error-email`: "Enter your email address" or "Enter a valid email address".
  - `login-error-password`: "Enter your password".
- **Server errors** appear in `login-error`, with `data-status` = the HTTP status:
  - 401: "Incorrect email or password."
  - 423: "Too many failed sign-in attempts. This account is locked. Reset your password to unlock it.", plus a `login-locked-reset` link.
- **Success:** the toast `Welcome back, <first name>!`, then a replace-navigation to `next`. `next` defaults to `/account`; only paths starting with `/` (not `//`) are accepted.

### FernID single sign-on

1. `login-sso` saves a random `state` in `sessionStorage.fh_sso_state` and the `next` path in `fh_sso_next`, then navigates to `http://127.0.0.1:<sso>/authorize?client_id=fernhill&redirect_uri=http://localhost:<port>/sso/callback&state=<state>`.
2. FernID (server-rendered, title "Sign in · FernID") shows `sso-form` with `sso-email`, `sso-password`, `sso-submit` (Sign in) and `sso-cancel` (Cancel). There is no HTML `required`; all validation is on the server.
   - Empty fields re-render with `sso-error` "Enter your email and password." (HTTP 401).
   - Bad credentials give `sso-error` "Incorrect email or password." (401), keeping the email.
   - A locked account gives `sso-error` "This account is locked. Reset your password on Fernhill to unlock it." FernID failures don't count towards the lockout.
   - A wrong `client_id`, a `redirect_uri` other than `http://localhost:<port>/sso/callback`, or a missing `state` gives 400 with `sso-invalid-request`.
   - FernID keeps no session of its own, so every visit shows the form.
3. Success: a 302 redirect to `/sso/callback?code=<code>&state=<state>`. The SPA checks `state` against `sessionStorage`, posts the code to `POST /api/auth/sso` (which sets a 30-day `fh_session` cookie), shows the toast `Signed in with FernID as <full name>` and replace-navigates to `fh_sso_next`.
4. Cancel: a 302 redirect to `/sso/callback?error=access_denied&state=<state>`.

`/sso/callback` (`sso-callback`) shows `sso-callback-loading` while it works. On failure it shows `sso-callback-error` and `sso-callback-retry` (a link to `/login`). The error's `data-kind` is one of:

| `data-kind` | Message |
| --- | --- |
| `cancelled` | Sign-in with FernID was cancelled. |
| `state` | We couldn't verify this sign-in request. Please try again. (state missing or different from `sessionStorage`) |
| `code` | This sign-in link has expired. Please try again. (the code was rejected) |

### Password reset

- **`/forgot-password`** (`forgot-page`): `forgot-form`, `forgot-email`, `forgot-submit`, `forgot-back` (`/login`).
  - Client-side, `forgot-error-email` shows "Enter your email address" or "Enter a valid email address".
  - Submitting always replaces the form with `forgot-success`: "If an account exists for <email>, we've sent a link to reset your password. It expires in 1 hour."
  - For a real account, the outbox gets the email "Reset your Fernhill password", whose `links[0]` is `http://localhost:<port>/reset-password?token=<40 hex chars>`.
- **`/reset-password?token=`** (`reset-page`): `reset-form`, `reset-password`, `reset-confirm`, `reset-submit`.
  - Client-side errors: `reset-error-password` "Use at least 8 characters"; `reset-error-confirm` "Re-enter your new password" or "Passwords don't match".
  - A bad, used or expired token (or a missing `token`, checked before submit) shows `reset-error` "This reset link is invalid or has already been used.", plus a `reset-request-new` link.
  - Success shows `reset-success` and `reset-login`. The new password works at once, and a successful reset also clears the account's lockout.

### Catalog `/products`

The URL is the state. These query parameters are read and written; default values are left out of the URL:

| Parameter | Values | Default (omitted) |
| --- | --- | --- |
| `q` | free text, as typed | (none) |
| `category` | repeated: `?category=Tents&category=Packs` | (none) |
| `minPrice`, `maxPrice` | numbers, inclusive, compared with the lowest variant price | (none) |
| `sort` | `relevance`, `price-asc`, `price-desc`, `rating`, `newest` | `relevance` |
| `page` | 1-based | `1` |
| `pageSize` | `24`, `48`, `96` | `24` |

Parameters are written in the order `q`, `category`, `minPrice`, `maxPrice`, `sort`, `page`, `pageSize`, for example `?q=tent&category=Tents&sort=price-asc&pageSize=48`. Every filter change pushes a history entry and resets `page`.

- **Filters:** `catalog-filters`.
  - `catalog-search` (300 ms debounce).
  - `catalog-categories` with 8 `catalog-category` checkboxes (`data-id` and `value` = category). Each label has `catalog-category-count`, the facet count for the current `q` and price filters, ignoring the category filter. A checkbox changes state with the click itself, before the URL update renders, so Playwright's `check()`/`uncheck()` can verify it; the URL lists categories in the order they were checked.
  - `catalog-min-price` and `catalog-max-price` (number inputs, 300 ms debounce). While `catalog-price-error` shows ("Min price can't be more than max price", "Enter a valid minimum price", "Enter a valid maximum price"), the URL isn't updated.
  - `catalog-clear-filters` (shown when q, category or price is set): clears them but keeps `sort` and `pageSize`.
- **Heading:** `catalog-query` holds the trimmed `q` inside "Results for “…”"; without a query the heading reads "Shop all gear".
- **Results bar:**
  - `catalog-result-count`: "Showing 1–24 of 1,000 products" (an en dash), empty when there are no results.
  - `catalog-sort` (select, option values as above; labels Best match, Price: low to high, Price: high to low, Top rated, Newest).
  - `catalog-page-size` (select 24/48/96).
- **States:**
  - Loading: `catalog-skeleton` (12 skeleton cards; shown on every fetch).
  - Error: `catalog-error` with `catalog-retry`.
  - Empty: `catalog-empty` ("No products match your filters") with `catalog-empty-clear`.
  - Results: `catalog-grid` of `product-card`.
- **Pagination:** `catalog-pagination` with `catalog-page-prev` and `catalog-page-next` (disabled at the ends), `catalog-page` buttons (`data-id` = page number, `aria-current="page"` on the current one; shown are 1, the last, and the current ±1) and `catalog-page-status` ("Page 2 of 42"). Changing page scrolls to the top.
- **Sorting:**
  - `relevance` with a query: a name starting with the query scores 3, a word in the name starting with it 2, the name containing it 1, the category or description containing it 0.5. Products scoring 0 are excluded; ties go by id.
  - `relevance` without a query: id ascending, so page 1 is products 1–24.
  - `price-*`: by lowest variant price, then id.
  - `rating`: by average rating descending (no reviews sort last), then review count descending, then id.
  - `newest`: by `createdAt` descending.

### Product detail `/products/:id`

- **States:**
  - `product-loading` while loading.
  - `product-not-found` (with `product-not-found-back`) for an unknown or non-numeric id (API 404).
  - `product-error` with `product-retry` for other failures.
  - Loaded: `product-page` with `data-id`.
- **Breadcrumbs:** `breadcrumbs` holds `breadcrumb-home` (`/`), `breadcrumb-products` (`/products`, text "Shop"), `breadcrumb-category` (`/products?category=<category>`) and `breadcrumb-current` (the product name, `aria-current="page"`).
- **Header and gallery:**
  - `product-category`, `product-title`, `product-description`.
  - `product-rating-link` contains `product-rating` (stars, `data-rating`).
  - `product-gallery`: `product-main-image` has `data-index` (1-based) and `src` `/images/products/<id>/<n>.svg`. The `product-thumb` buttons (`data-id` = 1…n, `aria-pressed`) switch the main image and are only shown when there are 2+ images.
- **Buy box** (`product-buy-box`):
  - `product-price` (the selected variant's price).
  - `product-stock`, with `data-state` and text:

    | `data-state` | Text |
    | --- | --- |
    | `in-stock` | In stock |
    | `low-stock` | Only N left (stock ≤ 5) |
    | `out-of-stock` | Out of stock |

  - `product-sku`: only the SKU, for example `FH-0001-S-SLT`.
  - One `<select>` per option, `product-option-<option name in lowercase>`: `product-option-size`, `product-option-color`, `product-option-capacity` or `product-option-length`. An option value is `disabled` when no in-stock variant has it together with the other current selections; its label then reads "L (out of stock)" while the `value` stays "L". Picking a value that has no in-stock combination with the other selections switches the others to the first in-stock variant with that value.
  - The initial selection is the first in-stock variant (product 1: S / Slate).
  - Quantity: `product-qty-decrease`, `product-qty` (a number input; typed values are clamped) and `product-qty-increase`. The range is 1 to min(10, stock of the selected variant); the buttons disable at the bounds, and changing variant clamps the quantity.
  - `product-add-to-cart` ("Add to cart"; disabled and reading "Out of stock" when the variant has no stock) adds the quantity to the cart line for that variant (capped at 10 per line) and shows the toast.
- **Recently viewed:** each product page view stores the id at the front of `localStorage.fh_recent` (a JSON array of numbers, de-duplicated, at most 8). `recently-viewed` lists the other stored products as `recently-viewed-item` (`data-id`), newest first, and is absent when there are none.
- **Reviews** (`reviews`):
  - Summary: `reviews-average` ("4.2", or "—" without reviews), `reviews-total` ("37 reviews"), and `reviews-histogram` with 5 `reviews-histogram-row` (`data-id` 5…1), each holding `reviews-histogram-count`.
  - `reviews-sort` (select `newest` (default), `oldest`, `highest`, `lowest`; only shown when the product has reviews).
  - `reviews-list` (`aria-busy` while a page loads) of 10 per page. Each `review-item` (`data-id` = review id) has `review-rating` (`data-rating`), `review-title`, `review-author` ("Sofia M."), `review-date`, `review-body` and, for verified buyers, `review-verified`.
  - `reviews-pagination` with `reviews-prev`, `reviews-page-status` ("Page 1 of 4") and `reviews-next`.
  - States: `reviews-loading` on first load, `reviews-empty` ("No reviews yet. Be the first to share your experience."), `reviews-error` with `reviews-retry`.
- **Writing a review:**
  - Signed out: `review-login-prompt` with `review-login-link` (`/login?next=%2Fproducts%2F<id>`, the path encoded like every other `next`).
  - Signed in: `review-form` with five radio inputs `review-form-rating` (`data-id`/`value` 1–5), `review-form-title`, `review-form-body` and `review-form-submit` ("Publishing…" while pending).
  - Client-side errors: `review-form-error-rating` "Choose a rating from 1 to 5 stars", `review-form-error-title` "Give your review a title" (under 3 characters), `review-form-error-body` "Tell us a bit more (at least 20 characters)". Other failures show in `review-form-error`.
  - Success: the toast, the form resets, the list reloads at sort `newest`, page 1, with the new review first, and the average, total and histogram update.

### Cart `/cart`

- **The cart:** `localStorage.fh_cart` holds `[{ productId, variantId, qty }]` (qty 1–10). The page re-sends `POST /api/cart/quote` with `{ lines, promoCode, shippingMethod }` on every change. Quantities and removals show at once; the money values update when the quote returns.
- **Empty cart:** `cart-empty` ("Your cart is empty") with `cart-continue-shopping` (`/products`).
- **Lines:**
  - `cart-page`, `cart-lines`.
  - First quote load: `cart-loading`; first quote failure: `cart-error` with `cart-retry`.
  - Each `cart-line` (`data-id` = variant id, `data-product-id`) has `cart-line-image`, `cart-line-name` (a link), `cart-line-options` ("Size: S · Color: Slate"; absent for products without options), `cart-line-price` (unit price), `cart-line-decrease` (disabled at 1), `cart-line-qty` (text), `cart-line-increase` (disabled at 10), `cart-line-total` and `cart-line-remove`.
  - `cart-line-warning` shows when the quantity is more than the stock: "Only N left. Reduce the quantity to check out." or "This size is now out of stock."
  - A line whose product or variant no longer exists renders as `cart-line-unavailable` with its own `cart-line-remove`.
- **Summary** (`cart-summary`, `data-state="loading|ready|error"`):
  - Promo codes: `cart-promo-form` with `cart-promo-input` and `cart-promo-apply` ("Applying…" while pending). An empty input shows `cart-promo-error` "Enter a promo code" without a request; otherwise `POST /api/cart/promo`, whose errors show in `cart-promo-error` ("This code has expired" for 400, "Code not found" for 404).
  - An applied code replaces the form with `cart-promo-applied`, containing `cart-promo-code` (upper-case code) and `cart-promo-remove`. The code is stored in `localStorage.fh_promo` and also applies at checkout. Codes are case-insensitive.
  - `cart-promo-invalid` shows the quote's `promoError` when the stored code is no longer valid.
  - `cart-shipping-method` (select `standard` (default), `express`, `overnight`) is an estimate only; checkout has its own choice.
  - `cart-totals`: `cart-item-count` ("3 items"), `cart-subtotal`, `cart-discount` (only when the discount is above 0; shown as "−$9.00" with the amount alone in the element), `cart-shipping` ("Free" or a price) and `cart-total`.
  - `cart-free-shipping-hint` ("Free standard shipping on orders over $100.00.") shows while standard shipping is charged.
  - `cart-checkout` goes to `/checkout`; it is disabled until a quote has loaded and while any line is unavailable. `cart-keep-shopping` links to `/products`.

### Checkout `/checkout` (signed in)

- **Layout:** `checkout-page`; `checkout-steps` holds 4 `checkout-step` items (`data-id` `shipping|delivery|payment|review`, `data-state` `complete|current|upcoming`, `aria-current="step"` on the current one).
- **State:** form state lives in `sessionStorage.fh_checkout`, so back links, the browser back button and a reload keep everything entered.
- **Guards:** opening a later step without finishing the earlier ones redirects (replace) to the first unfinished one. An empty cart shows `checkout-empty` with `checkout-empty-shop`.
- **Summary** (on every step): `checkout-summary` (`data-state`) holds `checkout-summary-line` (`data-id` = variant id), `checkout-summary-subtotal`, `checkout-summary-discount` (only when above 0), `checkout-summary-shipping` (follows the chosen delivery method) and `checkout-summary-total`.

1. **Shipping** (`/checkout`, `checkout-shipping-form`). No field is prefilled.
   - `checkout-saved-address`: a select, shown when the user has saved addresses. The first option, `""`, is "Enter a new address"; the others have the address id as their value. Choosing one fills name, phone, address1, address2, city, state, zip and country (not email).
   - Fields: `checkout-name`, `checkout-email`, `checkout-phone`, `checkout-address1`, `checkout-address2` (optional), `checkout-city`, `checkout-country` (select `US`, `CA`; default `US`; changing it clears the state), `checkout-state` (select of 2-letter codes; first option `""` "Select a state", or "Select a province" for Canada; 51 US entries including DC, 13 Canadian), `checkout-zip`.
   - **Address autocomplete:** typing into `checkout-address1` waits 250 ms, then requests `GET /api/address/suggest?q=<text>` for 3+ characters (`checkout-address-loading` meanwhile). Up to 5 `checkout-address-suggestion` items (`data-id`) appear in `checkout-address-suggestions`. A click, or ArrowDown/ArrowUp then Enter, fills address1, city, state, zip and country. Escape or blur closes the list, a search that finishes after the field has lost focus leaves it closed (so it never covers the next fields), and filling from a suggestion does not search again.
   - `checkout-continue-shipping` validates everything (focusing the first invalid field) and goes to delivery. `checkout-back-to-cart` returns to the cart. The errors:

     | Field error | Message |
     | --- | --- |
     | `checkout-error-name` | Enter your full name |
     | `checkout-error-email` | Enter your email address / Enter a valid email address |
     | `checkout-error-phone` | Enter a phone number / Enter a phone number with at least 10 digits |
     | `checkout-error-address1` | Enter a street address |
     | `checkout-error-city` | Enter a city |
     | `checkout-error-state` | Choose a state / Choose a province |
     | `checkout-error-zip` | Enter a ZIP code / Enter a valid ZIP code (US `12345` or `12345-6789`; CA `A1A 1A1`) |
     | `checkout-error-country` | Choose a country |

2. **Delivery** (`/checkout/delivery`, `checkout-delivery-form`): radios come from `GET /api/shipping/rates?subtotal=<subtotal − discount>` (`checkout-rates-loading` meanwhile; `checkout-rates-error` with `checkout-rates-retry` on failure).
   - `checkout-shipping-methods` holds three radio inputs `checkout-shipping-method` (`data-id`/`value` `standard|express|overnight`; `standard` is preselected), each with a `checkout-shipping-price` (`data-id`): Standard "$5.99" or "Free", Express "$14.99", Overnight "$29.99".
   - `checkout-back` goes to `/checkout`; `checkout-continue-delivery` goes on.
3. **Payment** (`/checkout/payment`, `checkout-payment-form`):
   - `checkout-payment-frame` is a same-origin `<iframe src="/payment-frame.html">`. Its body is empty until `DOMContentLoaded` builds the whole form, so `its('0.contentDocument.body').should('not.be.empty')` means the fields are ready. The iframe body then also has `data-ready="true"`.
   - Inside the iframe: `payment-form` with `payment-card-number`, `payment-expiry` (`MM/YY`), `payment-cvc` and `payment-name`, each with an error `payment-error-number`, `payment-error-expiry`, `payment-error-cvc` or `payment-error-name` (present but `hidden` while empty). Also `payment-submit` ("Pay", "Processing…" while pending), `payment-error` (a banner for server errors) and `payment-success` ("Visa ending in 4242 verified").
   - Validation in the frame: a Luhn check on the card number (spaces and dashes allowed; 12–19 digits); the expiry must be MM/YY and the month must not have ended in the real current date; CVC is 3–4 digits; the name needs 2+ characters. Messages: "Enter your card number", "Your card number is invalid", "Enter the expiry date", "Enter the expiry date as MM/YY", "Your card has expired", "Enter the 3 or 4 digit security code", "Enter the name on the card".
   - Pay calls `POST /api/payments/tokenize`, then `window.parent.postMessage({ type: 'payment:tokenized', token, brand, last4 }, origin)`. The page then shows `checkout-payment-status` "Visa ending in 4242 is ready to use".
   - `checkout-continue-payment` ("Review order") without a token shows `checkout-error-payment` "Enter your card details and press Pay to continue". `checkout-back` goes to delivery.
4. **Review** (`/checkout/review`, `checkout-review`):
   - `checkout-review-address` (with `checkout-edit-shipping`), `checkout-review-delivery` (holds `checkout-review-shipping-method`, e.g. "Express"; with `checkout-edit-delivery`), `checkout-review-payment` ("Visa ending in 4242"; with `checkout-edit-payment`), and `checkout-review-line` (`data-id`) items with `checkout-review-line-total`.
   - `checkout-place-order` ("Placing order…" and disabled while pending) calls `POST /api/orders`.
   - Success clears the cart, promo and checkout state and replace-navigates to `/orders/<id>/confirmation`.
   - Failure shows `checkout-error` with `data-status`:
     - 402: "Your card was declined." with `checkout-error-payment-link` (`/checkout/payment`). The declined token stays selected, so placing again declines again.
     - 409, 422: the API's message.

### Order confirmation `/orders/:id/confirmation` and order detail `/account/orders/:id`

- **Confirmation** (`confirmation`):
  - `confirmation-title` "Thank you, <first name of the shipping name>!", `confirmation-order-id` (digits only, e.g. "1501"), `confirmation-email`, `confirmation-status` ("pending").
  - Lines `confirmation-line` (`data-id` = variant id), `confirmation-address`, `confirmation-shipping-method`, `confirmation-payment`, `confirmation-subtotal`, `confirmation-discount` (above 0 only), `confirmation-shipping` and `confirmation-total`.
  - Links `confirmation-view-order` (`/account/orders/<id>`) and `confirmation-continue` (`/products`).
  - States: `confirmation-loading`, `confirmation-not-found` (404), `confirmation-error` with `confirmation-retry`.
- **Order detail** (`order-detail`, `data-id`): `order-detail-back`, `order-detail-id`, `order-detail-status`, and the same `-line`, `-address`, `-shipping-method`, `-payment`, `-subtotal`, `-discount`, `-shipping`, `-total` suffixes with the `order-detail` prefix. States: `order-detail-loading`, `order-detail-not-found`, `order-detail-error` with `order-detail-retry`.

### Account `/account*` (signed in)

- **Layout:** `account-page`; `account-email`; `account-nav` with `account-nav-profile`, `account-nav-addresses`, `account-nav-orders`, `account-nav-preferences` and `account-nav-data` (the current one has class `active`).
- **Profile** (`/account`): `profile-form` with `profile-name`, `profile-email` (read-only), `profile-phone`, `profile-bio`, `profile-bio-count` ("59/280" for the seed bio) and `profile-newsletter` (checkbox).
  - No field is empty in the seed for Ava: name "Ava Thompson", phone "(503) 555-0142", bio "Weekend peak bagger and camp-coffee snob based in Portland.", newsletter checked.
  - `profile-save` sends `PUT /api/me`, then shows the toast "Profile saved" and updates the header name.
  - `profile-cancel` ("Discard changes", a `type="button"`) puts every field back to the saved profile and clears the errors without a request. It is disabled while the form matches the saved profile and while a save is pending.
  - Errors: `profile-error-name` "Enter your full name"; `profile-error-phone` "Enter a phone number with at least 10 digits" (the phone is optional); `profile-error-bio` "Keep your bio to 280 characters or fewer".
- **Avatar** (same page, `avatar`): `avatar-placeholder` (the initials "AT") until an upload succeeds, then `avatar-preview` (an `<img>`, `src="/api/avatars/<userId>?v=…"`).
  - Two ways in: `avatar-input` (a visible `<input type="file">`) and `avatar-dropzone` (handles `dragenter`, `dragover` and `drop`, and reads `dataTransfer.files[0]`; `data-dragover="true"` while dragging over it).
  - Both send the raw file body to `POST /api/me/avatar` with `Content-Type` = the file's type. `avatar-uploading` shows while it runs; success shows the toast "Profile photo updated".
  - Server errors show in `avatar-error`: 413 "Images must be 2 MB or smaller" for over 2 MB (checked first); 415 "Choose a PNG, JPEG, GIF or WebP image" for any other type, or bytes that don't match the declared PNG, JPEG, GIF or WebP signature.
- **Addresses** (`/account/addresses`, `addresses-page`):
  - `addresses-list` of `address-card` (`data-id` = address id, `data-default="true|false"`). Each has `address-label`, `address-text`, `address-default-badge` (default only) and `address-set-default` (non-default only).
  - Deleting is two-step: `address-delete`, then `address-delete-confirm` or `address-delete-cancel`. Deleting the default makes the next remaining address the default.
  - States: `addresses-loading`, `addresses-error` with `addresses-retry`, `addresses-empty`.
  - **CSV import** (`addresses-import`): `addresses-import-input` (a visible file input) posts the file's text as `text/csv` to `POST /api/me/addresses/import`. `addresses-import-loading` shows meanwhile, then `addresses-import-result` (`data-imported`, `data-errors`) with `addresses-import-summary`: "Imported 3 addresses" or "Imported 1 address, 3 rows skipped". Each skipped row is an `addresses-import-error` (`data-id` = line number) reading "Line 3: Unknown state "ZZ"" inside `addresses-import-errors`. The list updates in place.
- **Order history** (`/account/orders`, `account-orders`): `account-orders-table` with an `account-order-row` per order (`data-id`, `data-status`), newest first. Each has `account-order-link` ("#1497", to `/account/orders/1497`), `account-order-date`, `account-order-status` (lower-case status text) and `account-order-total`. States: `account-orders-loading`, `account-orders-empty`, `account-orders-error` with `account-orders-retry`.
- **Preferences** (`/account/preferences`, `prefs-form`): every change applies at once and is saved to `localStorage.fh_prefs` as `{ theme, currency, compact }` (default `{ "theme": "system", "currency": "USD", "compact": false }`). After the first change, `prefs-saved` reads "Preferences saved".
  - Theme: radios `prefs-theme-light`, `prefs-theme-dark` and `prefs-theme-system`. `<html data-theme>` holds the chosen value as written; system uses the OS colour scheme.
  - Currency: `prefs-currency` (select `USD`, `EUR`, `GBP`). Every price on every page is converted at fixed rates (EUR 0.92, GBP 0.79) and rounded to cents. `prefs-currency-example` shows what $100.00 becomes. Prices are still charged in USD.
  - Compact mode: `prefs-compact` (checkbox) toggles `body.compact`.
- **Your data** (`/account/data`, `data-page`): two plain `<a download>` links, so the browser downloads them.
  - `data-export-json` → `GET /api/me/export.json`, saved as `fernhill-export-<userId>.json` (Ava: `fernhill-export-1.json`).
  - `data-export-orders` → `GET /api/me/orders.csv`, saved as `fernhill-orders-<userId>.csv`.

### Back office `/admin*` (admin)

- **Layout:** `admin-page`; `admin-nav` with `admin-nav-dashboard`, `admin-nav-orders`, `admin-nav-products` and `admin-nav-featured`.
- **Dashboard** (`/admin`, `admin-dashboard`):
  - `admin-range`: a select of `7d`, `30d` (default) and `90d`, mirrored in `?range=` (pushes history).
  - `admin-kpis` holds 4 `admin-kpi` cards, `data-id` `revenue|orders|aov|customers`, each with `admin-kpi-value` and `admin-kpi-delta`. The delta reads "+1.3% vs previous period", or "—" when the previous period is 0, and has `data-trend` `up|down|flat`.
  - `admin-sales-chart`: a `<canvas>` with `data-points` = days in the range, `data-total` = the summed revenue (two decimals, USD), and an `aria-label` summary.
  - `admin-status-counts` holds 5 `admin-status-count` (`data-id` = status) with the number of orders in each status, cancelled included.
  - States: `admin-stats-loading`, `admin-stats-error` with `admin-stats-retry`.
- **Orders** (`/admin/orders`, `admin-orders`): every order is rendered at once in `admin-orders-table` (500 rows in the seed; no virtualisation).
  - Each `admin-orders-row` (`data-id`, `data-status`) has `admin-orders-select` (checkbox), `admin-orders-id` ("#1500"), `admin-orders-date`, `admin-orders-customer` (name and email), `admin-orders-items`, `admin-orders-total` and `admin-orders-row-status` (a select of the 5 statuses).
  - Changing a row's status sends `PATCH /api/admin/orders/:id` and shows the toast "Order #<id> marked as <status>"; on failure it reverts and shows an error toast.
  - `admin-orders-search` filters immediately by order number, customer name or email (case-insensitive substring). `admin-orders-status` is a select: `all` (default) or one status. `admin-orders-count` reads "Showing 10 of 500 orders". `admin-orders-empty` shows when nothing matches.
  - **Sorting:** the header buttons `admin-orders-sort` (`data-id` `id|date|customer|items|total|status`) sort the table; their `<th>` has `aria-sort`. The default is id descending. A new column sorts ascending, and clicking the sorted column reverses it. Ties break by id in the same direction.
  - **Selection:** `admin-orders-select-all` selects or clears every visible (filtered) row; it is indeterminate when only some are selected. `admin-orders-selected-count` reads "3 selected" (the selection survives filter changes). `admin-orders-bulk-ship` ("Mark as shipped", disabled with no selection) sends `PATCH /api/admin/orders/bulk` with `{ ids, status: 'shipped' }`, shows the toast and clears the selection.
  - **Export:** `admin-orders-export` is an `<a download href="/api/admin/orders.csv?status=&q=">` for the current filter; the file is `fernhill-admin-orders-<status|all>.csv`.
  - States: `admin-orders-loading`, `admin-orders-error` with `admin-orders-retry`.
- **Products** (`/admin/products`, `admin-products`):
  - **Create form** (`admin-product-form`): `admin-product-name`, `admin-product-category` (select; `""` = "Choose a category"), `admin-product-price`, `admin-product-stock`, `admin-product-description` (optional) and `admin-product-submit`. Errors: `admin-product-error-name` ("Enter a product name (at least 3 characters)", or from the server "A product with this name already exists"), `admin-product-error-category` "Choose a category", `admin-product-error-price` "Enter a price between 0.01 and 9999.99", `admin-product-error-stock` "Enter a whole number of units". A new product gets the next id (1001 in the seed), one default variant (`<id>-default`, SKU `FH-<id>`), and appears first on page 1.
  - **Table:** `admin-products-table`, 50 rows per page, id descending. Each `admin-products-row` (`data-id`) has `admin-products-id`, `admin-products-name`, `admin-products-category`, `admin-products-price` (lowest variant price) with `admin-products-edit-price`, `admin-products-stock` (stock summed over all variants), and `admin-products-delete`.
  - **Edit price:** `admin-products-edit-price` turns the cell into `admin-products-price-input` (Enter saves, Escape cancels), `admin-products-price-save`, `admin-products-price-cancel` and `admin-products-price-error`. Saving sets every variant to the new price.
  - **Delete:** `admin-products-delete`, then `admin-products-delete-confirm` or `admin-products-delete-cancel`. Deleting a featured product fails with 409 and the error toast "Featured products can't be deleted. Remove it from the featured list first."
  - **Search and paging:** `admin-products-search` (300 ms debounce; matches the name or an exact id; mirrored in `?q=`), `admin-products-count` ("1,000 products"), `admin-products-prev`, `admin-products-next`, `admin-products-page-status` ("Page 1 of 20"; the page is in `?page=`). `admin-products-empty` shows when nothing matches.
  - States: `admin-products-loading`, `admin-products-error` with `admin-products-retry`.
- **Featured** (`/admin/featured`, `admin-featured`):
  - `admin-featured-list` (`<ol>`) holds 8 `admin-featured-item` (`data-id` = product id, `draggable="true"`, `tabindex="0"`, `data-dragging`), each with `admin-featured-position` (1–8) and `admin-featured-name`.
  - **Drag and drop:** dropping item A on item B moves A into B's position, and the items in between shift by one. Dropping the first on the third gives 14, 27, 1, 101, …. The drop handler reads the dragged id from `dataTransfer.getData('text/plain')` (set on `dragstart`), falling back to the item that last got `dragstart`, so `trigger('dragstart', { dataTransfer })` then `trigger('drop', { dataTransfer })` with one shared `new DataTransfer()` works, as does Playwright's `dragTo`.
  - **Keyboard:** Alt+ArrowUp and Alt+ArrowDown on a focused item move it one place and keep the focus on it. `admin-featured-announce` (visually hidden) announces the move.
  - `admin-featured-status` "Unsaved changes" shows while the order differs from the saved one. `admin-featured-reset` and `admin-featured-save` are disabled unless there are changes. Saving sends `PUT /api/admin/featured` with `{ ids }` and shows the toast.
  - States: `admin-featured-loading`, `admin-featured-error` with `admin-featured-retry`.

### Journal, content pages and errors

- **Journal** (`/journal`, `journal`):
  - `journal-list` of `journal-post` (`data-id`), each with `journal-post-title` (a link to `/journal/<id>`), `journal-post-author`, `journal-post-date` and `journal-post-excerpt`.
  - The first page of 20 loads on mount. Later pages load when `journal-sentinel` (a 1 px element below the list) intersects the viewport (`IntersectionObserver`, no root margin). After each page the sentinel moves below the viewport, so every further page needs another scroll to the bottom.
  - `journal-loading` shows while a page loads; `journal-error` with `journal-retry` on failure. After the last page, `journal-end` reads "You're all caught up" and the sentinel is removed.
  - `journal-back-to-top` (fixed, bottom-left) shows while `window.scrollY > 800`. It scrolls to the top, smoothly unless the user prefers reduced motion; with `cy.scrollTo`, assert on `scrollY` with a retrying assertion.
- **Journal post** (`/journal/:id`, `journal-article`): `journal-back`, `journal-article-title`. States: `journal-article-loading`, `journal-post-not-found`, `journal-article-error` with `journal-article-retry`.
- **About** (`/about`, `about`): `about-values` (3 list items) and `about-contact`.
- **FAQ** (`/faq`, `faq`): 10 `faq-item` (`data-id` 1–10, `data-open`). Each has a `faq-question` button (`aria-expanded`) and a `faq-answer` region (the `hidden` attribute while closed). Items open and close independently; all start closed. The first question is "How long does shipping take?".
- **Contact** (`/contact`, `contact`): `contact-form` with `contact-name`, `contact-email`, `contact-topic` (select: `""` "Choose a topic", then `order`, `product`, `returns`, `other`), `contact-message` and `contact-submit`.
  - Errors: `contact-error-name` "Enter your name", `contact-error-email` "Enter a valid email address", `contact-error-topic` "Choose a topic", `contact-error-message` "Tell us a little more (at least 20 characters)". Server failures show in `contact-error`.
  - Success replaces the form with `contact-success` ("Thanks, <first name>! We'll reply within 1 business day. Your reference is FH-10001.") and `contact-ticket` ("FH-10001" for the first message after a reset, then FH-10002…). `contact-another` brings the form back. The outbox gets "We received your message [FH-10001]".
- **404:** `not-found` ("Page not found") with `not-found-home`.

## 7. API

- **Format:** JSON in, JSON out, unless noted. Errors are `{ error: string }`, plus `fields: { <field>: message }` for 422s. Every `/api` response has `Cache-Control: no-store`, and unknown `/api` routes return 404.
- **Sessions:** the `fh_session` cookie is `HttpOnly; SameSite=Lax; Path=/`, with `Max-Age` 30 days when `remember` is true (session-only otherwise). Its value is a signed `{ uid, role }` with a fixed secret, so it stays valid across `POST /api/test/reset` and works on every backend instance.
- **Auth failures:** "auth" endpoints return 401 `{ error: 'Not signed in' }` without a valid session; "admin" endpoints also return 403 `{ error: 'Forbidden' }` for customers.

**User object:** `{ id, name, email, role: 'customer'|'admin', phone, bio, newsletter, avatarUrl|null, createdAt }`.
**Product summary:** `{ id, name, slug, category, price, priceVaries, rating|null, reviewCount, inStock, image, defaultVariantId, createdAt }`, where `price` is the lowest variant price.
**Product detail:** the summary plus `{ description, images[], options: [{ name, values[] }], variants: [{ id, sku, options: { Size: 'S', … }, price, stock, inStock }], histogram: { 1..5: n } }`.
**Order:** `{ id, userId, customerName, email, status, createdAt, items: [{ productId, variantId, name, sku, options, price, qty, image }], promoCode|null, shippingMethod, shippingAddress: { name, line1, line2, city, state, zip, country, phone }, payment: { brand, last4 }, subtotal, discount, shipping, total }`.
**Order summary:** `{ id, createdAt, customerName, email, status, itemCount, total }`.

### Auth

| Method and path | Request | Responses |
| --- | --- | --- |
| `POST /api/auth/login` | `{ email, password, remember? }` | 200 `{ user }` + cookie; 400 missing fields; 401 `Incorrect email or password.`; 423 locked (see below) |
| `POST /api/auth/logout` | none | 204, cookie cleared |
| `GET /api/auth/me` | none | 200 `{ user }`; 401 |
| `POST /api/auth/sso` | `{ code }` | 200 `{ user }` + 30-day cookie; 400 `This sign-in link has expired. Please try again.` |
| `POST /api/auth/forgot` | `{ email }` | always 202 `{ ok: true }`; emails existing accounts only |
| `POST /api/auth/reset` | `{ token, password }` | 200 `{ ok: true }`; 400 `This reset link is invalid or has already been used.`; 422 `fields.password` "Use at least 8 characters" |

**Lockout:** failures are counted per existing account (email, case-insensitive). Attempts 1–4 return 401. The 5th failure locks the account and returns 423, and every later attempt returns 423, even with the right password. A successful login before the 5th failure resets the count. `POST /api/test/reset` or a password reset unlocks the account.

### Catalog and content

| Method and path | Responses |
| --- | --- |
| `GET /api/products?q&category&minPrice&maxPrice&sort&page&pageSize&ids` | 200 `{ items: summary[], total, page, pageSize, totalPages, sort, facets: { <category>: n } }`. `category` repeats or is comma-separated; unknown categories are ignored. `pageSize` defaults to 24 and is clamped to 1–100. An unknown `sort` falls back to relevance. `ids=1,3,7` returns those products in that order (other filters ignored). |
| `GET /api/products/:id` | 200 detail; 404 `Product not found` |
| `GET /api/products/:id/reviews?page&sort` | 200 `{ items: [{ id, productId, author, rating, title, body, verified, createdAt }], total, page, pageSize: 10, totalPages, sort, average, histogram }`. `sort` is `newest` (default), `oldest`, `highest` or `lowest` (ties: newest first). `page` is clamped to the range. |
| `POST /api/products/:id/reviews` (auth) `{ rating, title, body }` | 201 `{ review, reviewCount, rating, histogram }`; 422 `fields.rating`/`title`/`body` (title 3–80 characters, body 20–2000) |
| `GET /api/featured` | 200 `{ items: summary[] }` in featured order |
| `GET /api/categories` | 200 `{ items: [{ name, slug, count, image }] }` |
| `GET /api/posts?cursor&limit` | 200 `{ items: post[] (no body), nextCursor: string|null, total: 95 }`. `limit` defaults to 20 (1–50). `cursor` is opaque (pass back `nextCursor`); an invalid one gives 400. |
| `GET /api/posts/:id` | 200 `{ id, slug, title, excerpt, body: string[], author, readMinutes, image, publishedAt }`; 404 |
| `POST /api/contact` `{ name, email, topic, message }` | 201 `{ ticketId: 'FH-10001' }`; 422 `fields` |
| `POST /api/newsletter` `{ email }` | 201 `{ email, subscribed: true }`; 409 `You're already subscribed.`; 422 `Enter a valid email address` |

### Cart, checkout, orders

| Method and path | Responses |
| --- | --- |
| `POST /api/cart/quote` `{ lines, promoCode?, shippingMethod? }` | 200 `{ lines: [{ productId, variantId, qty, name, sku, options, image, price, lineTotal, stock, available }], itemCount, subtotal, discount, shipping, total, shippingMethod, promo: { code, kind, description }|null, promoError: string|null }`. Unknown products or variants come back as `{ productId, variantId, qty, available: false, error }` and are left out of the totals. `qty` is clamped to 1–10, and `available` is `stock >= qty`. Never fails for a bad promo code. |
| `POST /api/cart/promo` `{ code }` | 200 `{ code, kind, value, description }`; 400 `This code has expired`; 404 `Code not found`; 422 `Enter a promo code` |
| `GET /api/shipping/rates?subtotal=` | 200 `{ rates: [{ id, label, description, price }] }`: standard is 5.99, or 0 when `subtotal > 100`; express 14.99; overnight 29.99 |
| `GET /api/address/suggest?q=` | 200 `{ suggestions: [{ id, line1, city, state, zip, country }] }`: at most 5, a case-insensitive substring match on "line1 city", empty for queries under 3 characters |
| `POST /api/payments/tokenize` `{ number, expiry: 'MM/YY', cvc, name }` | 200 `{ token, brand, last4 }`; 422 `{ error: 'Check your card details', fields: { number, expiry, cvc, name } }` |
| `POST /api/orders` (auth) `{ lines, promoCode?, shippingMethod, shippingAddress: { name, email, phone, address1, address2, city, state, zip, country }, paymentToken }` | 201 order (`status: 'pending'`, id 1501 onwards, stock decremented, confirmation email sent); 402 `{ error: 'Card declined' }` for `tok_decline`; 409 `{ error, lines: [{ productId, variantId, stock }] }` when a line exceeds stock; 422 `{ error, fields }` (address fields as at checkout, `email`, `phone`, `shippingMethod`, `lines`, `paymentToken`) |
| `GET /api/orders/:id` (auth) | 200 order (own order, or any order for an admin); 404 `Order not found` |

**Pricing:** `subtotal` = Σ price × qty. `discount` = 10% of the subtotal for `SAVE10` (rounded to cents). `shipping`: 0 with `FREESHIP` (any method); standard is free when subtotal − discount > 100; otherwise the method's price. `total` = subtotal − discount + shipping. There is no tax.

**Cards:**

- `4242 4242 4242 4242` → `tok_visa` (Visa, 4242).
- `4000 0000 0000 0002` → `tok_decline` (Visa, 0002); the order then returns 402.
- Any other Luhn-valid number → `tok_<brand>_<last4>` (brands: Visa for 4…, Mastercard for 51–55/22–27…, American Express for 34/37…, Discover for 6011/65…, Card otherwise), and the order succeeds.
- `POST /api/orders` accepts only these tokens.

### Account

| Method and path | Responses |
| --- | --- |
| `GET /api/me` (auth) | 200 `{ user }` |
| `PUT /api/me` (auth) `{ name, phone, bio, newsletter }` | 200 `{ user }`; 422 `fields.name`/`phone`/`bio` |
| `POST /api/me/avatar` (auth), raw body, `Content-Type: image/*` | 200 `{ avatarUrl, size, type }`; 413 `Images must be 2 MB or smaller` (over 2 097 152 bytes); 415 `Choose a PNG, JPEG, GIF or WebP image` |
| `GET /api/avatars/:userId` | the uploaded bytes; 404 |
| `GET /api/me/addresses` (auth) | 200 `{ items: [{ id, label, name, line1, line2, city, state, zip, country, phone, isDefault }] }` |
| `DELETE /api/me/addresses/:id` (auth) | 204; 404 |
| `POST /api/me/addresses/:id/default` (auth) | 200 `{ items }`; 404 |
| `POST /api/me/addresses/import` (auth), body CSV, `Content-Type: text/csv` | 200 `{ imported, errors: [{ line, message }], items }`; 415 for other content types; 422 when the header lacks a required column |
| `GET /api/me/orders` (auth) | 200 `{ items: order summary[] }`, newest first |
| `GET /api/me/export.json` (auth) | 200 JSON, `Content-Disposition: attachment; filename="fernhill-export-<userId>.json"`: `{ exportedAt, user, addresses, orders: order[] (newest first), notifications }` |
| `GET /api/me/orders.csv` (auth) | 200 `text/csv`, `attachment; filename="fernhill-orders-<userId>.csv"`, CRLF line endings, header `order_id,date,status,items,subtotal,discount,shipping,total`, newest first, dates `YYYY-MM-DD`, money with 2 decimals |
| `GET /api/notifications` (auth) | 200 `{ items: [{ id, kind, title, body, link, read, createdAt }], unread }`, newest first (at most 50) |
| `POST /api/notifications/:id/read` (auth) | 200 `{ item, unread }`; 404 |
| `POST /api/notifications/read-all` (auth) | 200 `{ unread: 0 }` |

**CSV import rules:**

- The header row is line 1, and column order follows the header. The columns are `label,name,line1,line2,city,state,zip,country,phone`; `name`, `line1`, `city`, `state` and `zip` are required.
- Blank lines are skipped but still counted. Quoted fields may contain commas and doubled quotes.
- `country` defaults to `US`; `US` and `CA` are accepted. `label` defaults to "Imported".
- The first failing rule decides a row's message:

  | Rule | Message |
  | --- | --- |
  | name missing | `Missing name` |
  | line1 missing | `Missing street address` |
  | city missing | `Missing city` |
  | country not US or CA | `Unsupported country "<country>"` |
  | state not a valid code for the country | `Unknown state "<state>"` |
  | ZIP or postal code invalid | `Invalid ZIP code "<zip>"` |

- Rows that pass are added; a user who had no addresses gets the first imported one as default.

### Admin (admin)

| Method and path | Responses |
| --- | --- |
| `GET /api/admin/stats?range=7d\|30d\|90d` | 200 `{ range, from, to, revenue, orders, averageOrderValue, customers, previous: { revenue, orders, averageOrderValue, customers }, series: [{ date: 'YYYY-MM-DD', revenue, orders }], statusCounts: { pending, processing, shipped, delivered, cancelled } }`; 400 for another range. The range is whole UTC days ending with today: `7d` is the store clock's day and the 6 before it (seeded: 2026-10-26 to 2026-11-01). `previous` is the same number of days before that. Cancelled orders are excluded from everything except `statusCounts`. |
| `GET /api/admin/orders?status&q` | 200 `{ items: order summary[], total }`, id descending |
| `GET /api/admin/orders.csv?status&q` | 200 `text/csv`, `attachment; filename="fernhill-admin-orders-<status\|all>.csv"`, header `order_id,date,customer,email,status,items,total` |
| `PATCH /api/admin/orders/bulk` `{ ids, status }` | 200 `{ updated, items }`; 422 for a bad status or no ids |
| `PATCH /api/admin/orders/:id` `{ status }` | 200 order summary; 404; 422 |
| `GET /api/admin/products?page&pageSize=50&q` | 200 `{ items: [summary + stock, variantCount], total, page, pageSize, totalPages }`, id descending |
| `POST /api/admin/products` `{ name, category, price, stock, description? }` | 201 admin product; 422 `fields` |
| `PATCH /api/admin/products/:id` `{ price?, name? }` | 200 admin product; 404; 422 |
| `DELETE /api/admin/products/:id` | 204; 404; 409 for a featured product |
| `GET /api/admin/featured` | 200 `{ ids, items }` |
| `PUT /api/admin/featured` `{ ids }` | 200 `{ ids, items }`; 422 unless exactly 8 different existing ids |

### Test-only

| Method and path | Responses |
| --- | --- |
| `POST /api/test/reset` | 200 `{ ok: true, state }`: restores the exact seed and clears the outbox, lockouts, avatars and tokens, and restarts the store clock |
| `POST /api/test/seed` `{ orders?: n, products?: n }` | 200 `{ added: { orders: [ids], products: [ids] }, state }`: deterministic for the same sequence of calls since the last reset. New products get ids 1001+ and new orders 1501+. |
| `GET /api/test/outbox?to=` | 200 `{ items: [{ id, to, subject, text, links, sentAt }] }`, newest first (all emails without `to`) |
| `GET /api/test/state` | 200 `{ users, products, orders, reviews, posts, addresses, notifications, outbox, contacts, newsletter, featured: [ids], lockedAccounts: [emails] }` |
| `POST /api/test/notifications` `{ to, title?, body?, link?, kind? }` | 201 the new unread notification for that user; 404 unknown email. The next poll picks it up. |

**Emails** go only to the outbox:

| Email | Subject | `links` |
| --- | --- | --- |
| Password reset | `Reset your Fernhill password` | `[reset URL]` |
| Order | `Your Fernhill order #<id> is confirmed` | `[confirmation URL]` |
| Contact | `We received your message [FH-…]` | `[]` |
| Newsletter | `Welcome to the Fernhill Field Notes` | `[]` |

**Store clock:** records created at run time (orders, reviews, emails, notifications) are stamped `2026-11-01T12:00:00Z` plus the real time elapsed since the last reset, so they sort as the newest data.

## 8. Seed facts

The seed is fully deterministic (mulberry32, seed `20261101`, fixed "now" `2026-11-01T12:00:00Z`).

### Users

| Role key (`users.json`) | Name | Email | Password | Id |
| --- | --- | --- | --- | --- |
| `customer` | Ava Thompson | `ava.thompson@example.com` | `Fernhill!2024` | 1 |
| `secondCustomer` | Liam Okafor | `liam.okafor@example.com` | `Fernhill!2024` | 2 |
| `admin` | Morgan Reyes | `morgan.reyes@example.com` | `AdminPass!2024` | 3 |

There are 40 more generated customers (ids 4–43, password `Fernhill!2024`), for example 4 Zara Osei `zara.osei@example.com` and 5 Sofia Andersen `sofia.andersen@example.com`. There are 43 users in all.

### Ava Thompson (id 1)

- **Profile:** phone `(503) 555-0142`; bio "Weekend peak bagger and camp-coffee snob based in Portland."; subscribed to the newsletter.
- **Addresses:**
  - Id 1 "Home" (default): Ava Thompson, 1428 Alder Street, Apt 3B, Portland, OR 97205, US, (503) 555-0142.
  - Id 2 "Work": Ava Thompson, 900 SW Market Street, Suite 1200, Portland, OR 97201, US, (503) 555-0199.
- **12 orders**, newest first:

  | Id | Status | Total |
  | --- | --- | --- |
  | 1497 | shipped | $1,031.94 |
  | 1488 | delivered | $164.97 |
  | 1462 | cancelled | $821.96 |
  | 1431 | shipped | $874.97 |
  | 1395 | delivered | $325.96 |
  | 1340 | delivered | $346.99 |
  | 1287 | delivered | $465.98 |
  | 1222 | cancelled | $224.97 |
  | 1160 | delivered | $1,232.92 |
  | 1103 | delivered | $423.98 |
  | 1057 | delivered | $1,130.95 |
  | 1012 | delivered | $749.97 |

- **7 notifications, 3 unread** (newest first):

  | Id | Read | Title | Link |
  | --- | --- | --- | --- |
  | 1 | unread | Order #1497 has shipped | `/account/orders/1497` |
  | 2 | unread | Price drop on a saved item | `/products/3` |
  | 3 | unread | Your review was published | `/products/4` |
  | 4 | read | Order #1488 was delivered | `/account/orders/1488` |
  | 5 | read | Back in stock: Granite Pass Hiking Boot | `/products/2` |
  | 6 | read | New sign-in to your account | `/account` |
  | 7 | read | Members save 10% this weekend | `/products` |

### Liam Okafor (id 2) and Morgan Reyes (id 3)

- **Liam:** one address, id 3 "Home" (default): 2210 Larimer Street, Denver, CO 80205, US. 8 orders, newest first: 1495 processing ($86.98), 1480 processing, 1455 cancelled, 1410 shipped, 1330, 1250, 1140, 1030 (delivered). 2 notifications (id 8 unread "Order #1495 is being packed", id 9 read). Not subscribed to the newsletter.
- **Morgan (admin):** no addresses, no orders, 1 unread notification (id 10 "Orders are waiting to ship").

### Catalog

- **Size:** 1,000 products, ids 1–1000; 927 in stock, 21,456 reviews. Prices run from $9.99 (only product 157) to $499.99 (77, 149 and 193, among others). Average ratings run from 1.0 to 5.0.
- **Category counts:** Jackets 114, Footwear 134, Packs 125, Tents 120, Sleeping 131, Climbing 111, Accessories 127, Kitchen 138.
- **Product 1, "Summit Ridge Shell Jacket"** (Jackets):
  - 4 images, `/images/products/1/1.svg` to `4.svg`.
  - Options Size [S, M, L] and Color [Slate, Moss]. Six variants:

    | Variant id | SKU | Price | Stock |
    | --- | --- | --- | --- |
    | `1-s-slate` | FH-0001-S-SLT | 189.99 | 12 |
    | `1-s-moss` | FH-0001-S-MOS | 199.99 | 4 |
    | `1-m-slate` | FH-0001-M-SLT | 189.99 | 9 |
    | `1-m-moss` | FH-0001-M-MOS | 199.99 | 2 |
    | `1-l-slate` | FH-0001-L-SLT | 189.99 | 0 |
    | `1-l-moss` | FH-0001-L-MOS | 199.99 | 0 |

  - Size L is out of stock in both colours, so the L option is always disabled. The default variant is `1-s-slate`, and the card shows "From $189.99".
  - **Exactly 37 reviews**, average 4.2, histogram 5★ 16, 4★ 12, 3★ 9, 2★ 0, 1★ 0, so 4 review pages (10/10/10/7). The newest review is id 1, "Solid choice" by Sofia M. (4★). Under `lowest` the first review has 3★.
  - Description starts "A fully seam-taped three-layer shell for long alpine days."
- **Other special products:**

  | Id | Name | What's special |
  | --- | --- | --- |
  | 2 | Granite Pass Hiking Boot (Footwear) | Completely out of stock (sizes 8–11, $229.99, variant ids `2-8`…`2-11`); 22 reviews, 4.2 |
  | 3 | Cascade Crest Backpacking Tent (Tents) | In stock with **zero reviews**. Variants `3-2p` $349.99 (stock 7) and `3-3p` $389.99 (stock 3) |
  | 4 | Basalt Point Titanium Pot (Kitchen) | One variant `4-default`, SKU `FH-0004`, $44.99, stock 30, no option selects; 6 reviews, 4.5 |
  | 157 | Cinder Lake Sun Hoodie (Accessories) | The cheapest product: `157-default`, $9.99, stock 2 |
  | 1000 | Boulder Basin Headlamp (Accessories) | The highest id, so the first row of `/admin/products`: $52.99, 3 variants (default `1000-moss`), stock 47 in all |

- **Fully out of stock (73 ids):** 2, 6, 28, 34, 38, 54, 82, 94, 95, 104, 113, 118, 131, 151, 152, 155, 158, 184, 194, 231, 235, 240, 251, 255, 257, 270, 275, 285, 326, 350, 374, 375, 385, 453, 467, 490, 524, 525, 558, 565, 566, 569, 570, 607, 610, 629, 639, 643, 667, 671, 677, 702, 710, 726, 729, 758, 762, 773, 774, 800, 835, 843, 845, 869, 879, 882, 883, 896, 914, 929, 937, 942, 977.
- **Zero reviews (54 ids):** 3, 20, 36, 47, 61, 68, 89, 118, 121, 122, 142, 143, 156, 192, 223, 229, 234, 235, 267, 295, 300, 328, 356, 358, 368, 375, 385, 402, 404, 410, 412, 422, 457, 464, 482, 487, 508, 513, 526, 540, 557, 616, 648, 695, 696, 701, 730, 733, 782, 802, 824, 838, 850, 988.
- **Searches** (relevance):

  | Query | Results | First ids |
  | --- | --- | --- |
  | `summit` | 46 | 1, 39, 86 |
  | `jacket` | 114 | 1, 25, 49 |
  | `tent` | 120 | 3, 7, 14 |
  | `granite` | 36 | 2, 16, 24 |
  | `zzzz` | 0 | none |

- **Filters and sorts:**
  - `minPrice=50&maxPrice=100`: 190 products. `category=Tents&category=Packs`: 245.
  - Jackets by `price-asc` starts 403 ($59.99), 423 ($59.99), 300 ($61.99).
  - `rating` starts 171 (5.0, 8 reviews), 50, 228.
  - `newest` starts 153, 532, 217.

### Featured (in order)

| # | Id | Name | Card price | Default variant |
| --- | --- | --- | --- | --- |
| 1 | 1 | Summit Ridge Shell Jacket | From $189.99 | `1-s-slate` |
| 2 | 14 | Glacier Mesa Backpacking Tent | From $111.99 | `14-1p` |
| 3 | 27 | Driftwood Divide Daypack | From $90.99 | `27-30l-slate` |
| 4 | 101 | Cedar Notch Helmet | $148.99 | `101-s` |
| 5 | 233 | Alpine Crest Down Sleeping Bag | From $73.99 | `233-long` |
| 6 | 342 | Alpine Gorge Helmet | $203.99 | `342-s` |
| 7 | 518 | Boulder Mesa Insulated Vest | $315.99 | `518-s-ochre` |
| 8 | 777 | Summit Bluff Down Parka | $87.99 | `777-s-glacier` |

All 8 are in stock. "Card price" is the text the card shows; `product-card-price` itself holds only the amount.

### Orders

- **500 orders, ids 1001 (oldest, 2026-07-04) to 1500 (newest, 2026-11-01).** They spread evenly over the 120 days before "now", across Ava, Liam and the 40 generated customers.
- **Status counts and example ids:**

  | Status | Count | Example ids |
  | --- | --- | --- |
  | pending | 10 | 1490, 1493, 1494, 1498, 1499 |
  | processing | 18 | 1485, 1491, 1495, 1496, 1500 |
  | shipped | 54 | 1475, 1476, 1477, 1478, 1497 |
  | delivered | 388 | 1430, 1436, 1439, 1448, 1488 |
  | cancelled | 30 | 1455, 1462, 1467, 1481, 1492 |

- **Order 1001:** Freya Brennan, delivered, 2 × Larch Crest Down Sleeping Bag (`226-regular`, $82.99), express, total $180.97.
- **Order 1500:** Samuel Larsen, processing, 4 lines (8 items), $2,369.92.
- **Order totals:** the lowest is 1204 ($18.98) and the highest 1449 ($2,868.89); the 500 totals sum to $458,453.67. Ids increase with `createdAt`, so the oldest order is 1001 and the newest 1500.
- **Dashboard values** after a reset (within the same UTC day):

  | Range | Orders | Revenue | Average order | Customers | Previous period |
  | --- | --- | --- | --- | --- | --- |
  | 7d | 25 | $21,903.60 | $876.14 | 19 | 26 orders, $25,407.05 |
  | 30d | 116 | $106,471.25 | $917.86 | 39 | 114 orders, $105,777.40 |
  | 90d | 349 | $312,210.85 | $894.59 | 42 | 121 orders, $120,284.13 |

### Other content and lookups

- **Journal:** 95 posts, ids 1–95. Newest first means 95, 94, 93…, so pages of 20 give **5 pages** (20, 20, 20, 20, 15). Post 95 is "Myths and Truths of Avalanche Safety" by Freya Lindqvist, published 2026-11-01. Post titles are "<format> <topic>"; post 1 is "A Beginner's Guide to Layering".
- **Promo codes:** `SAVE10` (10% off), `FREESHIP` (free shipping), `EXPIRED20` (400 "This code has expired"); anything else gives 404 "Code not found".
- **Newsletter:** 12 subscribers, including `ava.thompson@example.com`. `liam.okafor@example.com` is not subscribed.
- **Address suggestions:**
  - `q=alder` → "1428 Alder Street, Portland" (id `addr-1428-alder`), "100 Alder Street, Portland", "3166 Alder Street, Denver", "6232 Alder Street, Bend", "9298 Alder Street, Flagstaff".
  - `q=1428 Ald` → 1428 Alder Street, Portland, OR 97205, US first.
  - `q=larimer` → 2210 Larimer Street, Denver, CO 80205.
  - `q=granville` → 77 Granville Street, Vancouver, BC V6C 1T2, CA.
- **Worked total:** one `1-s-slate` with express shipping comes to $189.99 + $14.99 = **$204.98**. After a reset, that order gets id **1501**.

## 9. Shared test layer (`perf-benchmarks/e2e`)

### Cypress

- **`cy.login(role = 'customer')`** (`'customer' | 'secondCustomer' | 'admin'`): `cy.session(['fernhill-login', role, baseUrl], …)` with `cacheAcrossSpecs: true`. It logs in through `POST /api/auth/login` (`remember: true`), and its `validate` calls `GET /api/auth/me` and checks the email.
- **`cy.resetDb()`:** the `db:reset` task. Yields the state counts.
- **`cy.seedCart(lines)`:** writes `localStorage.fh_cart` for the app origin; call it before `cy.visit`. The spec iframe shares the app's origin, so its `localStorage` is the app's, and the app picks up the cart on load (or through a `storage` event if it is already open).
- **`cy.getByTest(id, options?)`:** `cy.get('[data-test="<id>"]')`. Chained off an element, it searches inside it (`cy.get(x).getByTest(y)`).
- **`ssoOrigin()`** from `cypress/support/urls`: `http://127.0.0.1:<baseUrl port + 1>`.
- **Tasks** (each resolves to a value or `null`):

  | Task | Argument | Result |
  | --- | --- | --- |
  | `db:reset` | none | state counts |
  | `db:seed` | `{ orders?, products? }` | `{ added, state }` |
  | `outbox:latest` | `{ to }` | the newest email or `null` |
  | `csv:parse` | `{ path }` (relative to the project root, or absolute) or `{ text }` | `[{ <header>: value }]` |
  | `downloads:clear` | none | `null`; empties the downloads folder |
  | `downloads:list` | none | file names in the downloads folder |

- **Fixtures** in `cypress/fixtures` (shared with Playwright):

  | Fixture | Contents |
  | --- | --- |
  | `users.json` | the three role keys above, with `name`, `email`, `password` and `id` |
  | `shipping-address.json` | Ava's home address in checkout field names |
  | `payment-cards.json` | `visa`, `declined`, `invalidLuhn` and `expired`, each with number, expiry, cvc and name |
  | `addresses-import.csv` | 3 valid rows, one with a quoted comma, CRLF line endings |
  | `addresses-import-invalid.csv` | 1 valid row and errors on lines 3, 4 and 5 |
  | `avatar.png` | a real 96×96 PNG, 11 KB |
  | `trail-notes.txt` | a non-image file for the 415 case |
  | `catalog-empty.json` | an empty `GET /api/products` response for stubbing |

### Playwright (`playwright/fixtures.ts`; import `{ test, expect }` from there)

- **`baseURL`:** `http://localhost:${FH_APP_PORT ?? 4400} + 2 * parallelIndex`, so worker 1 uses 5002 when `FH_APP_PORT=5000`.
- **`loginAs(role = 'customer')`:** API login; the cookies are cached per worker, backend and role, then added to the context.
- **`resetDb()`**, **`seedCart(lines)`** (an init script that writes `fh_cart` once per test; call it before the first `page.goto`) and **`ssoOrigin`** (a string).
- **Node-side work:** call the helpers in `shared/node-helpers.ts` (`resetDb`, `seedDb`, `latestEmail`, `outbox`, `parseCsv`, `csvRecords`, `readCsvFile`, `ssoOriginFor`, …) with `baseURL`.

### Recipes verified on Cypress 13.17.0 and 16.5.0, and Playwright 1.65.1, against Chrome for Testing 157

- **FernID:**
  - Cypress: click `login-sso`, then `cy.origin(ssoOrigin(), { args }, ({ email, password }) => { cy.get('[data-test="sso-email"]').type(email); …; cy.get('[data-test="sso-submit"]').click() })`, then assert `cy.location('pathname')` back on the app. Inside `cy.origin` use `cy.get('[data-test=…]')`; custom commands don't exist there.
  - Playwright: plain navigation, `await expect(page).toHaveURL(new RegExp(`^${ssoOrigin}/authorize`))`, then fill the form.
- **Downloads:**
  - Cypress: `cy.task('downloads:clear')` in `beforeEach`. Chrome renames a second download of the same file to `name (1).json`, and Cypress only empties the folder at the start of a run. Then click `data-export-json` and `cy.readFile(`${Cypress.config('downloadsFolder')}/fernhill-export-1.json`)`.
  - Playwright: `Promise.all([page.waitForEvent('download'), click])`, then `download.suggestedFilename()` and `fs.readFileSync(await download.path())`.
- **Payment iframe:**
  - Cypress: `cy.getByTest('checkout-payment-frame').its('0.contentDocument.body').should('not.be.empty').then(cy.wrap).within(() => { cy.get('[data-test="payment-card-number"]').type('4242 4242 4242 4242'); … })`.
  - Playwright: `page.frameLocator('[data-test="checkout-payment-frame"]').getByTestId('payment-card-number').fill(…)`.
- **Featured drag and drop:**
  - Cypress: `const dataTransfer = new DataTransfer()`, then `.eq(0).trigger('dragstart', { dataTransfer })` and `.eq(2).trigger('drop', { dataTransfer })`.
  - Playwright: `items.nth(0).dragTo(items.nth(2))`.
- **Avatar drop:**
  - Cypress: `cy.getByTest('avatar-dropzone').selectFile('cypress/fixtures/avatar.png', { action: 'drag-drop' })`. For 413: `selectFile({ contents: Cypress.Buffer.alloc(2.5 * 1024 * 1024), fileName: 'huge.png', mimeType: 'image/png' })`.
  - Playwright: build a `DataTransfer` with `page.evaluateHandle` (`dt.items.add(new File([new Uint8Array(bytes)], 'avatar.png', { type: 'image/png' }))`), then `dispatchEvent('drop', { dataTransfer })` on the drop zone. Or use `setInputFiles` on `avatar-input`.
- **Timers:**
  - Cypress: `cy.login()`, `cy.intercept('GET', '/api/notifications').as('poll')`, `cy.clock()`, `cy.visit('/')`, `cy.wait('@poll')`; then `cy.tick(9999)` leaves `@poll.all` at 1 and `cy.tick(1)` triggers the next poll. A toast survives `cy.tick(3999)` and is gone after `cy.tick(1)`.
  - Playwright: see §3.
- **Keyboard shortcut:**
  - Cypress: `cy.get('body').type('{ctrl}k')` opens the palette (Cypress 13–16; `cy.press` is not available in 13).
  - Playwright: `page.keyboard.press('Control+k')`.

### Things that will bite

- `POST /api/test/reset` doesn't log anyone out, and `cy.session` caches across specs. A test that changes a password must reset the database afterwards (or in the next `beforeEach`) so later `cy.login` calls still work.
- The lockout counts every failed login per email, including API logins from other tests on the same backend. Reset in `beforeEach` in any spec that tests failed logins.
- New orders, reviews, products and stock changes persist until the next reset. Reset in `beforeEach` whenever a spec mutates data, as `DESIGN.md` requires.
- An expiry in the payment frame is checked against the real date, not a mocked clock. Use `12/30`.
- Debounced fields update the URL 300 ms after the last keystroke. Assert on `cy.location`/`toHaveURL` (both retry) rather than waiting.
- `GET /api/auth/me` returns 401 for signed-out visitors on every page load; that console error is expected.
- `cy.visit` resolves on the `load` event, before page data arrives. A product view is only stored in `fh_recent` once the product has loaded, so assert `product-title` before visiting the next product. Likewise wait for an element before reading any fetched content.
- `cy.go('back')` to an entry that `cy.visit` loaded is a full document load. Assert `cy.location()` before the next command; on Cypress 15.21.2 a `cy.visit` sent straight after it was overtaken by the back navigation.
- Playwright runs one file per worker (`fullyParallel: false`), so `--workers=2` only reaches the second backend when the run has two or more files.
- Playwright's `dragTo` can't start a drag that has to scroll to reach its target: Chromium drops the pending drag when the page scrolls, and nothing moves. At 1000×660 only the first five `admin-featured-item`s fit in the first viewport of `/admin/featured`, so drag among those.
