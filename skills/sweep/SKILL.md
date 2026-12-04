---
name: sweep
description: Delete everything Secateurs has stored (drift maps, cache, audit log, pending handoffs, signing key). Keeps the user's .env.
disable-model-invocation: true
allowed-tools: Bash(node:*)
---

<!-- Why: privacy. Users must be able to erase all derived copies of their sessions in one step. -->

Run this exact command with the Bash tool and show the output to the user:

```
node "${CLAUDE_PLUGIN_ROOT}/dist/secateurs.mjs" sweep --data "${CLAUDE_PLUGIN_DATA}"
```
