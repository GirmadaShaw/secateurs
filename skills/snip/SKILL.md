---
name: snip
description: Prune a drift branch (b2) or a single prompt (p7) found by /secateurs:map from the working context so the session's real context stays intact. Routes are rewind, compact or handoff.
argument-hint: "<b2|p7…> [rewind|compact|handoff]"
disable-model-invocation: true
allowed-tools: Bash(node:*)
---

<!--
Why this skill exists: it is the "prune" half of Secateurs. It never edits transcripts.
  rewind  → step-by-step instructions for Claude Code's own /rewind
  compact → signed instructions the PreCompact hook feeds to the next /compact
  handoff → a signed clean context the SessionStart hook loads once after /clear
-->

The user's arguments are: `$ARGUMENTS`

Keep only the tokens that look like a branch id (`b` followed by digits, e.g. `b2`), a prompt id (`p` followed by digits, e.g. `p7`), or one of the words `rewind`, `compact`, `handoff`. Drop everything else. If no id remains, ask the user what to prune and suggest running `/secateurs:map` first: clicking a dot on the map shows each prompt's id.

Run this command with the Bash tool, putting the kept tokens where `<ARGS>` is:

```
node "${CLAUDE_PLUGIN_ROOT}/dist/secateurs.mjs" snip <ARGS> --session "${CLAUDE_SESSION_ID}" --data "${CLAUDE_PLUGIN_DATA}"
```

Show the output to the user verbatim. It tells them the single next step, for example running `/compact` or `/clear`, or which prompt to choose in `/rewind`. Do not run `/compact` or `/clear` yourself, and do not edit any transcript files.
