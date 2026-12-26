# tap CLI

The experimental `cypress tap` subcommands and their AUT-frame/CDP plumbing — commands an LLM agent runs against a live Cypress session.

## User-facing help must not leak internals

Help text describes WHAT a command does and its observable output/behavior — never how it gets there. Do not name the transport (CDP), the find-session/liveness mechanism, or in-browser binding internals.

Banned vocabulary (the class, not just these literals): "over CDP", "tap binding", "liveness probe", "isolated world", "backend node id", server PIDs / handshake internals — CDP protocol details, the find-session/liveness mechanism, and in-browser binding internals.

Before → after:

```
dom  read the app-under-test DOM over CDP, whole-page or by selector
dom  read the app-under-test DOM as HTML, whole-page or by selector
```

This text lives in the `description` / `details` fields in `commands/*.ts` and, for binding commands, the shared `TAP_COMMANDS` contract in `@packages/cypress-sessions` — audit those when adding or editing a command. An option's `requires.remedy` is user-facing too: it is printed whenever that option is passed without its companion.

Internal mechanism belongs in code comments explaining *why*, not in help text.

## Telemetry and its opt-out

Every tap invocation reports itself once, on the way out, from `events.ts`: the command name, the names of the flags it parsed, the exit code, an error code, a duration, and the ids identifying the machine and Cloud user. Never the values — selectors, spec paths, test titles and project roots all travel in option values and error messages, so the payload is a fixed list of names and codes, and adding a field to it is a deliberate change to what Cypress collects.

Setting `CYPRESS_DISABLE_GUEST_TELEMETRY` to any value turns that report off, and it is not a tap-only knob: it is the opt-out for everything Cypress collects without an account behind it. To find the paths that answer to it, search for the variable outside tests, then for the importers of `isReportingDisabled`, the server helper in `packages/server/lib/cloud/reporting_disabled.ts` that the server's crash and error reports read it through:

```bash
git grep -n CYPRESS_DISABLE_GUEST_TELEMETRY -- ':!**/test/**'
git grep -n isReportingDisabled -- packages/server/lib
```

A new collection path that runs without an account has to answer to it too.

## Trying a change against a live session

Use this to check that a tap change really works, or to answer "does this work?". Do it yourself before reporting a tap change as done, in a cloud container too, rather than handing it to the user. It adds to the unit tests and doesn't replace them.

### Load the `cypress-tap` skill first

Always load the skill, and follow it for launching, `--session`, polling, pins and cleanup. It comes from the `cypress` plugin that [`.claude/settings.json`](../../../.claude/settings.json) enables, which a cloud session may not have installed. If it isn't available, clone it outside this repo, then read `skills/cypress-tap/SKILL.md` and the references it points to for your task:

```bash
git clone --depth 1 https://github.com/cypress-io/ai-toolkit "$(mktemp -d)/ai-toolkit"
```

The steps below cover only what differs when testing this checkout. The checkout can be ahead of the skill, so check a command's `--help` before using it, and trust that where they disagree.

### 1. Build

Run `env -u ELECTRON_RUN_AS_NODE yarn build` once. In a cloud container, set up the Node version and Chrome for Testing first, as [Cloud agent environments](../../../AGENTS.md#cloud-agent-environments) describes.

Where the skill says `npx cypress`, run `node cli/bin/cypress` from the repo root. It loads `cli/dist`, so rebuild after every change or you'll test old code:

- **`cli/lib`**: `yarn workspace cypress build-cli`. The session can keep running.
- **`packages/app/src/tap`**: `yarn workspace @packages/app build`, then restart the session.
- **`packages/cypress-sessions`**: `yarn workspace @packages/cypress-sessions build`, then both builds above, because the CLI and the app each bundle it. Restart the session.
- **`packages/server`**: no build, because `--dev` compiles it on load. Restart the session.

While a session is running, help for the commands the app implements comes from that session, so it also stays old until a restart.

### 2. Create a scratch project

Create it outside the repo. Don't use a fixture: Cypress and your edits would change tracked files. It needs:

- **`package.json`**
- **`cypress.config.ts`** that exports a plain object. `cypress` doesn't resolve from outside the repo, so the config can't import it.
- **`tsconfig.json`**, or TypeScript specs fail with `TsConfigNotFoundError`.
- **A small local HTML page** for the specs to visit, so nothing depends on the network.
- **Specs that suit the change**, such as passing, failing, retried or skipped tests, one that uses `cy.session`, or one that fails to build.

### 3. Launch

Use the skill's launch block with this command, from the repo root and in the background. `--dev` runs this checkout's app instead of an installed binary:

```bash
LOG="$(mktemp -t cypress-open.XXXXXX)"
bash -c 'set -m; nohup env -u ELECTRON_RUN_AS_NODE node cli/bin/cypress open --dev --headless --e2e --browser "$2" --project "$3" > "$1" 2>&1 & echo "launch pid (= process group): $!  log: $1"' _ "$LOG" <name> <scratch project>
```

### 4. Exercise the change

Run the commands the change affects, including their failure cases, and pass `--session` every time.

- `dom`, `aria` and `inspect` take `--selector`, not a positional argument.
- After a skipped last test the page can be blank, so a selector that should match finds nothing. Pin a snapshot from an earlier test before reading, then run `pin --clear`.
- Read the output, not only the exit code. A selector that matches nothing still exits `0`, and two identical usage errors look like a match when you compare two CLIs.

### 5. For a refactor, compare with the base commit (optional)

Build a second CLI from the base commit and make the same reads with both against one session. The output and exit codes should match.

```bash
mkdir cli/dist-base
git archive "$(git merge-base origin/develop HEAD)" cli | tar -x -C cli/dist-base --strip-components=1
(cd cli/dist-base && ../node_modules/.bin/rollup -c)
node cli/dist-base/bin/cypress tap status --session <pid>
```

`git archive` copies committed files without touching the working tree, so uncommitted work is safe. The copy sits inside `cli/` so its dependencies resolve, and git ignores it. It bundles the current `packages/cypress-sessions/dist`, so this comparison doesn't cover changes to that package.

Compare reads directly. Commands that change state, such as `run` and `pin --clear`, need a fresh start for each CLI, or the second one sees what the first one left behind.

### 6. Clean up

Always do this, including after a failure. Stop only the session you started, with the skill's Stop procedure, then delete what you created:

```bash
rm -rf <scratch project> <log> cli/dist-base
```

Delete the skill clone too, if you made one.

### 7. Report

Say which commands you ran live, what they showed, and what you didn't run. One local session can't show how the CLI behaves with a session from another Cypress version, so say that too when the change affects what the CLI and the app send each other.
