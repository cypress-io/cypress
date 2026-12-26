# CLAUDE.md

## Workflow Orchestration

### 1. Plan Mode Default

- Enter plan mode for ANY non-trivial task (3+ steps or architectural decisions)
- If something goes sideways, STOP and re-plan immediately - don't keep pushing
- Use plan mode for verification steps, not just building
- Write detailed specs upfront to reduce ambiguity

### 2. Subagent Strategy

- Use subagents liberally to keep main context window clean
- Offload research, exploration, and parallel analysis to subagents
- For complex problems, throw more compute at it via subagents
- One task per subagent for focused execution

### 3. Self-Improvement Loop

- After ANY correction from the user: update the closest relevant `CLAUDE.md` file
- Write rules for yourself that prevent the same mistake

### 4. Verification Before Done

- Never mark a task complete without proving it works
- Diff behavior between main and your changes when relevant
- Ask yourself: "Would a staff engineer approve this?"
- Run relevant tests only, check logs, demonstrate correctness

### 5. Demand Elegance (Balanced)

- For non-trivial changes: pause and ask "is there a more elegant way?"
- If a fix feels hacky: "Knowing everything I know now, implement the elegant solution"
- Skip this for simple, obvious fixes - don't over-engineer
- Challenge your own work before presenting it

## Core Principles

- **Minimal Impact**: Changes should only touch what's necessary. Avoid introducing bugs.

## Working Constraints

- Worktrees must use a full `yarn` install in the worktree. Do not symlink `node_modules` or packages back to another checkout.
- Never run `git config user.name` or `git config user.email` in this repo or any of its worktrees. A linked worktree shares the main checkout's `.git/config`, so an identity set there for throwaway test commits authors every real commit too, and the CLA check rejects them. For a scratch commit, pass the identity to that one command (`git -c user.name=… -c user.email=… commit`), or set it inside a separate repo created with `git init`. Before pushing, check that `git log --format='%an <%ae>' origin/develop..HEAD` shows only the expected author. The expected author of an agent's commits is the identity the environment's own git config supplies. Don't re-author them to match earlier commits or a human contributor unless the user asks.
- Packaged-binary integration tests (`system-tests/test-binary`) need Docker and a built binary, so they do not run in the sandbox. When they are needed, provide the exact commands and ask the user to run them.
- System tests under `system-tests/test` do run in cloud containers once the monorepo is built. Run them yourself rather than handing them off; see [Running system tests](./AGENTS.md#running-system-tests).
- Don't skip a test or exclude a browser to get a green run, and don't assume an existing skip or browser filter is still needed (including ones carried over when porting specs): run it, find the cause, and fix it.
- Keep follow-up work from the same task, such as review fixes and related instruction updates, on that task's branch. Create a separate branch only when the user asks for one. A second fix that works differently is not follow-up work, even when it is for the same issue: propose a separate branch for it instead of adding it to the current one.
- After committing a merge of `develop`, run `git diff --name-only origin/develop` and check that every file listed is in the PR's scope. The pre-commit hook runs `eslint --fix` on every staged file, merged-in ones included, and `package-json/order-properties` reorders keys in `package.json` files that `develop` committed unsorted. Restore any such file with `git checkout origin/develop -- <file>` and commit with `--no-verify`.
- When a change could reasonably take more than one prefix, ask the user which to use: `fix` or `chore` (for example, removing data the app sends to Cypress Cloud), or `feat` or `misc` (for example, better suggestions or docs in the public TypeScript types). The prefix decides whether the release changelog gets an entry for it, and in which section. `perf` claims a measured improvement: if your own measurement shows none, ask before keeping it, even when the task named it.
- Give test fixtures realistic made-up data, such as a full name, an `@example.com` email and a token-shaped value, not placeholders like `'foo'`.
- When a test feeds in output from a browser, tool or service (a stack trace, a CLI message, an API response), take its examples from real captured output, such as a fixture under `__fixtures__`, not names made up to look plausible. Keep inputs that only follow the format's rules in their own clearly labelled cases, and check that examples in the PR description come from the same real output.
- Before committing or pushing, `yarn check-ts`, `yarn lint`, `yarn health-check` (knip), and relevant unit tests must pass locally. CI currently does not block expensive e2e jobs when these fail. If you pass `--scope` to save time, scope it to every package that `git diff --name-only origin/develop` touches, specs included (`@packages/driver`'s `check-ts` covers `packages/driver/cypress`), and run it again after every edit, not only the first.
- In contributor docs under `guides/`, write label-and-value reference data (a browser's identifiers, a path per platform) as an unordered list with a bold label, not a table. When a guide offers an alternative to its main steps, say in which situations a reader would choose it.
- When every changed file is Markdown (`*.md`, `*.mdx`), something under `assets/` or `guides/`, or `LICENSE`, skip the checks above and the install and build they need: none of them read those files. Run `yarn check-markdown-links` instead. It needs the root `yarn` install but no build, and it runs `markdown-link-check` over every Markdown file in the repo, failing on any link to a repo path that doesn't exist, including one the change deletes. URLs and `#` anchors aren't checked. Markdown under a `src/`, `test/`, `fixtures/` or `templates/` directory is code input, so it gets the full set. CI's `docs-only` parameter in `.circleci/scripts/generate-pipeline-parameters.sh` uses the same rule, and the two must stay in sync.
- In agent instructions (`AGENTS.md`, `CLAUDE.md`, skills, rules), don't write out a list that the code already records, such as which workspaces opt into a config. Say where to find it instead, for example which files to search and for what.
- In agent instructions, describe what a throwaway file or project needs and why, rather than hard-coding its contents in a script. Give an exact command only when a reader couldn't work it out from a one-line description, and explain only what would surprise them.
- When enabling a lint rule, document only what its error message and config comment don't already tell a contributor, such as where a disable is expected. Don't restate the rule, its preset default, or the reason a config comment already gives.
- The pre-commit hook runs ESLint on every staged file in full, so an error already in a file you touch, including one you only rename, blocks the commit. Lint the whole of each touched file and fix what it reports in the same change, rather than calling it pre-existing.

@AGENTS.md
