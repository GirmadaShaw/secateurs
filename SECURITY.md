# Security

Secateurs reads Claude Code transcripts. These are plaintext files that often contain secrets, proprietary code and untrusted text from web pages and tool output. Every design choice below follows from that. Each control is covered by `test/security/security.test.ts`.

## Reporting a vulnerability

Please report it privately through **GitHub → Security → Report a vulnerability** on this repository. Don't open a public issue. You'll get a reply within 7 days. Only the latest release is supported.

## Threat model and controls

| Threat | Control | Code |
|---|---|---|
| Secrets in transcripts leak via the map, cache, Jev or handoffs | Layered redaction runs **once at parse time**: vendor key formats, JWTs, PEM blocks, credentialed URLs, `.env`-style `KEY=value`, high-entropy tokens, e-mails, home path and username. Every later consumer only ever sees redacted text. | `src/redact.ts`, `src/transcript.ts` |
| Transcript text sent off-machine without consent | Two gates: a key **and** `SECATEURS_SEND_TO_JEV=true` (an exact match). They are checked at the single egress point. `--preview` shows the exact payload without sending it. Only redacted, truncated prompts and relative file paths are sent. | `src/jev.ts`, `src/judge.ts` |
| Data redirected to another server | The endpoint is a hard-coded constant (`https://api.typesafe.ai`). Redirects are refused, and there is no configurable base URL. | `src/jev.ts` |
| API key exposure | The key is held in a closure and a non-enumerable getter. It is never logged, cached, written or passed on a command line. Error messages are scrubbed. A world-readable or git-tracked `.env` is refused. | `src/env.ts`, `src/jev.ts` |
| Hostile Jev response | Answers are strictly validated against the questions asked (ids, allowed choices, 0–1 probabilities). Anything else is rejected. | `src/jev.ts` |
| XSS through transcript content in the map | JSON is embedded with `< > & U+2028 U+2029` escaped. All text is rendered with `textContent`. A strict CSP allows only hash-pinned inline script and style, with no network, images, forms or frames. | `src/render.ts` |
| Local web server attacks (DNS rebinding, CSRF) | There is no server at all. The map is a static file. | `src/render.ts` |
| Path traversal or symlink escape | Session ids must be UUIDs. Real paths must stay under `~/.claude/projects`, and hook-supplied transcript paths are confined the same way. | `src/paths.ts`, `src/cli.ts` |
| Corrupting Claude Code history | Transcripts are opened read-only. No code path writes to them, and pruning uses Claude Code's supported features. | `src/transcript.ts`, `src/snip.ts` |
| Prompt injection through planted handoff or steer files | Files a hook injects into Claude's context are HMAC-SHA256 signed with a per-install key. They are bound to purpose, folder and session, expire after 24 hours, are used once, and are deleted if invalid. | `src/signed.ts` |
| A broken hook blocking your session | Hooks fail open: on any error they exit 0 with no output. They have short timeouts, read stdin as JSON, and never invoke a shell. | `src/cli.ts`, `hooks/hooks.json` |
| Derived data lingering | Files are owner-only (0600/0700) and written atomically, only inside the plugin data folder. Retention defaults to 30 days, and `/secateurs:sweep` wipes everything. | `src/store.ts` |
| Supply chain | Zero runtime dependencies. Dev dependencies are pinned exactly and installed with `--ignore-scripts`. The committed bundle must match the source (CI). Actions are pinned by commit SHA with read-only permissions. CodeQL and Dependabot are enabled. | `package.json`, `.github/` |

## Recommended repository settings (maintainers)

- **Enable:** secret scanning with push protection, private vulnerability reporting, and Dependabot alerts.
- **Branch protection on `main`:** require the CI checks and a review, and disallow force-push.
- **Releases:** sign release tags (`git tag -s`).
