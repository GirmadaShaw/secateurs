---
name: setup
description: Create Secateurs' settings file (.env) in the right folder and explain how to turn on Jev, the optional online drift detector. Use when the user asks to set up, configure or enable Jev for Secateurs.
disable-model-invocation: true
allowed-tools: Bash(node:*)
---

<!-- Why: an installed plugin reads .env from its private data folder, which users can't be expected to find. This creates it there and never overwrites an existing one. -->

Run this exact command with the Bash tool and show the output to the user as-is:

```
node "${CLAUDE_PLUGIN_ROOT}/dist/secateurs.mjs" setup --data "${CLAUDE_PLUGIN_DATA}"
```

Then tell them, in one or two sentences, that they can open the printed file in any text editor. Never ask the user to paste their API key into the chat, and never read, write or print the key yourself.
