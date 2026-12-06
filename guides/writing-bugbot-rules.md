# Writing Bugbot rules

[Cursor Bugbot](https://cursor.com/docs/bugbot) reviews pull requests in this repository using the rules in [`.cursor/BUGBOT.md`](../.cursor/BUGBOT.md). This guide covers what Bugbot reads, and how to write rules that stay correct as the rest of the repository changes.

## What Bugbot reads

- **Rule files:** The root `.cursor/BUGBOT.md` always applies. A `.cursor/BUGBOT.md` in a subdirectory applies too, when the PR changes files under that directory.
- **Not used as rules:** `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/` and every other file in the repository. Bugbot may read code around the diff for context, but it only follows guidance from another file when a rule file links to it, as described below.
- **PR context:** The diff and the PR's comments. Forum reports say it also gets the PR title and description. Cursor doesn't say whether Bugbot can see the PR's individual commits or their messages. If you write a rule that depends on them, tell Bugbot to say when it can't see them, rather than guess.

## Link to the source, don't copy it

When a rule depends on something this repository already defines, such as the PR title prefixes or the dependency review steps, link to the file that defines it. Don't copy the definition into `BUGBOT.md`. A copy drifts as soon as the source changes, and Bugbot keeps applying the old version without any sign that it's wrong.

Bugbot only follows a link when all of these are true:

- It's a standard Markdown link, such as `[CONTRIBUTING.md](../CONTRIBUTING.md)`. A path written in backticks is just text to Bugbot.
- The path is relative to the `BUGBOT.md` file, so a link from the root `.cursor/BUGBOT.md` starts with `../`.
- The target is in this repository and ends in `.md` or `.mdc`.

These rules come from [Cursor forum answers](https://forum.cursor.com/t/does-bugbot-md-support-referencing-files-in-same-repo/152461), not from Cursor's docs, so check that a new link works (see [Checking a change](#checking-a-change)).

When the source can't be linked, because it's code or JSON such as `scripts/semantic-commits/change-categories.js`, copy only the part the rule needs, as briefly as possible. Name the source file in backticks so a reader knows where to check it.

## What belongs in `BUGBOT.md`

Keep `BUGBOT.md` to what's specific to reviewing: what to look for, which mismatches are common, and what a finding should include. Definitions, procedures and conventions belong in [`CONTRIBUTING.md`](../CONTRIBUTING.md) or a guide, where every contributor and tool can read them. `BUGBOT.md` should only link to them. For where other kinds of guidance go, see [Choosing where guidance goes](../CONTRIBUTING.md#choosing-where-guidance-goes).

## Checking a change

1. Run `yarn check-markdown-links`. It fails when a relative link in `BUGBOT.md` points to a file that doesn't exist.
2. When you add or change a link Bugbot depends on, open a test PR the rule applies to. Check that Bugbot's review uses wording or details that are only in the linked file.
