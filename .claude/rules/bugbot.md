---
paths:
  - ".cursor/BUGBOT.md"
  - "**/.cursor/BUGBOT.md"
---

# Bugbot rules link, they don't copy

Bugbot reads only `BUGBOT.md` files, plus the files they link to. Link to the guide or section that owns a definition with a relative Markdown link (`[CONTRIBUTING.md](../CONTRIBUTING.md)`) instead of copying it. Bugbot ignores paths in backticks, and it only follows links to `.md` and `.mdc` files.

See [Writing Bugbot rules](../../guides/writing-bugbot-rules.md).
