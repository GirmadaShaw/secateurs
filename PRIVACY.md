# Privacy

Secateurs is a local tool. The author runs no server and receives none of your data.

## What Secateurs reads

- Your Claude Code transcripts in `~/.claude/projects/` are read-only and processed on your machine.
- Your `.env` file holds settings and your optional TypeSafe API key.

## What it stores (on your machine only)

Secateurs stores the following in the plugin data folder (`~/.claude/plugins/data/<plugin-id>/`), with owner-only permissions:

| File | Contents | Lifetime |
|---|---|---|
| `maps/<session>.html/.json` | The drift tree with **redacted** prompts and relative file paths | 30 days (`SECATEURS_RETENTION_DAYS`) |
| `cache/<hash>.json` | Jev's answers only (labels and probabilities), never the text sent | 30 days |
| `audit.log` | One line per Jev request: time, session id, payload hash, token count. **No content.** | Until `/secateurs:sweep` |
| `handoff/`, `steer/` | Signed, redacted clean-context or compaction instructions you asked for | Used once, or 24 hours |
| `hmac.key` | Random signing key for the above | Until `/secateurs:sweep` |

Run `/secateurs:sweep` to delete all of it. Uninstalling the plugin also deletes the data folder.

## What leaves your machine

**Nothing**, unless you set both `TYPESAFE_API_KEY` and `SECATEURS_SEND_TO_JEV=true`.

When you do, Secateurs sends the following to TypeSafe AI (`https://api.typesafe.ai/v1/systemone`), one small request per prompt:

```
Your transcript ──► redaction ──► { session goal, up to 3 previous prompts, the prompt being judged,
                                    relative file paths }  ──► api.typesafe.ai  ──► labels + probabilities
                  ✗ never sent: tool output, file contents, Claude's replies, absolute paths, secrets
```

- **Size:** prompts are truncated (400–1,500 characters) and redacted first. Run `/secateurs:map --preview` to see the exact payload.
- **Account:** the request uses **your** TypeSafe account and API key. TypeSafe's terms, [Data Processing Agreement and Privacy Policy](https://docs.typesafe.ai/legal) apply.
- **TypeSafe's terms:** TypeSafe states that Jev is not trained on customer requests or responses. Zero data retention is offered to enterprise customers on request, so check your plan if this matters to you.
- **Personal data:** if your prompts contain personal data, you (or your employer) decide whether sending it is appropriate. Secateurs masks e-mail addresses, your username and your home path, but it can't recognise every kind of personal data.

## Telemetry

None. Secateurs makes no network requests other than the opt-in Jev calls described above.
