# Cypress App - Writing the Release Changelog

Cypress prefers hand tailored release notes over auto generated release notes, primarily, user experience is highly valued at Cypress.

The changelog for the Cypress App lives in [changelog.mdx](https://github.com/cypress-io/cypress-documentation/blob/main/docs/app/releases/changelog.mdx) in the [cypress-documentation](https://github.com/cypress-io/cypress-documentation) repository and is published on the [doc site](https://on.cypress.io/changelog). Pull requests to this repository do not add changelog entries. Each release's section is drafted at release time from the pull requests merged since the last release, and this guide is the style guide for that draft.

A release workflow job will feed this guide to a model that drafts the section from each user-facing pull request's title, description (especially the pull request template's "How has the user experience changed?" section), diff and linked issues, and opens a pull request to `changelog.mdx`. Until that job exists, the releaser drafts the section from those pull requests by following this guide (see step 11 of the [Release Process](./release-process.md)).

## Which Pull Requests Get an Entry

The changelog should include anything that was merged into the `develop` branch of the Cypress repo since the last release that is a user-affecting change. The pull request title's prefix says whether it is one:
- `breaking` - A breaking change that will require an MVB
- `dependency` - A change to a dependency that impacts the user
- `deprecation` - An API deprecation notice for users
- `feat` - A new feature
- `fix` - A bug fix or regression fix
- `misc` - A miscellaneous user-facing change, like a UI update which is not a fix or enhancement to how Cypress works
- `perf` - A code change that improves performance

These prefixes do **not** get an entry:
- `chore` - Changes to the build process or auxiliary tools and libraries
- `docs` - Documentation only changes
- `refactor` - A code change that neither fixes a bug nor adds a feature
- `revert` - Reverts a previous commit
- `test` - Adding missing or correcting existing tests
- `internal` - Work that is real and may well ship publicly later, but is not reachable by users yet — typically behind a feature flag, an internal-only build, or a gated rollout. Its entry is written in the release that actually exposes it, as `feat` or `fix` at that point.

A `fix` prefix asserts the change ships to users, so do not skip its entry because the impact looks internal.

Leave out a pull request that a later pull request in the same release reverted: the change never shipped to users.

This changelog describes the **binary**. Only pull requests that change files under `cli/` or `packages/` get an entry, so one touching only `npm/`, `system-tests/`, `scripts/`, or docs gets none. The `npm/*` packages are versioned and published independently by semantic-release and never appear here.

## Writing Guidelines

1. A release's section is formatted like the following, with a blank line after the version heading and after every section header. Follow the shape of the existing sections in `changelog.mdx`, including the `_Released MMM DD, YYYY_` line below the version heading.

    ```md
    ## <RELEASE_VERSION>

    **<CHANGE_SECTION>:**

    - <CHANGELOG_ENTRY>
    ```

