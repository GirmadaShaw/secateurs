# secateurs

**Secateurs detects context drift in your Claude Code sessions and lets you prune it, so your real working context stays intact.**

Long sessions wander. You start on "add pagination to the users API", then ask about a logo, then a CSS colour, then come back. Every one of those detours stays in Claude's context and is re-read on every later request. Secateurs draws a session as a line of dots, one dot per prompt:

- The straight line (the **trunk**) is the work you set out to do.
- Where the context drifted, a **branch** peels off the line from the last on-topic prompt and carries the drifted prompts. Secateurs shows how many tokens each branch is costing you.
- A detour can drift again: that becomes a **sub-branch**, one lane lower. Returning to the detour's topic rejoins it.
- **Click any dot** to read the prompt you sent and get its id. The map has light, dark and auto themes and a plain list view of every prompt.

You then **snip** a whole branch (`b1`) or a single prompt (`p7`), and Claude carries on with only the context that matters.

Why it matters:

- **Model understanding.** Related-but-abandoned tangents distract a model more than unrelated noise ([Chroma, *Context Rot*](https://research.trychroma.com/context-rot)). Pruning them keeps Claude focused on your actual goal.
- **Tokens.** A drifted turn costs tokens on every request until it's gone. Removing it cuts cost and frees context-window space for real work.

> Not affiliated with Anthropic or TypeSafe AI. "Claude" and "Claude Code" are trademarks of Anthropic.

## Install

```
/plugin marketplace add GirmadaShaw/secateurs
/plugin install secateurs@secateurs
```

Restart Claude Code after installing. Requires Node.js 22.6 or newer on your PATH. Secateurs has no runtime dependencies, and nothing is downloaded at install time.

It works straight away with no setup. `/secateurs:setup` is only needed to turn on Jev, the optional smarter detector (see below).

## Use

| Command | What it does |
|---|---|
| `/secateurs:map` | Maps the current session. Prints a short summary and opens the drift map in your browser. |
| `/secateurs:map <session-id>` | Maps another session (`latest` = newest in this folder). |
| `/secateurs:map --preview` | Shows **exactly** what would be sent to Jev. Sends nothing. |
| `/secateurs:snip b2` | Prunes the whole branch `b2` using the route the map recommends. |
| `/secateurs:snip p7` | Prunes only prompt #7. Click a dot on the map to see each prompt's id. |
| `/secateurs:snip b2 compact` | Drops the branch at your next `/compact` and keeps later work word for word. |
| `/secateurs:snip b2 rewind` | Tells you which prompt to pick in `/rewind`. Best for a detour at the end. |
| `/secateurs:snip b2 handoff` | Prepares a clean context that is loaded once after `/clear`. Best when the branch was really a new task. |
| `/secateurs:setup` | Creates your settings file in the right folder and explains how to turn on Jev. |
| `/secateurs:sweep` | Deletes everything Secateurs stored. |

Secateurs **never edits your transcript files.** Pruning uses Claude Code's own `/rewind`, `/compact` and session-start features. Pruning removes a branch from *context*, not the file changes it made, so check `git diff` if a detour edited code.

## How drift is detected

Each prompt is compared with the session's goal (its title plus the first prompt) and with the prompts just before it:

- **With Jev (recommended).** [Jev](https://docs.typesafe.ai) is TypeSafe AI's "System One" decision model. It returns typed, calibrated answers instead of text. For each prompt it answers three questions: *How does this relate to the goal?* (continues / subtask / correction / tangent / new task), *Does it pull the work off its goal?* and *Is it a follow-up to the previous prompt?* The follow-up question lets a branch span several prompts. Because Jev produces no prose, text hidden in a transcript can at most skew a label; it can't make the plugin do anything.
- **Without Jev (the default).** A local heuristic compares words: a prompt that brings in a new topic and shares nothing with the goal or with anything said on the trunk so far is flagged, as are files outside the trunk, git-branch and folder switches, and openers like "unrelated" or "btw". It is fully offline. It compares words, not meaning, so a vague follow-up such as "and their salaries?" can be missed. Jev catches those.

## Configure (`.env`)

You only need this to turn on Jev. Run **`/secateurs:setup`**: it creates the file for you and prints its location, which for the marketplace install is:

```
~/.claude/plugins/data/secateurs-secateurs/.env
```

(On Windows: `C:\Users\<you>\.claude\plugins\data\secateurs-secateurs\.env`.) Open it in any text editor and set these two lines:

```
TYPESAFE_API_KEY=<your key from https://console.typesafe.ai/keys>
SECATEURS_SEND_TO_JEV=true
```

The second line is your consent. Until it says exactly `true`, nothing leaves your computer. The file lives in the plugin's data folder, so it survives plugin updates. For local development, put `.env` in the repo root instead (it is git-ignored).

All settings:

```
TYPESAFE_API_KEY=            # from https://console.typesafe.ai/keys
SECATEURS_SEND_TO_JEV=false  # set to exactly "true" to allow sending to Jev
SECATEURS_JEV_MODEL=jev-1.14.0
SECATEURS_DRIFT_THRESHOLD=0.6
SECATEURS_NUDGE=false        # live warning when a new prompt looks like a tangent
SECATEURS_REDACT_PATHS=true
SECATEURS_RETENTION_DAYS=30
```

On macOS and Linux run `chmod 600 .env`. Secateurs refuses a `.env` that other users can read, or one that sits in a git repo without being ignored.

## Privacy, in one paragraph

Everything runs locally. Nothing leaves your machine unless you set **both** a TypeSafe key **and** `SECATEURS_SEND_TO_JEV=true`. Even then, only **redacted, truncated user prompts and relative file paths** go to `api.typesafe.ai`, and that host is hard-coded. Tool output, file contents and Claude's replies are never sent. Secrets are stripped before anything is stored, displayed or sent. See [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md).

## Develop

```
npm ci --ignore-scripts
npm run check          # typecheck + tests (incl. security suite) + build
claude --plugin-dir .  # try it live
```

The source is in `src/` (every module explains *what*, *why* and *how it helps* at the top). The committed bundle is `dist/secateurs.mjs`, and CI fails if it doesn't match the source.

## License

MIT
