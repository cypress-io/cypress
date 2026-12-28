# Experimental driver

The experimental driver runs queries, actions and DOM assertions through an agent that the server injects into the AUT over the browser's automation protocol (CDP, WebDriver BiDi, or Playwright for WebKit), instead of from the spec frame. That lets one test drive a cross-origin AUT, its iframes and the tabs it opens without `cy.origin`.

This guide records where the experimental driver behaves differently from the legacy driver, and what it can't do yet. Keep it current: any change that adds, removes or changes a difference updates this file in the same commit.

## How it's set up

- **It's turned on with an environment variable, not a config option.** Set `CYPRESS_INTERNAL_EXPERIMENTAL_DRIVER=1` (or `true`) when starting Cypress, for example `CYPRESS_INTERNAL_EXPERIMENTAL_DRIVER=1 npx cypress run`. It applies to the whole run: the config file, per-suite and per-test overrides and `Cypress.config()` can't switch it. Internally it's the `experimentalDriver` key in the resolved config, which the driver, proxy and server read; the key is only there when the variable is set.
- **`baseUrl` is required.** Config validation fails without it. Set it to the URL of the app under test.
- **The runner never moves.** It's served from `cypress-runner.<baseUrl's site>` (or Cypress's own `localhost:<port>` when `baseUrl` is localhost or an IP), cross-origin to the AUT, and every `cy.visit` only changes the AUT iframe's `src`. Legacy moves the runner to the first origin a test visits and restarts the test; the experimental driver never restarts a test.
- **The AUT iframe is sandboxed**, so the app can't navigate the top frame.
- **The proxy injects nothing into the AUT** when the experimental driver is on. It skips the driver bootstrap for the AUT and every frame inside it, so the app's `frameElement` is its own. Instead, the automation protocol adds one script (`packages/runner/injection/remote-aut.ts`) to the main world of every frame. In every frame, it wraps `XMLHttpRequest.prototype.open` to mark synchronous requests, as the bootstrap does, since `cy.intercept` can't run a route handler for one while it blocks the runner's thread. In an AUT on an origin other than `baseUrl`'s, it also patches `document.cookie`, `fetch` and `XMLHttpRequest` so the page gets the cookies it would have as top (see Cookies and storage). In the AUT, it wraps `setTimeout`, `setInterval` and `requestAnimationFrame` so `cy.screenshot` can pause them, as the bootstrap does, and in Firefox and WebKit it reports the AUT's uncaught errors (see Uncaught errors). A run that records to Test Replay injects its recorder too (see Test Replay).
- **Driver specs that need it** are listed in `EXPERIMENTAL_DRIVER_SPECS` in `packages/driver/cypress.config.ts`: the `cy/experimental_driver_*` specs that only exercise the experimental driver (`experimental_driver_isolation*` asserts the deviations below against an AUT on baseUrl and on another site), and `e2e/remote_cross_origin/`, which ports the `cy.origin` specs without `cy.origin`. They run with `yarn workspace @packages/driver cypress:run:experimental-driver` (in CI, the `driver-integration-tests-*-experimental-driver` jobs), which sets the environment variable, and the default driver config excludes them. The specs in `BOTH_DRIVER_SPECS`, such as `cy/experimental_driver.cy.ts`, run in both the default and experimental-driver runs, and check whichever driver is on.
- **WebKit** launches Playwright in-process, which needs playwright-webkit 1.59.0 or later, and depends on Playwright internals (its utility world).

## Testing a change

A change to the driver, the runner's injection scripts, the proxy, or browser automation under `packages/server/lib/browsers` can break either driver, so check both:

- **Legacy driver:** run the specs for the area you changed with `yarn workspace @packages/driver cypress:run -- --spec <path-to-spec>`.
- **Experimental driver:** run `yarn workspace @packages/driver cypress:run:experimental-driver`, which runs only the specs in `EXPERIMENTAL_DRIVER_SPECS` and `BOTH_DRIVER_SPECS`. Pass `--spec` to narrow it to one of those.
- **Put experimental-only behavior in the experimental driver** (`packages/driver/src/cy/remote/experimental_driver.ts`), so a run without the environment variable behaves as it does on `develop`. `createDriver` in `cy/driver/index.ts` is the one place the driver reads `experimentalDriver`; it sets `cy.driver` once per spec. A command that works differently under the experimental driver goes in `cy/remote/commands/`, which registers ahead of the built-ins and replaces the built-in of the same name. A difference inside a shared command goes through a hook on the `Driver` interface (`cy/driver/types.ts`) that the legacy driver leaves out. Anything that has to change both drivers goes under [Changes that affect every run](#changes-that-affect-every-run).

## Cookies and storage

- **The app is first-party only on `baseUrl`'s site.** Any other site the test visits is cross-site to the runner, so Chrome partitions its storage, the same as a site visited inside `cy.origin` with the legacy driver. `baseUrl`'s origin stays the one the proxy treats as top even when a test visits another site first; legacy instead moves the runner to the first site a test visits.
- **An AUT on another origin gets the cookies it would have as top**, as inside `cy.origin` with the legacy driver. The proxy keeps its cookies in its own jar and attaches them to the AUT's requests. The AUT script backs `document.cookie` with a copy of that jar, sends `document.cookie` writes to it, and reports each `fetch` / XHR's credentials mode before the request goes out. Legacy does this from the cross-origin bootstrap over `postMessage` to the runner; the experimental driver's script uses internal routes on the page's own origin (`/__cypress/remote/*`), since nothing in the page can reach the runner. The differences:
  - `document.cookie` doesn't include HttpOnly cookies. The legacy cross-origin bootstrap includes them.
  - Only the AUT's own document is covered. An iframe inside a cross-site AUT gets the browser's third-party cookie rules.
  - `cy.document().its('cookie')` and `.invoke()` of `cookie` fail with an error that names `cy.getCookie()`, `cy.getCookies()`, `cy.setCookie()` and `cy.clearCookie()`. They would read the browser's `document.cookie`, which can differ from the page's either way (see `.its()` and `.invoke()` under Commands).
  - Each `fetch` / XHR waits for one round trip to Cypress before it is sent, as legacy's does. A synchronous XHR doesn't, so it gets the default credentials, as in legacy.
  - With `experimentalCspAllowList`, a `connect-src` that excludes the page's own origin blocks the internal routes, so the page's cookies fall back to the browser's third-party rules.

- **`cy.session`, test isolation and the storage commands use the AUT's origin, not the runner's.** The runner's own origin is never cleared, saved or restored. `'currentOrigin'` means the origin of the last http(s) page the AUT loaded, or `baseUrl`'s before the AUT loads one. Test isolation always clears that origin and `baseUrl`'s, along with the origins the proxy saw render HTML. Legacy reads and writes its current origin's storage directly. The experimental driver goes through the same hidden iframe it uses for every other origin, so each origin it can't reach adds up to 2 seconds and logs a warning.

## Commands

`packages/driver/cypress/e2e/cy/experimental_driver_commands.cy.ts` runs every command that touches the AUT against a cross-origin AUT, one per test. A command the experimental driver doesn't support yet is listed in its `UNSUPPORTED` table with the reason, and skipped; remove the entry when support lands. Results in Chrome, Firefox and WebKit:

| | Commands |
| --- | --- |
| **Work** | `cy.get` (including `includeShadowDom`), `.find`, `.eq`, `.contains` (including `includeShadowDom`), every other traversal (`.first`, `.last`, `.filter`, `.not`, `.children`, `.parent`, `.parents`, `.parentsUntil`, `.closest`, `.siblings`, `.next`, `.nextAll`, `.nextUntil`, `.prev`, `.prevAll`, `.prevUntil`), `.shadow`, `.frame`, `cy.tab`, `cy.root`, `cy.focused`, `cy.document`, `cy.getByRole`, `cy.getByText`, `cy.getByLabelText`, aliases (`.as` / `cy.get('@alias')`), `.should`, `.then`, `.each`, `.within`, `.its`, `.invoke`, `.click`, `.dblclick`, `.rightclick`, `.type`, `.clear`, `.check`, `.uncheck`, `.select`, `.selectFile`, `.focus`, `.blur`, `.submit`, `.trigger`, `.scrollIntoView`, `.scrollTo` (an element or the window), `cy.visit`, `cy.reload`, `cy.go`, `cy.url`, `cy.location`, `cy.hash`, `cy.title`, `cy.viewport`, `cy.session`, `cy.screenshot` and `.screenshot`, every cookie command, every storage command, `cy.press`, `cy.evaluate` |
| **Not available** | `cy.origin` fails with an error: the experimental driver runs commands against a cross-origin AUT directly, so tests drop it and run its commands in place (see [`cy.origin`](#cyorigin)). `cy.prompt` fails with an error as soon as it's called, without waiting for its Cloud code to download: that code reads the AUT the way the legacy driver does, which a cross-origin AUT doesn't allow. Support is planned for a later release; until then, run `cy.prompt` tests with `experimentalDriver` off. |
| **Limited** | `cy.window` yields a window locator, for `cy.stub` / `cy.spy` (see below). `.should` and `.and` can't take a callback when the subject is a locator. |

Unchanged by the experimental driver, and so not probed: commands that never touch the AUT (`cy.request`, `cy.intercept`, `cy.wait`, `cy.task`, `cy.exec`, `cy.fixture`, `cy.readFile`, `cy.writeFile`, `cy.log`, `cy.wrap`, `.spread`, `cy.debug`, `cy.pause`), and limits WebKit already has with the legacy driver (`cy.press` and `cy.origin` aren't supported there).

Where the commands that work behave differently from the legacy driver:

- **Commands yield locators, not elements.** A command whose subject would be DOM elements yields an element locator, `cy.document()` yields a document locator and `cy.window()` a window locator. A locator only describes how to find its target in the AUT: the query steps the agent runs there, and a description for the command log. It holds nothing read from the AUT, so it has no `length`, text or attributes. To use one, pass it to `cy.wrap()` and chain commands off it, such as `cy.wrap($el).click()` or `cy.wrap($el).its('textContent')`. The differences:
  - `.then()`, `.each()` and `.within()` callbacks get a locator. `.each()` gets one per element, which finds that element by its index.
  - Custom commands get a locator as their subject, whatever their `prevSubject`, and so do `Cypress.Commands.overwrite()` callbacks. `prevSubject: 'element'` accepts an element locator. An overwrite can pass the locator straight to `originalFn`, since built-in commands take locators.
  - Custom queries, added with `Cypress.Commands.addQuery()` or overwritten with `Cypress.Commands.overwriteQuery()`, get a locator as their subject and can't read the AUT themselves yet, so they're built from built-in queries. One that reads the AUT fails at once with an error. See [Migrating code that reads locators](#migrating-code-that-reads-locators).
  - Each command runs the locator's steps again, so a locator finds whatever matches when the command runs, not the element that matched when it was yielded. A `cy.contains('Save')` locator stops matching once the text changes, and an `.each()` locator finds a different element if the list reorders.
  - Calling a jQuery method on a locator (`$el.text()`) fails with an error that names the alternative for that kind of method, as does indexing one (`$el[0]`). On a document or window locator, so does reading a common property or calling a common method (`doc.title`, `doc.querySelector()`, `win.location`, `win.scrollTo()`). Any other property, `length` included, reads as `undefined`, since Cypress and the libraries it uses probe values for properties such as `then`, `nodeType` and `length`. See [Migrating code that reads locators](#migrating-code-that-reads-locators).
  - Asserting on a locator with `expect()`, comparing locators with `eq`, `equal` or `deep.equal`, and passing a callback to `.should()` or `.and()` when the subject is a locator also fail with an error. Assert with a string (`.should('have.text', 'Save')`), or read the value first: `.its('textContent').should((text) => …)`.
  - Commands that take a window or document take the locators: `cy.window().scrollTo()`, `.focus()`, `.blur()` and `.trigger()`, `cy.document().trigger()`, and `.screenshot()` off either, which captures the page. So do custom commands added with `prevSubject: 'window'` or `'document'`, which get the locator and use it through `cy.wrap()`, `cy.stub()` or `cy.spy()`. A window locator with a property path, from `.its()`, isn't a window, so these commands reject it.
  - Locators are plain, frozen objects that survive JSON, so `.as()` aliases and `cy.task` round trips keep them. Their steps aren't a public format.
- **`cy.document()`'s locator** chains `.its()` and `.invoke()`, which read the document itself (`cy.document().its('title')`), and `.find()`, which searches it.
- **`cy.getByRole()`** matches in the AUT, and its `name` can't be a function.
- **`cy.getByText()`** matches in the AUT, and its text can't be a function.
- **`cy.getByLabelText()`** matches in the AUT, and its label text can't be a function.
- **`.its()` and `.invoke()` run in the AUT**, in the agent's isolated world. They see the DOM but not the page's own JavaScript properties or the AUT script's patches. So `cy.document().its('cookie')`, or any `.its()` or `.invoke()` path that starts at the document's `cookie`, fails right away with an error that names the cookie commands, since the native getter it would read can hide cookies the page sees, such as `SameSite=Lax` ones when the AUT is cross-site, or show ones it doesn't. They act on what the locator finds rather than a jQuery object. When it finds one element they act on that element, so `cy.get('#foo').invoke('getBoundingClientRect')` calls its method. When it finds several they act on an array of them, so `cy.get('li').its('length')` counts them, `cy.get('li').its('0.textContent')` reads the first, and `.its(1)` yields a locator for the second. Count the elements a query found with `.should('have.length', n)` rather than `.its('length')`, which reads a single element's own `length`, such as a `<select>`'s option count. jQuery's methods (`.invoke('text')`) aren't available, and calling one fails with an error that suggests the element's own property or method, such as `.its('value')` for `val`, and `cy.evaluate()` for a method of that name the app defines, as a component might define `show`. A path that breaks on a property an element lacks, such as a misspelled name or one the app sets (`.its('__vue_app__')`) or a custom element's class property, fails with an error that names `cy.evaluate()`, since the isolated world can't see it; `.its()` retries it as it does any missing property. With `{ multiple: true }` (types in `cypress/types/experimental-driver`), an array has the path applied to each element and yields an array of the results, as in `.its('textContent', { multiple: true })` or `.invoke({ multiple: true }, 'getAttribute', 'id')`; on anything else it fails. Without it, an error reading an array says how to reach its elements. `.its()` on a window locator yields another window locator for that property path instead of reading the app (`cy.window().its('appStore')`), and `.invoke()` fails with an error. `.invoke()` can't take a function argument, and fails right away with an error that suggests chaining a query or using `cy.evaluate()`. Only elements and values that can be serialized come back:
  - An element or a non-empty list of elements (a jQuery object, `NodeList`, `HTMLCollection` or array of elements) yields an element locator whose steps rerun the path or call in the AUT, so it chains like any other element subject: `cy.get('input').its('form').submit()`, `cy.get('li').invoke('closest', 'ul').find('li')`. Like any locator, it finds its elements again on each use, so an `.invoke()` of a method with side effects (`.invoke('insertRow')`) calls the method again each time the locator is used. An `.invoke()` that returns the subject's own elements (`.invoke('closest', 'li')`) yields the subject. With `{ multiple: true }`, each element's result is a locator of its own.
  - Any other value comes back as a JSON copy, not the live object. An object with a `toJSON()`, such as a `DOMRect`, `Date` or `URL`, comes back as what that returns. Other objects keep their enumerable properties, including those a DOM object such as a `ValidityState`, `DOMTokenList` or `CSSStyleDeclaration` defines as getters on its prototype, but not its methods. An empty `NodeList` or `HTMLCollection`, or one holding other nodes such as text, comes back as an array, so `cy.get('table').its('rows').should('be.empty')` passes on an empty table. A node or window that isn't returned as an element keeps only its own properties. Functions become placeholders that keep their name, and an element inside another value, or one that a promise resolves to, becomes a description such as `<li#two>`.
  - An `.invoke()` whose method returns a promise yields what it resolves to, and fails if it rejects.

- **`.trigger()` dispatches its event from the agent's isolated world**, so the page only sees the options its event constructor takes. Options the constructor doesn't take, which legacy sets on the event afterwards, aren't visible to the page's listeners: `.trigger('keydown', { key: 'Escape' })` reaches them with `key` undefined. Pass the matching constructor, as in `.trigger('keydown', { eventConstructor: 'KeyboardEvent', key: 'Escape' })`.
- **Actions only act on elements a query found in the AUT.** An action on any other element, such as one in the spec's own document (`cy.wrap(Cypress.$(document.body)).click()`), fails with an error.
- **Traversals** run in the AUT, so their arguments must be selectors or numbers. Passing an element, jQuery object or function fails with an error.
- **`.select()`** doesn't click each matched `<option>`.
- **`.selectFile()`** sends the files' contents to the AUT as base64.
- **`cy.clearLocalStorage()`** yields a window locator for `window.localStorage`, as `cy.window().its('localStorage')` does, rather than the AUT's `Storage` object.
- **`cy.screenshot()`** has the agent scroll the AUT, add blackouts and pause animations, and the AUT script pause the AUT's timers. Its `onBeforeScreenshot` / `onAfterScreenshot` callbacks get an empty jQuery object instead of the element or the AUT's document element.
- **`cy.$$(selector)` and `Cypress.$(selector)` fail with an error.** Without a context, jQuery searches the runner's document, not the cross-origin AUT's. Building elements from HTML (`Cypress.$('<div>')`) and wrapping elements still work.
- **`have.css`, `have.descendants`, `have.prop` and `match`** read the AUT when an attempt finds the agent hasn't read that style, selector or property yet, so the first such assertion on a subject takes one extra retry. `match` answers a tag, `#id` and `.class` compound (`li.item#two`) and the pseudo-classes `:visible`, `:hidden`, `:checked`, `:selected`, `:disabled`, `:enabled`, `:focus` and `:empty` without that retry. `have.prop` reads the property in the agent's isolated world, as `.its()` does, so it sees DOM properties but not ones the page's own script sets on the element, and a property that holds an element comes back as a description such as `<form#login>`, which an assertion can check exists but not compare with an element. `have.data` reads the `data-*` attributes the agent reports, as legacy's jQuery does.
- **`.frame()`** enters the first element that matches, and each iframe level adds a round trip to every retry.
- **DOM snapshots are captured in the AUT and kept on the server.** The agent sends a page's markup with its first snapshot, and with each later one only the elements whose attributes or children changed since, found with a `MutationObserver`, reading its same-origin iframes in place; cross-origin iframes are reached through the frame hop, and the server stores it gzipped on disk; the command log holds only an id. Iframes the test never acted in get a small snapshot-only script instead of the whole agent. The runner fetches a snapshot when it's shown, and its markup apart from it, which it keeps for the snapshots that share it, and draws it in a frame sandboxed without scripts, over the live AUT, which keeps its size, scroll position and focus underneath. The differences from legacy:
  - Cross-origin iframes are captured rather than shown blank. An iframe that hasn't loaded, or that the hop can't reach, shows why it's missing.
  - Open shadow roots are captured, where legacy snapshots leave them empty, and a subject inside one is highlighted. Closed shadow roots aren't captured, since nothing outside the page can read them.
  - A `<canvas>` is drawn as an `<img>` of its contents, because a frame without scripts shows a canvas's fallback content instead. The page's CSS rules that select it by the `canvas` tag don't apply. The server stores each distinct canvas image once, apart from the snapshots that show it. The image is encoded with `toBlob`, which Firefox does in the background and Chromium in the page's idle time, or about a second later on a page that's never idle. WebKit encodes it while the page waits. The server collects the images after the test has moved on, so a canvas whose page navigated away first, other than by `cy.visit()`, `cy.reload()`, `cy.go()` or test isolation, shows as a broken image. A snapshot is shown once its canvas images have loaded, for up to a second, and until then the snapshot or live AUT already on screen stays.
  - A subject is highlighted by running its query steps again when the snapshot is taken, so an element the command removed isn't highlighted. A subject `.invoke()` yielded isn't highlighted at all, since running its steps again would call the method again. A subject in an iframe is marked in that frame first, so that snapshot reaches every iframe, same-origin ones included, through the frame hop, at one round trip per frame. Its highlight box is drawn inside that frame's snapshot. If the subject's iframe is gone, the snapshot is taken without a highlight. A click's hit box is drawn in the frame too, and not at all if the command removed its subject there.
  - In a page that's copied (see below), the elements a snapshot records state for carry a `data-cypress-snapshot-id` attribute, which the runner finds them by and then removes, so markup a script built that parsing changes, such as a table row without a `<tbody>`, keeps its form state and highlights. An element the parser drops, such as a form inside another form, loses them.
  - A password field shows as many characters as it held, but the snapshot doesn't store them, and its `value` attribute is left out.
  - The agent reads every element's scroll position only in a page's first snapshot. Later snapshots read it from elements that were scrolled in the previous one, elements that have fired a `scroll` event since, and the subject and the elements that contain it. So an element the page scrolls for the first time just before a snapshot, before its `scroll` event fires, shows unscrolled.
  - A snapshot names the elements it records state for by their position among their parents, which the runner finds in its parse of the markup with the changes applied. The markup is sent again once the changes reach a tenth of its size. Form fields are read only once the page has changed them since the markup: the agent listens for `input`, `change` and `reset`, and the AUT script reports a field a script changes through `value`, `checked`, `valueAsNumber`, `valueAsDate`, `selected`, `selectedIndex` (on a `<select>` or its `options`), `stepUp()`, `stepDown()` or `setRangeText()`, as does the agent for a method the test calls with `.invoke()`. A script that changes a field any other way without firing `input` or `change` leaves the snapshot showing the field as it last saw it. Stylesheets, canvases and the scroll positions of elements that scrolled are read for every snapshot. A `<template>`'s content, which the `MutationObserver` doesn't reach, is compared with the last snapshot's for every snapshot.
  - A page whose markup the browser's parser would rearrange, such as rows a script added straight to a `<table>`, which the parser puts in a `<tbody>`, is copied with `importNode` instead, for every snapshot after that until the page navigates, even once the markup would parse the same again. The copy is reused until a `MutationObserver` reports a change, and serialized once the page is idle after the command. The agent keeps a document's last copy, and up to 200,000 copied elements not yet serialized across its captures; past that it serializes the oldest before the command goes on.
  - A `<link>` stylesheet is stored as its rules, with relative URLs in them resolved against the stylesheet, and shown as a `<style>`, so rules added with `insertRule` appear.
  - Clicking a link in a snapshot doesn't follow it.
  - `cypress tap`'s `dom`, `aria` and `inspect` read a pinned snapshot from the frame it's drawn in, so they show it as drawn: a canvas reads as an `<img>`, a `<link>` stylesheet as a `<style>`, and a password field has no `value` attribute.
  - `cypress tap pin` answers once the snapshot is drawn. It fails with `SNAPSHOT_UNAVAILABLE`, and releases the pin, when the snapshot can't be fetched or doesn't load within 10 seconds.
  - An iframe's `sandbox` attribute is left out of its snapshot, since a frame sandboxed without `allow-same-origin` couldn't be drawn. Its scripts still don't run.
  - A `<meta http-equiv="refresh">` is left out, so a snapshot doesn't navigate away.
  - A capture holds the next command's automation while the agent reads what changed, or copies the page; serializing a copy, encoding canvases and storing the snapshot happen while the test goes on. A page the app navigates away from before its copy is serialized loses that snapshot, which shows as no longer stored. `cy.visit()`, `cy.reload()`, `cy.go()` and test isolation's reset of the page between tests wait longer, until the snapshot and its canvas images are stored, since leaving the page loses canvases not yet collected. Each wait gives up after 5 seconds, for a page that never answers, such as one blocked by an `alert()`. A command that goes ahead then can show in the snapshot. The server reads the page for one capture at a time, and starts the next after the same 5 seconds.
  - The server deletes a test's snapshots once the test falls out of `numTestsKeptInMemory`, where legacy keeps them in the browser until then. It also keeps at most 512 MB of compressed snapshots per run and drops the oldest past that, which then show as no longer stored. It clears them when a spec starts. They're stored in a `cypress-snapshots-<pid>-*` folder in the system temp folder that only the user running Cypress can read. The folder is removed when Cypress exits, and a folder that a killed process left is removed by the next run.
  - Only the runner's own origin can read a stored snapshot; the `/__cypress/remote-snapshots/` route answers 403 to any other page, the AUT's included.
  - Restoring needs `Document.parseHTMLUnsafe` and `Element.getHTML` (Chrome 125, Firefox 128, Safari 18).
- **Navigations are reported by the browser's protocol**, not by listeners in the AUT. A page load the app starts adds a "page load" log and makes the next command wait for it, and a URL change without a page load adds a "new url" log, as in legacy. The differences:
  - `window:before:unload` and `window:unload` don't fire.
  - The "new url" log's "Url Updated By" is `hashchange` or `history` rather than `pushState` / `replaceState`.
  - WebKit has no event for a URL change within a document, so it counts any AUT frame navigation without a navigation request in flight as one.
  - Firefox reports `history.pushState` and `replaceState` only in releases with `browsingContext.historyUpdated`.

### Migrating code that reads locators

A callback that reads the element, document or window it's given works with the legacy driver and fails with the experimental driver. Move the read into a command, which runs it in the AUT. Each error names the change for that kind of read.

Traversals: chain the query instead of calling it in the callback.

```js
// before
cy.get('ul').then(($ul) => expect($ul.find('li').length).to.eq(3))
// after
cy.get('ul').find('li').should('have.length', 3)
```

Measurements and `.css()`: read the element's own measurements with `.its()` or `.invoke()`, or assert on a style with `have.css`.

```js
// before
cy.get('.panel').then(($p) => expect($p.outerHeight()).to.be.gt(100))
cy.get('.toast').then(($t) => expect($t.css('background-color')).to.eq('rgb(220, 38, 38)'))
// after
cy.get('.panel').its('offsetHeight').should('be.gt', 100)
cy.get('.toast').should('have.css', 'background-color', 'rgb(220, 38, 38)')
```

Actions and events: use Cypress commands.

```js
// before
cy.get('.menu').then(($menu) => $menu.trigger('mouseover'))
// after
cy.get('.menu').trigger('mouseover')
```

The native element (`$el[0]`, `.get(0)`) and `.length`, which reads as `undefined`: pick an element with `.eq()`, then `.its()` and `.invoke()` act on it. Without `.eq()` they act on the element itself only when the locator finds one, and on an array of them when it finds several. `have.length` counts them.

```js
// before
cy.get('canvas').then(($c) => $c[0].toDataURL())
cy.get('li').then(($li) => expect($li.length).to.eq(3))
// after
cy.get('canvas').eq(0).invoke('toDataURL')
cy.get('li').should('have.length', 3)
```

The document: read it with `.its()` or `.invoke()` off `cy.document()`, and query it with `cy.get()`. Read and change cookies with `cy.getCookie()`, `cy.getCookies()`, `cy.setCookie()` and `cy.clearCookie()`, not `document.cookie`.

```js
// before
cy.document().then((doc) => expect(doc.title).to.eq('Checkout'))
// after
cy.document().its('title').should('eq', 'Checkout')

// before
cy.document().its('cookie').should('include', 'session=b3f1c9a2e7d4')
// after
cy.getCookie('session').its('value').should('eq', 'b3f1c9a2e7d4')
```

The window: use the command that reads or changes what the callback reached for, such as `cy.location()`, `cy.document()` or `cy.window().scrollTo()`, and stub or spy on its methods. Its own values can't be read from the test.

```js
// before
cy.window().then((win) => expect(win.location.pathname).to.eq('/checkout'))
cy.window().then((win) => win.scrollTo(0, 500))
// after
cy.location('pathname').should('eq', '/checkout')
cy.window().scrollTo(0, 500)
```

Custom commands and overwrites: use the subject through Cypress. Assert on an element subject off `cy.wrap()`, which works with both drivers. Reading a value out of it differs: `.its()` and `.invoke()` act on the element itself with the experimental driver (`.its('textContent')`) and on a jQuery object with the legacy driver (`.invoke('text')`).

```js
// before
Cypress.Commands.add('shouldHaveText', { prevSubject: 'element' }, ($el, text) => {
  expect($el.text()).to.eq(text)
})

Cypress.Commands.overwrite('click', (originalFn, $el, ...args) => {
  if ($el.attr('aria-disabled') === 'true') {
    throw new Error('Clicked a disabled control')
  }

  return originalFn($el, ...args)
})
// after
Cypress.Commands.add('shouldHaveText', { prevSubject: 'element' }, (subject, text) => {
  cy.wrap(subject).should('have.text', text)
})

Cypress.Commands.overwrite('click', (originalFn, subject, ...args) => {
  return cy.wrap(subject).should('not.have.attr', 'aria-disabled', 'true').then(() => originalFn(subject, ...args))
})
```

Custom queries: build them from built-in queries. A query added with `Cypress.Commands.addQuery()` or overwritten with `Cypress.Commands.overwriteQuery()` gets a locator as its subject too, and the AUT's window in `cy.state('window')` is cross-origin, so a query can't read the AUT itself yet. One that tries, by calling a jQuery method on its subject (`innerFn(subject).filter(':visible')`), treating the subject as a DOM element, or reading `cy.state('window').document`, fails at once with an error rather than retrying until it times out. Some checks can't be caught: `$el.length` reads as `undefined`, so `if ($el.length > 1)` passes silently. This rules out plugins whose queries search the DOM themselves, such as `@testing-library/cypress`. A query that calls built-in queries through `cy.now()`, or an overwrite that yields what `originalFn` returns, works with both drivers:

```js
// before
Cypress.Commands.addQuery('getButton', (label) => {
  return () => Cypress.$(cy.state('window').document).find(`button:contains("${label}")`)
})

Cypress.Commands.overwriteQuery('get', function (originalFn, ...args) {
  const innerFn = originalFn.apply(this, args)

  return (subject) => innerFn(subject).filter(':visible')
})
// after
Cypress.Commands.addQuery('getButton', (label) => {
  const getButtons = cy.now('get', 'button')
  const containing = cy.now('contains', label)

  return (subject) => containing(getButtons(subject))
})

// an overwrite can change the arguments it passes on, and chain .filter(':visible') off cy.get() in the test instead
Cypress.Commands.overwriteQuery('get', function (originalFn, selector, options = {}) {
  return originalFn.call(this, selector, { includeShadowDom: true, ...options })
})
```

A `prevSubject: 'document'` or `'window'` command gets the document or window locator, and uses it through Cypress, which the legacy driver runs too:

```js
Cypress.Commands.add('pressEscape', { prevSubject: 'document' }, (doc) => {
  cy.wrap(doc).trigger('keydown', { eventConstructor: 'KeyboardEvent', key: 'Escape' })
})

Cypress.Commands.add('stubOpen', { prevSubject: 'window' }, (win) => {
  cy.stub(win, 'open').as('open')
})
```

### Migrating code that reads what the app sets

`.its()` and `.invoke()` read elements in the agent's isolated world, so they can't reach the app's own objects, and they can't take a function. Each of these fails with an error that names the replacement. Use `cy.evaluate()`, which runs in the page's main world, or chain a query.

A function argument to `.invoke()`: chain the query, or run the code with `cy.evaluate()`.

```js
// before
cy.get('li').invoke('filter', (i, el) => el.textContent.includes('Ada')).should('have.length', 1)
// after
cy.get('li').filter(':contains("Ada")').should('have.length', 1)
cy.get('li').evaluate((items) => items.filter((item) => item.textContent.includes('Ada')).length).should('eq', 1)
```

A property the app sets on an element, such as a framework instance, an expando or a custom element's class property: read it with `cy.evaluate()`, which gets the array of elements the query found. Built-in properties such as `value`, `checked` and `dataset` still work with `.its()`.

```js
// before
cy.get('#app').its('0.__vue_app__.config.globalProperties.$store.state.user')
cy.get('my-date-picker').its('0.selectedDate').should('eq', '2026-03-14')
cy.get('.grid').invoke('prop', 'gridApi')
// after
cy.get('#app').evaluate(([app]) => app.__vue_app__.config.globalProperties.$store.state.user)
cy.get('my-date-picker').evaluate(([picker]) => picker.selectedDate).should('eq', '2026-03-14')
cy.get('.grid').evaluate(([grid]) => grid.gridApi.getDisplayedRowCount())
```

An object from the app's window: `win.store` reads as `undefined` off the window locator, so there's nothing to wrap. Reach it with `cy.window().its()` and work with it in `cy.evaluate()`, or start from `cy.evaluate()`.

```js
// before
cy.window().then((win) => cy.wrap(win.store).invoke('dispatch', { type: 'login', user: 'jane.doe@example.com' }))
cy.window().then((win) => cy.wrap(win.store).its('state.cart.items').should('have.length', 2))
cy.window().then((win) => cy.wrap(win.api.fetchProfile()))
// after
cy.window().its('store').evaluate((store) => store.dispatch({ type: 'login', user: 'jane.doe@example.com' }))
cy.evaluate(() => window.store.state.cart.items.length).should('eq', 2)
cy.evaluate(() => window.api.fetchProfile())
```

## `cy.origin`

`cy.origin()` fails with an error as soon as it's called, before its callback runs, so a suite written for the legacy driver fails at its first `cy.origin`. The experimental driver doesn't need it: commands already run against a cross-origin AUT, and a `cy.visit` to another origin only changes the AUT iframe. Remove the wrapper and run the commands inside it in place. What changes when they run in the spec instead of the legacy spec bridge:

- **The commands can use the test's variables.** Legacy serializes the callback and runs it on that origin, so values come in through `args`. Without the wrapper, the commands close over the test's variables, and `args` goes away.
- **The commands yield their usual subjects.** Legacy yields a serialized copy of the callback's last subject from `cy.origin`, and an element or window that can't be serialized throws when read. Without the wrapper, the last command's subject is yielded as it is, so an element comes back as a locator.
- **Handlers apply beyond that origin.** A `cy.on` handler registered inside the callback, such as one for `uncaught:exception`, applied only to that origin, and a `Cypress.on` handler only to that origin's spec bridge. In the spec, `cy.on` applies to everything for the rest of the test, and `Cypress.on` for the rest of the run. Check the error or event in the handler if it should only cover that origin.
- **Relative URLs resolve against `baseUrl`.** Inside `cy.origin`, a relative URL in `cy.visit` or `cy.request` resolves against the origin passed to `cy.origin`. In the spec it resolves against `baseUrl`, so a visit or request to the other origin needs its full URL.
- **Code loaded with `Cypress.require`** (`experimentalOriginDependencies`) is imported in the spec, as any other module is.

```js
// before
it('signs in through the identity provider', () => {
  const user = { email: 'ada.lovelace@example.com', password: 'c0rrect-h0rse-battery' }

  cy.visit('/')
  cy.origin('https://auth.example.com', { args: { user } }, ({ user }) => {
    const { fillLoginForm } = Cypress.require('../support/login')

    cy.on('uncaught:exception', () => false)
    cy.visit('/login')
    fillLoginForm(user)
    cy.get('.consent-scope').invoke('text')
  }).should('eq', 'profile email')
  cy.location('pathname').should('eq', '/dashboard')
})

// after
import { fillLoginForm } from '../support/login'

it('signs in through the identity provider', () => {
  const user = { email: 'ada.lovelace@example.com', password: 'c0rrect-h0rse-battery' }

  cy.visit('/')
  cy.on('uncaught:exception', (err) => !err.message.includes('analytics is not defined'))
  cy.visit('https://auth.example.com/login')
  fillLoginForm(user)
  cy.get('.consent-scope').should('have.text', 'profile email')
  cy.location('pathname').should('eq', '/dashboard')
})
```

## Tabs

- **`cy.tab(url?)`** drives a tab or popup the app opens; legacy can't drive another tab at all.
- **Electron** doesn't support `cy.tab()`.
- **`cy.url`, `cy.title`, `cy.reload`, `cy.go` and screenshots** act on the AUT, not on the tab from `cy.tab()`.
- **The newest matching tab** is used, and tabs aren't brought to the front.

## `cy.visit` callbacks and page events

- **`onBeforeLoad` and `onLoad` run inside the AUT's own window**, sent as source. They can't use the test's variables, closures or commands such as `cy.stub`; values come in through the new `args` option (JSON) as their second argument.
- **`onBeforeLoad`** runs before the AUT's scripts in the document the visit loads.
- **`onLoad` is awaited**, so an `async` callback finishes, and its rejection fails the visit, before the visit resolves.
- **Code that runs on page load is added with `cy.onPage` or `Cypress.onPage`, and runs inside the AUT's own window**, sent as source: `cy.onPage('window:before:load', { args }, (win, args) => {})`. A `window:before:load` handler runs before the scripts of every document the AUT frame loads, including ones a click or a redirect loads, and a `window:load` handler runs once each loads. A `window:load` handler that returns a promise is awaited for up to `pageLoadTimeout` (past that the test fails, though the handler keeps running in the page), and the visit or reload that loaded the page waits for it; a click that navigates doesn't. The legacy driver doesn't await `window:load` handlers. What either kind of handler throws or rejects with fails the test, even once its commands have finished, and so does a failure to send `window:before:load` handlers to the AUT. If the page navigates away while a `window:load` handler awaits, the handler ends there and the next page's load runs the handlers again. Neither runs in the app's own iframes. Values come in through `args`, which have to survive a JSON round trip: a function, a `Date` or a cycle fails the next command. A handler added with `cy.onPage` lasts the test and one added with `Cypress.onPage` lasts the spec; each call returns a function that removes the handler. The driver reads the handlers before each command and sends `window:before:load` ones to the AUT when they've changed, so one added in the middle of a command (such as in a `.then()` callback) reaches the AUT before the next command, not before a page load that command triggers. The spec never calls them, so `this`, a returned value and the spec's own state aren't available to them. `onPage` is only available with the experimental driver; under the legacy driver it throws, pointing to `on`.
- **`on` and `once` refuse `window:before:load` and `window:load`**: `cy.on('window:load', fn)` throws, pointing to `onPage`, since the spec can't read the AUT's window. A spy or a counter in the test can't watch page loads: have an `onPage` handler change the page and assert on that.
- **A callback or handler that fails because it ran in the AUT says so.** A `ReferenceError` adds that it ran in the AUT and that, if the missing name is a test variable it closed over, its value comes in through `args` (the error may also come from the app's own code that the handler called); using `cy` throws an error pointing to `cy.window().then((win) => cy.stub(win, 'fetch'))` before `cy.visit()`. That's how to stub the AUT's window before its scripts run: `cy.window()` yields a window locator, and a stub or spy created on it before the visit is installed in every new AUT document.
- **What a `window:before:load` handler throws fails the test**, reported over a synchronous internal request before the page's scripts run, and so does what a `window:load` handler throws.

## Uncaught errors

- **Errors reach `uncaught:exception` asynchronously.** Chrome and Electron report them through CDP (`Runtime.exceptionThrown`). In Firefox and WebKit, whose protocols can't report them faithfully (Firefox mixes in its own diagnostics, such as rejected cookies, and drops a rejection's stack; WebKit doesn't report rejections), the AUT script listens for `error` and `unhandledrejection` as the legacy bootstrap does and reports each over a synchronous internal request. Before each test or hook ends, the driver waits for one round trip to the AUT (up to 1s) and for the errors already reported, so an error thrown by the last command still fails it. The handler's third argument (the promise) is always `undefined`.
- **An error from a cross-origin script** in the AUT reads "Script error." in Firefox and WebKit, as it does with the legacy driver. Chrome reports its details.

## Dialogs

- **The server answers every dialog straight away**, because an open dialog blocks the runner too when they share a renderer process: alerts and confirms are accepted, `beforeunload` is accepted, and prompts get `null`. Legacy leaves prompts as real, blocking dialogs.
- **`window:alert`, `window:confirm` and `window:confirmed` fire afterwards**, as notifications. A `window:confirm` handler that returns `false` can't refuse the confirm; Cypress warns and suggests `cy.stub(win, 'confirm').returns(false)`, which replaces `confirm` so no dialog opens.
- **Headed runs** briefly show the real dialog.

To refuse a confirm, stub `window.confirm` to return `false` instead of returning `false` from a `window:confirm` handler. The stub replaces `confirm`, so no dialog opens and `window:confirm` doesn't fire: assert on the stub's calls rather than in a handler. Create the stub after `cy.visit`, and it works with both drivers; with the experimental driver, a stub created before `cy.visit` also applies to every page the AUT loads (see [`cy.stub` and `cy.spy`](#cystub-and-cyspy)).

```js
// before
cy.visit('/projects/42')
cy.on('window:confirm', (message) => {
  expect(message).to.eq('Delete this project?')

  return false
})
cy.get('.delete-project').click()
cy.get('.project-title').should('exist')

// after
cy.visit('/projects/42')
cy.window().then((win) => cy.stub(win, 'confirm').as('confirm').returns(false))
cy.get('.delete-project').click()
cy.get('@confirm').should('have.been.calledWith', 'Delete this project?')
cy.get('.project-title').should('exist')
```

## `cy.evaluate`

- **`cy.evaluate(fn)` runs `fn` in the page's main world** and yields what it returns, for what the agent's isolated world can't see: the app's own objects, framework instances such as `__vue_app__`, expandos and custom elements' class properties. It's only registered with the experimental driver; the legacy driver has no `cy.evaluate`, and its types are in `cypress/types/experimental-driver`.
- **As a parent command its first argument is `args`**, if the options pass one: `cy.evaluate({ args: { id: 7 } }, ({ id }) => window.store.getState().users[id].name)`. **Chained, its first argument is the subject**, and `args` is the second. After any command that yields elements (`cy.get()`, `cy.contains()`, `.find()`, `.first()`, `.frame()`, `cy.tab()` and so on) that's the array of elements it finds, after `cy.document()` the document, and after `cy.window()` the window, or the value at the path `.its()` added to it, retrying while a property on that path is `null` or `undefined` or throws when read, as a cross-origin window does. A query that finds no elements fails with its usual error, as with any command chained off it. Any other subject fails with an error.
- **The agent's world finds the subject's elements, and the server hands them to the main world** by reference (CDP `DOM.resolveNode`, BiDi `sharedId`, Playwright adopting the handles). It runs in the iframe or tab the subject is in, and in the AUT as a parent command.
- **`fn` is sent as source**, as part of a function the protocol calls rather than evaluated, so the AUT's Content-Security-Policy doesn't block it. It can't use the test's variables, closures or `cy` commands, and code a build step or coverage tool adds to it, such as `_this`, a downleveled `async` or coverage counters, throws a `ReferenceError` in the AUT.
- **`args` and the result cross as JSON**, so objects lose their prototypes. `args` can't hold functions, which fails with an error as `.invoke()` does. In the result, an object with a `toJSON()` comes back as what that returns, `undefined` survives, functions become placeholders that keep their name, a property whose getter throws becomes `'[Threw: <message>]'`, and an element nested in the result becomes a description such as `<li#two>`. A returned promise is awaited, for as long as the command's `timeout` allows: one that never settles fails the command, and the server stops waiting on it. Returning an element, or an array, `NodeList`, `HTMLCollection` or jQuery object of elements, fails with an error, as does a result over 1,000,000 characters of JSON: return the part you need rather than a whole store or component instance.
- **A callback that navigates** (`form.submit()`, `location.assign()`) and then returns yields its value, and the next command waits for the new page as it does after a click. If the page unloads before `fn` finishes, such as while it awaits a promise, the command fails rather than running `fn` again. A navigation that starts after `fn` returns, such as a form submission the browser schedules, isn't seen until the browser reports it.
- **It retries with the assertions that follow it**, as `.invoke()` does: it runs once unless an assertion fails, and each retry runs `fn` again, side effects included. An error `fn` throws is retried too, so `cy.evaluate(() => window.store.getState())` waits for the app to create its store.

## `cy.stub` and `cy.spy`

- **`cy.window()` yields a window locator**, which `cy.stub` and `cy.spy` target: `cy.window().then((win) => cy.stub(win, 'open'))`. Reach an object on the window with `.its()`, which records the property path rather than reading it: `cy.window().its('console').then((console) => cy.spy(console, 'log'))`. Reading a property off the locator itself yields `undefined` or, for a common one such as `win.location`, fails with an error.
- **A recorder in the AUT** replaces the method and reports each call to a sinon spy in the spec, so `.as()`, `cy.get('@alias').should(...)` and the command log work. Calls arrive asynchronously, so assert with `.should()` rather than a bare `expect` right after an action.
- **Arguments and return values are JSON copies.** Functions become named placeholders (so `sinon.match.func` matches), DOM nodes become strings like `<button#id>`, and `this` isn't recorded.
- **Behaviors** are `returns`, `resolves`, `throws`, `rejects`, `callsFake` and `callThrough`, plus their `withArgs` versions.
- **`withArgs` compares arguments as JSON**, so a sinon matcher, such as `withArgs(sinon.match.string)`, never matches in the AUT, and the behaviors set on it don't apply: the stub falls back to its default. Assertions still take matchers, since calls are recorded in the spec: `withArgs(sinon.match.string).callCount`, its alias and `calledWith(sinon.match…)` work. JSON comparison also differs from sinon's deep equality for key order, `NaN`, `undefined` inside objects, `Date`, `Map`, `Set` and class instances.
- **`callsFake` runs its function in the AUT, sent as source**, so it can't use the test's variables, `cy`, `expect` or the test's `this`. A fake that reads a test variable fails the test with an error that names the variable, when it throws the `ReferenceError` or an async fake rejects with it; the page then gets `undefined`, or a promise that resolves `undefined`. An async fake's other rejections reach the page as they are, so one it doesn't handle still reaches `uncaught:exception`. One read later in a callback the fake schedules reaches the app as an ordinary error. Return static data with `.returns()`, `.resolves()` or `withArgs(x).returns(y)`; read calls from the stub's `callCount` and `args` rather than recording them in a variable; pass data with `cy.visit`'s `args` option, set it on the window in `onBeforeLoad` and read it from `window` in the fake; or call the original with `.callThrough()`. A name that happens to match a page global, such as `name` or `status`, gives the page's value instead of failing, and a bundled import becomes a mangled name such as `_fixtures_user__WEBPACK_IMPORTED_MODULE_0__`.
- **A stub applies to every AUT page loaded during the test**, from before the page's scripts run; legacy stubs live on one window.
- **A stub created before `cy.visit` waits for objects the page creates**: `cy.window().its('analytics').then((analytics) => cy.stub(analytics, 'track'))` is installed when the page assigns `window.analytics`, and again each time it assigns a new one, at each level of a deeper path such as `app.api.save`. The legacy workaround, an `Object.defineProperty` trap on the window, isn't needed and can't be set on a window locator.
- **A stub created after the page has loaded fails the next command** with "Cypress could not apply…" when the current page lacks the object or method on its path, as legacy fails right away for a missing object or sinon's "non-existent property". The exception is a next command that can load a page, `cy.visit`, `cy.reload` or `cy.go`: the stub then waits for that page to create the object, as one created before the first visit does. It's checked again once that command is done, so a `cy.go` or hash-only `cy.visit` that stays in the same document still fails the command after it.
- **Assigning a stub or spy to a window locator defines it in the AUT**: `cy.window().then((win) => { win.sendEvent = cy.stub().as('sendEvent') })` defines a global `sendEvent` function in the current document and every later one, with the behaviors set on it before or after. The locator's type has no such property, so TypeScript needs a cast, such as `(win as Cypress.WindowLocator & { sendEvent?: unknown }).sendEvent = cy.stub()`. Reading `win.sendEvent` back still yields `undefined`, and assigning any other value fails, pointing to `cy.visit`'s `args` and `onBeforeLoad`.
- **Only the AUT window can be stubbed this way.** `cy.stub` and `cy.spy` fail for an element or document locator, as in `cy.stub($el, 'click')` or `cy.document().then((doc) => cy.stub(doc, 'execCommand'))`, and for a value read from the AUT, such as one from `.its()` or `.invoke()` on an element, which is a JSON copy. `$el[0]` fails before it reaches `cy.stub`. Stub through a `cy.window()` path instead, `cy.window().its('document').then((doc) => cy.stub(doc, 'execCommand'))`, or stub the prototype that provides an element's method, `cy.window().its('HTMLElement.prototype').then((proto) => cy.stub(proto, 'focus'))`.
- **In Chrome and WebKit the recorder reports through a global**, `window.__cypressRemoteStubCall`, that the app can see. Firefox uses a BiDi channel instead.

## `cy.clock` and `cy.tick`

- **The clock runs in the AUT** (Cypress's `@sinonjs/fake-timers` clock, bundled as `cypress_remote_clock.js`) and is installed in every page the AUT loads while it's on, starting from the time it was created with, as legacy rebinds its clock to each new window.
- **`clock.tick()`, `clock.setSystemTime()` and `clock.restore()` return before the AUT has run them.** `tick` returns the new time and `details()` reflects each call right away, as in legacy. The next command, and the end of the test, wait for the AUT to catch up, so they see the call's effect and fail with any error it threw. Code later in the same `.then` can't see the effect in the AUT, such as the time `new win.Date()` returns.
- **An error a timer callback throws during `clock.tick()`** fails the next command or `cy.tick()`, not the `clock.tick()` call.
- **Timers in the AUT's own iframes aren't faked**, as with legacy.

## Test Replay

Findings from recording the same spec under both drivers in Chrome and Electron against the cloud stub; nothing here has been fixed yet.

- **Only Chrome and Electron are recorded**, as with the legacy driver.
- **Recording injects into the AUT.** The capture protocol injects its recorder into the AUT's main world over CDP, so "nothing is injected into the AUT" holds only for runs that don't record.
- **The AUT's DOM, network, console and uncaught errors are recorded**, including for a cross-site AUT and its iframes.
- **Commands have no snapshots or highlights**, so selecting a command doesn't jump to its moment in the recording. The protocol takes its snapshot from the runner's view of the AUT's document, which a cross-origin AUT doesn't have.
- **Actions show as pending**, and each reports a capture error, because the agent sends only `{ x, y }` coordinates where the protocol expects the full set.
- **URL changes without a page load, and page loads after the first, were missing.** The command log reports them now; the recording hasn't been checked since.
- **Tabs driven with `cy.tab()` aren't recorded**, since the protocol is connected only to the runner's tab.

## Changes that affect every run

These ship with the experimental driver work but change behavior without it:

- **Firefox** opens `target=_blank` links as tabs (`browser.link.open_newwindow` = 3) and clamps background tab timers to 4ms instead of 1s.
- **Firefox and WebKit** close leftover tabs before each test, as Chrome does.
- **WebKit** no longer leaves a new tab's first request hanging, so `target=_blank` tabs open.
- **`cy.clearCookie` in WebKit** yields the cookie it cleared, or `null` when none matched, as in Chrome and Firefox, instead of the name and domain it was asked for.
- **`document.cookie` under `cy.origin`** treats a cookie written with a `Domain` attribute as a domain cookie rather than a host-only one, so deleting it through `document.cookie` also removes it from the browser.
- **The proxy records the AUT's URL when its document is answered with a 304**, as it does for a 200, so cross-origin cookies are attached for the page the AUT is on.
- **Chromium frame evaluation** (`get:aut:url`, `get:aut:title`, reload, history navigation and `cy.press`) runs only in a frame's main world, never in an isolated world such as an extension's.
- **`cy.screenshot`** restores the AUT's scroll position and overflow styles when it fails, such as on a zero-height element.
- **`.scrollIntoView`** checks `duration` and `easing` before it scrolls, so an invalid value no longer leaves the window's `contentWindow` property set.