2. Each section header appears at most once in a release. Group all entries of one change type under it.
3. The changelog entry should be added to the associated change section. The supported change sections for the changelog (that should be listed in the order below) are:

    | change type (by order of impact) | change section | details |
    | -- | -- | --|
    | -- | Summary | A description of the overall changes, usually only provided for **breaking changes** or **large features**, written in coordination with Cypress's marketing to match the language used around the release. It may also link to relevant blogs. [Example](https://on.cypress.io/changelog#7-0-0) |
    | `breaking` | Breaking Changes | Link to the Migration Guide (if any) at the beginning of this section. For each one explain the change, how it affects users, and how users can mitigate the effects of the change (unless it's covered in the Migration Guide). [Example](https://on.cypress.io/changelog#6-0-0) |
    | `deprecation` | Deprecations | Explain each deprecation and that it will be removed in a future release. [Example](https://on.cypress.io/changelog#6-0-0) |
    | `perf` | Performance | [Example](https://on.cypress.io/changelog#7-2-0) |
    | `feat` | Features | [Example](https://on.cypress.io/changelog#8-6-0) |
    | `fix` | Bugfixes | [Example](https://on.cypress.io/changelog#9-1-0) |
    | `misc` | Misc | A user-facing change to how Cypress looks or describes itself, such as a redesigned UI like the browser picker, a correction to the public TypeScript types, or new wording in an error message. [Example](https://on.cypress.io/changelog#6-7-0) |
    | `dependency` | Dependency Updates | A list of dependencies that were updated, downgraded, or removed as well as the version it was changed from. [Example](https://on.cypress.io/changelog#7-2-0) |
4. You may have several changes around a feature that make sense to group. Feel free to do so to make more sense to users consuming the changelog. [Example](https://on.cypress.io/changelog#8-7-0)
    - When several pull requests make the same user-facing change, such as a series that each shrink the runner bundle, write one entry for the combined effect and cite every pull request (or issue) in it, rather than one entry per pull request.
5. Do not refer to 'we' when writing a changelog item. We want to phrase the changelog in a way that emphasizes how the user is impacted. Additionally 'we' may not have addressed the issue, an outside contributor may have.
    - _Example:_ Instead of 'We fixed a situation where a cross-origin error could incorrectly throw in Chrome' write 'Cross-origin errors will no longer incorrectly throw in Chrome in certain situations'.
6. Be as direct as possible in explaining the changes, but with enough clarity that the user understands the full impact. Users should *never* have to click on the link to the issue/PR to understand the change that happened and *absolutely never* have to look at the code to understand the change. If you cannot yourself understand the change from the Changelog entry, add more context.
    - Do not include implementation details (e.g. internal function/file names, refactors, the specific code path that changed, or how the fix works under the hood). Describe only the user-facing impact — what behavior the user will now observe. If a change has no user-facing impact, it does not belong in the changelog.
7. Order the changelog items in order of impact. The most impactful features/bugfixes should be ordered first.
8. If a changelog item is a regression, the description should start with `Fixed a regression in [9.1.0](#9-1-0)` with a link to the release that introduced it.
9. For each changelog item, there should be a link to the issue(s) it addresses, or to the PR it was addressed in when there is no corresponding issue. Every issue the pull request links (or the PR itself) must appear in the entry. Link issues as `https://github.com/cypress-io/cypress/issues/<n>` and pull requests as `https://github.com/cypress-io/cypress/pull/<n>`. The lead-in phrase depends on the change type, per [`change-categories.js`](../scripts/semantic-commits/change-categories.js):
    - `fix` and `perf`, with issues: ``Fixes [#1234](https://github.com/cypress-io/cypress/issues/1234).``
    - `fix` and `perf`, no issue: ``Fixed in [#1234](https://github.com/cypress-io/cypress/pull/1234).``
    - All other change types, with issues: ``Addresses [#1234](https://github.com/cypress-io/cypress/issues/1234).``
    - All other change types, no issue: ``Addressed in [#1234](https://github.com/cypress-io/cypress/pull/1234).``
    - Multiple issues are sorted ascending and joined with a comma and `and`: ``Fixes [#12](https://github.com/cypress-io/cypress/issues/12), [#13](https://github.com/cypress-io/cypress/issues/13) and [#14](https://github.com/cypress-io/cypress/issues/14).``
    - Multiple pull requests follow the same pattern: ``Fixed in [#35633](https://github.com/cypress-io/cypress/pull/35633) and [#35636](https://github.com/cypress-io/cypress/pull/35636).``
10. When a changelog item references a Cypress command, plugin event, or configuration option, link the first mention to its documentation for consistency with existing entries. Prefer the `https://on.cypress.io/<slug>` short link, where the slug is the last segment of the docs path (`docs.cypress.io/app/guides/writing-tests` becomes `on.cypress.io/writing-tests`). Check that the short link redirects to the right page, and fall back to an absolute `https://docs.cypress.io/<path>` URL only when it doesn't. Don't add UTM params to changelog links.
    - _Example:_ `` [`cy.visit()`](https://on.cypress.io/visit) ``, `` [`numTestsKeptInMemory`](https://on.cypress.io/configuration#Global) ``.
11. If a change is only observable under a specific run context (e.g. `cypress run` vs. `cypress open`, or behind an experimental flag), state which context is affected so users can tell whether the change applies to them.
12. Describe a `perf` entry by its effect, such as "starts running specs sooner", without exact timings or percentages. A benchmark measures one machine and one project, so a number from it reads as a promise to every user. Keep the measurements in the pull request.

## Dependency Updates and Security Advisories

Most `dependency` entries exist because a security scan reported an advisory, and users (and their own security teams) scan this section for a specific advisory ID. Follow the established shape: **upgraded what, from and to which versions, to address which advisory, as reported in security scans.**

Dependency updates belong under **Dependency Updates**, even when the pull request was titled `fix` or `fix(deps)` because the upgrade fixes a vulnerability.

```md
- Upgraded `undici` from `6.26.0` to `6.27.0` to address a [CRLF Injection](https://security.snyk.io/vuln/SNYK-JS-UNDICI-17372658) vulnerability reported in security scans. Addressed in [#34121](https://github.com/cypress-io/cypress/pull/34121).
```

- Open with `Upgraded` and the package name in backticks, then ``from `X` to `Y` `` — or just ``to `Y` `` when the previous version was a range.
- Always link the advisory, using whichever source reported it: `https://www.cve.org/CVERecord?id=CVE-…`, `https://github.com/advisories/GHSA-…`, `https://security.snyk.io/vuln/SNYK-JS-…`, or `https://nvd.nist.gov/vuln/detail/CVE-…`.
- Use the vulnerability class as the link text when the advisory names one — *Denial of Service*, *Remote Code Execution*, *Prototype Pollution*, *CRLF Injection*, *ReDoS*. Fall back to the bare advisory ID when it has no descriptive name. A Snyk link may carry the CVE after it in parentheses.
- Close the clause with "reported in security scans", which is what makes these entries greppable. Use `vulnerabilities` when listing more than one advisory.
- Say where the vulnerability actually lived when it is not the package itself — a bundled binary, or a transitive copy — and name any sibling dependencies bumped to keep versions aligned, and why.
- Do not claim Cypress was exploitable. These entries state that the advisory no longer appears in scans; they do not assess whether the vulnerable code path was reachable.

## Formatting

### Entry Shape

Write each entry as one bullet holding a single paragraph. Don't nest a list or add a second paragraph under an entry: either one needs a blank line inside the entry, and a blank line inside any entry makes the whole list render with paragraph spacing between every bullet. To cover several cases, list them in the sentence instead, and keep the "Fixes" or "Addressed in" link at the end of that paragraph.

### Package Names and Versions

Enclose the following in backticks (\`):

| Item                                                                                                     | Pattern                                  | Example                      |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------- |
| [npm package name](https://docs.npmjs.com/creating-a-package-json-file#required-name-and-version-fields) | lower case, hyphen / underscore optional | `tar-fs`                     |
| [semver version](https://semver.org/)                                                                    | `X.Y.Z` (no `v`)                         | `3.1.0`                      |
| [npm semver ranges](https://github.com/npm/node-semver/blob/main/README.md#ranges)                       | caret `^`, tilde `~`, comparator         | `^3.0.0` `~0.6.1` `>=15.0.4` |

No backticks for:

| Item                      | Pattern | Example |
| ------------------------- | ------- | ------- |
| npm package major version | `X`     | 15      |

## Release

When drafting a release's section, also:
- ensure the section is coherent as a whole
- ensure the change sections are in the correct order
- ensure that the entries are ordered by impact

See [Example pull request](https://github.com/cypress-io/cypress-documentation/pull/5965) adding a new changelog section to the cypress-documentation repository.
