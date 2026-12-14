# Release Process

These procedures concern the release process for the Cypress binary and `cypress` npm module.

The `@cypress/`-namespaced NPM packages that live inside the [`/npm`](../npm) directory are automatically published to npm (with [`semantic-release`](https://semantic-release.org/intro/)) upon being merged into `develop`. You can read more about this in [CONTRIBUTING.md](../CONTRIBUTING.md#releases).

[Anyone can build the binary and npm package locally](./building-release-artifacts.md), but you can only deploy the Cypress application and publish the npm module `cypress` if you are a member of the `cypress` npm organization.

## Publishing

### Prerequisites

- Ensure you have the following permissions set up:
  - An AWS account with permission to access and write to the AWS S3, i.e. the Cypress CDN.
  - Permissions for your npm account to publish the `cypress` package.

- [Set up](https://cypress-io.atlassian.net/wiki/spaces/INFRA/pages/1534853121/AWS+SSO+Cypress) an AWS SSO profile with the [Team-CypressApp-Prod](https://cypress-io.atlassian.net/wiki/spaces/INFRA/pages/1534853121/AWS+SSO+Cypress#Team-CypressApp-Prod) role. The release scripts assumes the name of your profile is `prod`. Make sure to open the "App Developer" expando for some necessary config values. Your AWS config file should end up looking like the following:

    ```
    [profile prod]
    sso_start_url = <start_url>
    sso_region = <region>
    sso_account_id = <account_id>
    sso_role_name = <role_name>
    region = <region>
    cli_pager = <pager>
    ```

- Set up the following environment variables:
  - For commenting on the released issues in step 19, you'll need the `cypress-bot` GitHub app credentials, with the private key base64-encoded. These can be found in 1Password.
    ```text
    GITHUB_APP_CYPRESS_INSTALLATION_ID=
    GITHUB_APP_ID=
    GITHUB_PRIVATE_KEY=
    ```

  - For purging the Cloudflare cache (needed for the `prepare-release-artifacts` script in step 6 and `binary-release` in step 14), you'll need `CF_ZONEID` and `CF_TOKEN` set. These can be found in 1Password.
      ```text
      CF_ZONEID="..."
      CF_TOKEN="..."
      ```

- Ensure that you have the following repositories checked out locally and ready to contribute to:
  - [`cypress-realworld-app`](https://github.com/cypress-io/cypress-realworld-app)
  - [`cypress-documentation`](https://github.com/cypress-io/cypress-documentation)
  - [`cypress-docker-images`](https://github.com/cypress-io/cypress-docker-images)


If you don't have access to 1Password, ask a team member who has done a deploy.

### Before Publishing a New Version

In order to publish a new version of the `cypress` package to the npm registry, CI must build and test it across multiple platforms and test projects. CI is set up to do the following on every commit to `develop`:

1. Build the npm package with the [next target version](./next-version.md) baked in.
2. Build the Linux, Mac & Windows binaries on CircleCI. Linux x64 builds on every commit; Linux ARM64, Mac, and Windows build from the nightly schedule or a manual trigger (see below).
3. Upload the binaries and the new npm package to the AWS S3 Bucket `cdn.cypress.io` under the "beta" folder.
4. [Launch test projects](./testing-other-projects.md) using the newly-uploaded package & binary instead of installing from the npm registry.

Multiple test projects are launched for each target operating system and the results are reported
back to GitHub using status checks so that you can see if a change has broken real-world usage
of Cypress. You can see the progress of the test projects by opening the status checks on GitHub:

![Screenshot of status checks](https://i.imgur.com/AsQwzgO.png)

### Releasing a previous major

A previous major is maintained on a `vN` branch, for example `v15`. The [next version](./next-version.md) is worked out from the newest published version of that major, found through the nearest `vN.*` tag on the branch, so a `v15` build produces `15.Y.Z` without setting `NEXT_VERSION`.

Follow the same steps below. Where a step differs, it has a **Previous major** note. Most of the differences keep the `latest` npm tag, the download manifest, the `cypress/included:latest` image and the latest GitHub release on the current major.

The `@cypress/`-namespaced npm packages are only released from `develop`. A fix to one of them reaches previous-major users through a `develop` release, as long as that package's `cypress` peer range still includes the previous major.

### Publishing with the release workflow

The `release` workflow in CircleCI builds the step 6 npm package, runs steps 16 to 19 below, and opens the step 11 changelog PR and the step 12 Docker images PR. Moving the binaries and updating the download manifest stay manual, since they need AWS and Cloudflare credentials. Use it once its [one-time setup](#release-workflow-setup) is done. Run those steps by hand instead when the setup isn't in place yet, or when a workflow job fails partway and you need to finish the release.

Every pipeline on `develop` or `vN` that sets `run-platform-workflows=true` includes a `release` workflow: the nightly and weekly schedules, and any Trigger Pipeline run with that parameter. A run with `force-persist-artifacts=true` instead builds the same binaries but has no `release` workflow. It releases that pipeline's commit, at the version [`get-next-version`](./next-version.md) gives for it, which is the version its binaries were built with.

1. Do steps 1 to 4. The pipeline from step 4 is the one to release.
2. In that pipeline's `release` workflow, check the version and commit that `release-resolve-version` prints. If `release-preflight` failed, read why: it flags a `cypress-example-kitchensink` release newer than the one `packages/example` pins, and `on.cypress.io` links that don't resolve. Neither blocks the release, since fixing either needs a new commit and build. Then approve `approve-release`. `release-validate` fails unless every other workflow in the pipeline passed, the version is newer than `latest` (or `latest-vN`) and not yet on npm, and a `vN` pipeline is releasing an `N.Y.Z` version. The workflow then builds the stable npm package.
3. Do step 5, then move the binaries with `node ./scripts/binary.js move-binaries --sha <commit sha> --version X.Y.Z`, the part of step 6 that needs credentials. Download `cypress-prod.tgz` from the Artifacts tab of the `release-build-npm-package` job, and publish it by doing steps 7 and 8 with that file in place of `/tmp/cypress-prod.tgz`. Then approve `approve-npm-published`, which lets the workflow open the step 12 Docker images PR.
4. Do steps 9 and 10. For step 11, edit the changelog section that `release-draft-changelog` committed to cypress-documentation's `release/X.Y.Z` branch. It adds to the branch if it already exists, so other changes for the release stay, and opens a draft PR from it or comments on the PR already open. Claude wrote the section from the pull requests with a user-facing type merged since the previous release, and the PR lists any it left out and anything it could not check. For step 12, review the PR that `release-open-docker-images-pr` opened in `cypress-docker-images`: it sets `CYPRESS_VERSION` and, for a `develop` release, moves each browser to its latest stable version that has a Linux download and `GECKODRIVER_VERSION` to the latest geckodriver release. For a `develop` release, also do step 13.
5. Do step 14 and merge the documentation PR from step 11, so the changelog section the release comments link to is live. Then approve `approve-release-promotion`. The workflow tags the commit, creates the GitHub release, and comments on the issues and pull requests in the release.
6. Continue from step 15, merging the Docker images PR. The workflow has already done steps 17, 18 and 19, and for a `develop` release step 16 too: `release-deploy-example` redeploys `example.cypress.io` after the GitHub release.

If a workflow failed on a flake, rerun it until it passes, then rerun the `release` workflow from failed.

#### Release workflow setup

These are CircleCI and GitHub settings, not code:

- **`test-runner:release` context**: restricted to the release group, with an expression restriction that allows only `develop` and `vN` branches. It holds `ANTHROPIC_API_KEY`, `RELEASE_GITHUB_TOKEN`, `RELEASE_GIT_AUTHOR`, and the `cypress-bot` GitHub App's `GITHUB_APP_ID`, `GITHUB_APP_CYPRESS_INSTALLATION_ID` and base64-encoded `GITHUB_PRIVATE_KEY`, which `release-comment-on-issues` posts as. An approval from someone outside the group fails at the next job that uses the context.
- **`RELEASE_GITHUB_TOKEN`**: a token that can create tags and releases in `cypress-io/cypress` and push to its `gh-pages` branch, and push branches and open pull requests in `cypress-io/cypress-docker-images` and `cypress-io/cypress-documentation`.
- **`RELEASE_GIT_AUTHOR`**: the `Name <email>` the `gh-pages` deploy commits are authored as, matching the owner of `RELEASE_GITHUB_TOKEN`.

### Steps to Publish a New Version

In the following instructions, "X.Y.Z" is used to denote the [next version of Cypress being published](./next-version.md).

_Note: It is advisable to notify the team that the `develop` branch is locked down prior to beginning the release process_

1. Install and test the pre-release version to make sure everything is working. See [Install Pre-Release Version docs](https://docs.cypress.io/guides/references/advanced-installation#Install-pre-release-version) for more details.
    - Install the new version:
        - Globally: `npm install -g <cypress.tgz path>`
        - or in a project: `npm i -D cypress@file:<cypress.tgz path>`
    - Run a quick, manual smoke test:
        - `cypress open`
        - Go into a project, run a quick test, make sure things look right
    - Optionally, install the new version into an established project and run the tests there
        - [cypress-realworld-app](https://github.com/cypress-io/cypress-realworld-app) uses yarn and represents a typical consumer implementation.
    - Optionally, do more thorough tests, for example test the new version of Cypress against the Cypress Cloud repo.

2. Ensure all changes to the links manifest to [`on.cypress.io`](https://github.com/cypress-io/cypress-services/tree/develop/packages/on) have been merged to `develop` and deployed. `yarn check-on-cypress-links` lists every `on.cypress.io` link in shipped code that doesn't resolve to a docs page.

3. (optional) Create a Release PR -
   Bump, submit, get approvals on, and merge a new PR. This PR should:
    - Bump the [`packages/example`](../packages/example) dependency if there is a new [`cypress-example-kitchensink`](https://github.com/cypress-io/cypress-example-kitchensink/releases) version, and `yarn` to ensure the lockfile is up to date.
    - NOTE: If a new version of [`cypress-example-kitchensink`](https://github.com/cypress-io/cypress-example-kitchensink/releases) is not needed, this step can be skipped and the last build off `develop` can be used below.

4. Once the `develop` branch is passing in CI and you have confirmed the `cypress-bot` has commented on the commit with the pre-release versions for `darwin-x64`, `darwin-arm64`, `linux-x64`,`linux-arm64`, and `win32-x64`, publishing can proceed.

    `darwin-x64`, `darwin-arm64`, `linux-arm64`, and `windows` don't build on every `develop` commit — they run from a nightly CircleCI Scheduled Pipeline instead (see [`.circleci/AGENTS.md`](../.circleci/AGENTS.md)). Merges to `develop` cut off at 8PM EST the day before a release. Wait for that night's scheduled build to land on the release sha, and confirm it's green, before starting release day. If the schedule missed the sha or failed, trigger it manually with `run-platform-workflows=true` on that exact sha.

    Tips for getting a green build:
     - If the `windows` workflow is failing with timeout errors, you can retry from the last failed step.
     - Sometimes a test can get stuck in a failing state between attempts on the `windows` workflow. In these cases, kicking off a full run of the workflow can help get it into a passing state.
     - If the `linux-x64` workflow fails due to a flaky test but percy finalizes the build, you *must* restart the workflow from the failed steps. Restarting the entire workflow after a finalized Percy build can cause Percy to fail the next attempt with a "Build has already been finalized" error, requiring pushing a new commit to start fresh.

    **Previous major**: a push to `vN` builds only Linux x64. Unless the weekly `vN` schedule already ran on the release sha, trigger a pipeline on it with `run-platform-workflows=true` to build the other four platforms.

5. Log into AWS SSO with `aws sso login --profile <name_of_profile>`. If you have setup your credentials under a different profile than `prod`, be sure to set the `AWS_PROFILE` environment variable to that profile name for the remaining steps. For example, if you are using `production` instead of `prod`, do `export AWS_PROFILE=production`.

6. Use the `prepare-release-artifacts` script (Mac/Linux only) to prepare the latest commit to a stable release. When you run this script, the following happens:
    * the binaries for `<commit sha>` are moved from `beta` to the `desktop` folder for `<new target version>` in S3
    * the Cloudflare cache for this version is purged
    * the pre-prod `cypress.tgz` NPM package is converted to a stable NPM package ready for release

    ```shell
    yarn prepare-release-artifacts --sha <commit sha> --version <new target version>
    ```

    You can pass `--dry-run` to see the commands this would run under the hood.

    Each binary copied to `desktop` records the commit it was built from. If `desktop` already has binaries for this version from another commit, or from before commits were recorded, the script stops without copying anything and lists them. Binaries from the same commit are copied again, so a rerun after a partial failure works. Once you've confirmed the existing binaries should be replaced, for example because a first release attempt was abandoned before publishing to npm, pass `--replace`.

    **Previous major**: pass the branch the build ran on, because the pre-release npm package is stored under it:

    ```shell
    yarn prepare-release-artifacts --sha <commit sha> --version <new target version> --branch vN
    ```

7. Validate you are logged in to `npm` with `npm whoami`. Otherwise log in interactively with `npm login`, as the npm service account. The login prompts for a 2FA one-time password, so the service account must have 2FA enabled.
   If you are not already a Cypress package maintainer, contact a team member who is to get you added.

8. Publish the generated npm package under the `dev` tag, using the npm service account. Trusted publishing only works from CI, so the `cypress` package is published by hand. This step needs only the interactive 2FA login from the previous step. It does not use the `NPM_TOKEN` in the `org-npm-credentials` CircleCI context, and rotating or revoking that token does not affect it.

    ```shell
    npm publish /tmp/cypress-prod.tgz --tag dev
    ```

    **Previous major**: publish under the `latest-vN` tag instead of `dev`, so `dev` and `latest` keep pointing at the current major. Every release of that major reuses the tag, so leave it in place afterwards.

    ```shell
    npm publish /tmp/cypress-prod.tgz --tag latest-vN
    ```

9. Double-check that the new version has been published under the `dev` tag using `npm view cypress dist-tags`. The `latest` tag should still point to the previous version. Example output:

    ```text
    $ npm view cypress dist-tags
    { latest: '14.5.3', dev: '14.5.4' }
    ```

    **Note**: It may take several minutes for `npm view` to reflect the latest version info.

    **Previous major**: check that `latest-vN` points to the new version and that `latest` and `dev` haven't moved.

10. Test `cypress@X.Y.Z` to make sure everything is working.
    - Install the new version: `npm install -g cypress@X.Y.Z`
    - Run a quick, manual smoke test:
        - `cypress open`
        - Go into a project, run a quick test, make sure things look right
    - Install the new version into an established project and run the tests there
        - [cypress-realworld-app](https://github.com/cypress-io/cypress-realworld-app) uses yarn and represents a typical consumer implementation.
    - Optionally, do more thorough tests, for example test the new version of Cypress against the Cypress Cloud repo.

11. Review the release-specific documentation and changelog PR in [cypress-documentation](https://github.com/cypress-io/cypress-documentation). If there is not already a release-specific PR open, create one.
    - To draft the section without the release workflow, run `node scripts/draft-changelog.mts --version X.Y.Z --dry-run` on the release commit with `GH_TOKEN` and `ANTHROPIC_API_KEY` set. Drop `--dry-run` to commit it to `release/X.Y.Z`.
    - Otherwise, draft the changelog section for this version in cypress-documentation's [`docs/app/releases/changelog.mdx`](https://github.com/cypress-io/cypress-documentation/blob/main/docs/app/releases/changelog.mdx) from the user-facing PRs merged since the last release (their titles, descriptions, especially "How has the user experience changed?", diffs and linked issues), following [Writing the Cypress Changelog](./writing-the-cypress-changelog.md). Adjust any `docs.cypress.io` links to use host-relative paths.
    - Add the release date in `_Released MMM DD, YYYY_` format below the version header in the `changelog.mdx` entry.
    - Merge any release-specific documentation changes into the main release PR.
    - You can view the doc's [branch deploy preview](https://github.com/cypress-io/cypress-documentation/blob/main/CONTRIBUTING.md#pull-requests) by clicking 'Details' on the PR's `netlify-cypress-docs/deploy-preview` GitHub status check.

    **Previous major**: the changelog is ordered by version, so the entry goes below the current major's sections, above the previous release of the same major.

12. Create new Docker images in [`cypress-docker-images`](https://github.com/cypress-io/cypress-docker-images) with the new Cypress version and the latest stable browsers. Create one PR in which you update [factory/.env](https://github.com/cypress-io/cypress-docker-images/blob/master/factory/.env):
    - `CYPRESS_VERSION` — the new Cypress version.
    - `CHROME_VERSION` and `CHROME_FOR_TESTING_VERSION` — look each up separately. They come from different sources, so their latest stable versions often differ.
    - `EDGE_VERSION`
    - `FIREFOX_VERSION` — Firefox ships a new major version every 2 weeks, so expect this to have changed since the last release.
    - `GECKODRIVER_VERSION` — only if a newer release exists.

    Find each version at the link in the comment above it in `factory/.env`. If a browser is already on its latest stable version, say so in the PR description so reviewers know it was checked. Don't change `FACTORY_VERSION` or the factory CHANGELOG for these updates. Ensure the Docker images are reviewed and have passing tests before proceeding.

    **Previous major**: don't touch `factory/.env`, since that would move `cypress/included:latest` back to the previous major. Instead, update only `CYPRESS_VERSION` in `factory/maintenance/N.env`, for example [factory/maintenance/15.env](https://github.com/cypress-io/cypress-docker-images/blob/master/factory/maintenance/15.env). Its browsers are pinned, so leave every other version alone. The PR's CI fails until the version is on npm, so rerun it after step 8. See [Maintenance releases](https://github.com/cypress-io/cypress-docker-images/blob/master/CONTRIBUTING.md#maintenance-releases).

13. **Skip for a previous major**, since this would move `latest` back to the previous major. Make the new npm version the "latest" version by updating the dist-tag `latest` to point to the new version:

    ```shell
    npm dist-tag add cypress@X.Y.Z
    ```

14. Run `binary-release` to update the [download server's manifest](https://download.cypress.io/desktop.json). This will also ensure the binary for the version is downloadable for each system.

    ```shell
    yarn binary-release --version X.Y.Z
    ```

    **Previous major**: run it as usual. It leaves `desktop.json` on the current major when the released version is older, and prints `Leaving the manifest at <current version>`. It still checks that the version is downloadable.

15. Merge the documentation PR from step 11 and the new docker image PR created in step 12 to release the image.

16. **Skip for a previous major.** If needed, deploy the updated [`cypress-example-kitchensink`][cypress-example-kitchensink] to `example.cypress.io` by following [these instructions under "Deployment"](../packages/example/README.md).
    - Build `@packages/example` with `yarn workspace @packages/example build`
    - Inspect the contents of `./packages/example/build` before deploying, and ensure it looks correct
    - Run `yarn workspace @packages/example deploy`. This adds changes from `cypress-example-kitchensink` to a commit in the `gh-pages` branch, which will deploy to production with its own CI.
    - Check the deployed site at `https://example.cypress.io` to ensure the new changes deployed correctly.

17. Once the release is complete, tag the commit that was released: the `<commit sha>` passed to `prepare-release-artifacts` in step 6.
    ```shell
    git fetch origin develop
    git log -1 --oneline origin/develop # confirm it matches the step 6 sha
    git tag -a vX.Y.Z -m vX.Y.Z <commit sha>
    git push origin vX.Y.Z
    ```

    **Previous major**: fetch and check `origin/vN` instead of `origin/develop`.

18. Create a new [GitHub release](https://github.com/cypress-io/cypress/releases). Choose the tag you created previously and add contents to match previous releases.

    **Previous major**: uncheck "Set as the latest release", or pass `--latest=false` to `gh release create`, so the current major stays the latest release.

19. Comment on each issue and pull request in the release with the new published version, remove their `stage:` labels, and lock them as resolved. Download the `releaseData.json` artifact from the `verify-release-readiness` job in the pipeline you released, which lists them, and run the following with the `cypress-bot` credentials set:

    ```shell
    node scripts/post-release-comments.mts --release-data <path_to_releaseData.json> --version X.Y.Z
    ```

    Pass `--dry-run` first to see the threads and the comment. A thread that already has the comment isn't commented on again, so the command can be rerun after a partial failure.

20. Notify the team that `develop` is reopen. The release announcement to the [releases](https://cypressio.slack.com/archives/CQJB4V3QU) channel is automatically handled by the GitHub bot. If additional details are needed, they can posted as a reply to the release announcement.

21. Check all `cypress-test-*` and `cypress-example-*` repositories, and if there is a branch named `x.y.z` for testing the features or fixes from the newly published version `x.y.z`, update that branch to refer to the newly published NPM version in `package.json`. Then, get the changes approved and merged into that project's main branch. For projects without a `x.y.z` branch, you can go to the Renovate dependency issue and check the box next to `Update dependency cypress to X.Y.Z`. It will automatically create a PR. Once it passes, you can merge it. Try updating at least the following projects:
    - [cypress-realworld-app](https://github.com/cypress-io/cypress-realworld-app/issues/41)
    - [cypress-example-recipes](https://github.com/cypress-io/cypress-example-recipes/issues/225)

Take a break, you deserve it! 👉😎👉

[cypress-example-kitchensink]: https://github.com/cypress-io/cypress-example-kitchensink
