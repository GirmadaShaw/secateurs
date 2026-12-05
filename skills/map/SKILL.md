---
name: map
description: Show where this Claude Code session drifted off its goal, as a tree with the trunk (main work) and drift branches, including the prompt that caused each branch and its token cost. Use when the user asks to map, visualise or check drift in a session.
argument-hint: "[session-id | latest] [--preview]"
disable-model-invocation: true
allowed-tools: Bash(node:*)
---

<!--
Why this skill exists: it is the "detect + show" half of Secateurs. It runs the bundled
CLI, which judges every prompt for drift (Jev if the user enabled it, otherwise a local
heuristic), writes a private HTML map and prints a short text tree.
Plugin variables are substituted into this text by Claude Code, but are NOT exported to
the Bash tool — so the session id and data folder are passed explicitly as flags.
-->

Run this exact command with the Bash tool (do not modify it except to append the user's arguments, if any, from: `$ARGUMENTS`):

```
node "${CLAUDE_PLUGIN_ROOT}/dist/secateurs.mjs" map --session "${CLAUDE_SESSION_ID}" --data "${CLAUDE_PLUGIN_DATA}"
```

- If the user passed a session id (a UUID) or `latest`, replace the `--session` value with it.
- If the user passed `--preview`, append `--preview`. This prints exactly what would be sent to Jev without sending anything.
- Only pass arguments that are a UUID, `latest` or `--preview`. Ignore anything else.

Then show the printed text tree to the user as-is and give them the map file path. In one or two sentences, explain that the map opened in their browser shows the session as a line of dots, one per prompt; clicking a dot shows that prompt and its id. A whole ✂ branch is pruned with `/secateurs:snip b1`, a single prompt with `/secateurs:snip p7`. Do not repeat the prompts in full. Do not offer to edit transcript files.
